import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GameWorld } from '../src/server/GameWorld.ts';
import { Enemy } from '../src/server/Enemy.ts';
import { Player } from '../src/shared/Player.ts';
import { awardExperience, effectiveStats, experienceDifference, MAX_EXPERIENCE, requiredExperience, RPG_PROFILE, validExperience } from '../src/shared/rpg.ts';
import { JADE_FOREST, moveInWorld, obstacleTime, validWorldPosition } from '../src/shared/worldMap.ts';
import { PROTOCOL_VERSION, validateSnapshot } from '../src/shared/protocol.ts';
import { packSnapshot, decodeServerFrame } from '../src/shared/snapshotCodec.ts';
import { followCamera, screenToWorld, worldToScreen } from '../src/client/camera.ts';
import { parseAuthClient, parseCharacterJoin } from '../src/shared/authProtocol.ts';

const base = { baseHp: 100, baseMp: 30, baseAttack: 10, baseDefense: 5, criticalRate: 0, criticalDamage: 1.5, moveSpeed: 360 };
const progress = { name: 'Kiếm Vân', realm: 'Luyện Khí', realmStage: 1, level: 1, experience: '0',
  nextLevelExp: requiredExperience(1)!.toString(), base, effective: effectiveStats(base, 1) };

test('progression advances exact thresholds, multiple levels, and preserves BIGINT at cap', () => {
  assert.deepEqual(awardExperience(progress, 39n), { level: 1, experience: '39' });
  assert.deepEqual(awardExperience(progress, 40n), { level: 2, experience: '0' });
  assert.deepEqual(awardExperience(progress, 180n), { level: 4, experience: '0' });
  const atCap = { level: RPG_PROFILE.levelCap, experience: '9007199254740993' };
  assert.equal(awardExperience(atCap, 2n).experience, '9007199254740995');
  assert.equal(awardExperience(atCap, MAX_EXPERIENCE).experience, MAX_EXPERIENCE.toString());
  assert.equal(experienceDifference(progress, awardExperience(progress, 180n)), 180n);
  const almostFull = { ...atCap, experience: (MAX_EXPERIENCE - 2n).toString() };
  assert.equal(experienceDifference(almostFull, awardExperience(almostFull, 45n)), 2n);
  assert.equal(validExperience((MAX_EXPERIENCE + 1n).toString()), false);
  assert.equal(requiredExperience(RPG_PROFILE.levelCap), null);
  assert.equal(effectiveStats(base, 2).maxHp, 106);
  assert.equal(base.baseHp, 100);
});

test('forest sweep, corner, diagonal slide, invalid spawn and dash respect shared collision', () => {
  const map = JADE_FOREST;
  const rock = map.obstacles[1];
  const radius = 16;
  const left = rock.x - radius;
  assert.deepEqual(moveInWorld(map, { x: 600, y: 460 }, { x: -1000, y: 0 }, radius), { x: 16, y: 460 });
  assert.deepEqual(moveInWorld(map, { x: 560, y: 200 }, { x: 900, y: 28 }, radius), { x: left, y: 228 });
  assert.deepEqual(moveInWorld(map, { x: left, y: 40 }, { x: 15, y: 240 }, radius), { x: left + 15, y: rock.y - radius });
  assert(obstacleTime(map, { x: 560, y: 180 }, { x: 1120, y: 180 }) < 1);
  assert(!validWorldPosition(map, rock));
  const world = new GameWorld('PVE', undefined, undefined, undefined, { forest: true });
  world.spawn('invalid', rock);
  assert(validWorldPosition(map, world.position('invalid')!));
  world.spawn('dash', { x: 560, y: 175 });
  world.setInput('dash', { version: 1, type: 'input', seq: 0, move: { x: 1, y: 0 }, aim: { x: 1, y: 0 },
    action: { id: 0, type: 'DASH' } }, 0);
  for (let i = 0; i < 9; i++) world.step(1 / 60, i * 1000 / 60);
  assert(world.position('dash')!.x > 560 && world.position('dash')!.x < rock.x);
  assert(validWorldPosition(map, world.position('dash')!));
});

test('camera clamps both edges, centers a larger viewport and round-trips cursor coordinates', () => {
  const screen = { width: 800, height: 600 };
  assert.deepEqual(followCamera(screen, JADE_FOREST, { x: 0, y: 0 }), { x: 0, y: 0, scale: 1 });
  const atEdge = followCamera(screen, JADE_FOREST, { x: 2300, y: 2300 });
  assert.deepEqual(atEdge, { x: -1600, y: -1800, scale: 1 });
  const target = { x: 1818, y: 1900 };
  assert.deepEqual(screenToWorld(worldToScreen(target, atEdge), atEdge), target);
  assert.equal(followCamera({ width: 2800, height: 3000 }, JADE_FOREST, target).x, 200);
});

test('enemy chases, attacks, returns, then respawns with a new generation', () => {
  const enemy = new Enemy(JADE_FOREST.enemies[0]);
  const p = new Player(590, 460);
  const targets = [['p', p] as const];
  let attacks = 0;
  const dt = 1 / 60;
  const step = () => enemy.step(dt, targets, () => attacks++);
  step();
  assert.equal(enemy.state, 'CHASE');
  for (let i = 0; i < 125; i++) step();
  assert.equal(enemy.state, 'ATTACK');
  assert(attacks >= 1 && attacks <= 2);
  p.pos.x = 360;
  step();
  assert.equal(enemy.state, 'RETURN');
  for (let i = 0; i < 180; i++) step();
  assert.equal(enemy.state, 'IDLE');
  const generation = enemy.generation;
  assert(enemy.hit(100) > 0);
  assert.equal(enemy.hit(100), 0);
  assert.equal(enemy.state, 'DEFEATED');
  for (let i = 0; i < 61; i++) step();
  assert.equal(enemy.state, 'RESPAWNING');
  for (let i = 0; i < 850; i++) step();
  assert.notEqual(enemy.generation, generation);
  assert.equal(enemy.hp, enemy.definition.maxHp);
});

test('RPG MP charges once for committed volley, rejections leave no new shots, and resume retains vitals', () => {
  let insufficient = 0;
  const world = new GameWorld('PVE', undefined, undefined, undefined, { forest: true,
    onInsufficientMp: () => insufficient++ });
  const poorBase = { ...base, baseMp: 0 };
  world.spawn('zero', { x: 500, y: 480 }, { ...progress, base: poorBase, effective: effectiveStats(poorBase, 1) });
  world.spawn('rich', { x: 500, y: 500 }, progress);
  const input = (id: string, seq: number, action: number) => world.setInput(id, {
    version: PROTOCOL_VERSION, type: 'input', seq, move: { x: 0, y: 0 }, aim: { x: 1, y: 0.2 },
    action: { id: action, type: 'SKILL_2' },
  }, 0);
  input('zero', 0, 0);
  input('rich', 0, 0);
  input('rich', 1, 0);
  for (let i = 0; i < 12; i++) world.step(1 / 60, i * 1000 / 60);
  const snapshot = world.snapshot(100);
  assert.equal(insufficient, 1);
  assert.equal(snapshot.projectiles!.length, 3);
  const funded = snapshot.players[1];
  assert(funded.rpg!.mp >= 6 && funded.rpg!.mp <= 8);
  world.revokeController('rich');
  world.resetControllerSequence('rich');
  assert.deepEqual(world.snapshot(100).players[1].rpg, funded.rpg);
  assert.deepEqual(world.snapshot(100).players[0].rpg, { mp: 0, maxMp: 0, level: 1 });
  assert.equal(world.updateProgress('rich', { level: 2, experience: '5' })?.effective.maxMp, 34);
  assert.equal(world.snapshot(100).players[1].hp, 100);
  assert.equal(world.snapshot(100).players[1].maxHp, 106);
  const roundTrip = decodeServerFrame(JSON.stringify(packSnapshot(snapshot)), true);
  assert.equal(roundTrip?.type, 'snapshot');
  assert.deepEqual(roundTrip?.type === 'snapshot' && roundTrip.enemies, snapshot.enemies);
  assert.deepEqual(roundTrip?.type === 'snapshot' && roundTrip.players[1].rpg, funded.rpg);
  assert.equal(validateSnapshot({ ...snapshot, enemies: [...snapshot.enemies!, snapshot.enemies![0]] }), undefined);
  assert.equal(decodeServerFrame(JSON.stringify({ ...packSnapshot(snapshot), b: [[0, 1, 8, 0]] }), true), undefined);

  const interrupted = new GameWorld('PVE', undefined, undefined, undefined, { forest: true });
  interrupted.spawn('sword', { x: 500, y: 500 }, progress);
  interrupted.setInput('sword', { version: 1, type: 'input', seq: 0, move: { x: 0, y: 0 },
    aim: { x: 1, y: 0.2 }, action: { id: 0, type: 'SKILL_2' } }, 0);
  interrupted.step(1 / 60, 0);
  assert.equal(interrupted.snapshot(0).players[0].casting, true);
  interrupted.revokeController('sword');
  for (let i = 1; i < 60; i++) interrupted.step(1 / 60, i * 1000 / 60);
  assert.equal(interrupted.snapshot(1000).players[0].rpg?.mp, base.baseMp);
  assert.equal(interrupted.snapshot(1000).projectiles?.length, 0);
});

test('Forest damage applies effective attack, guaranteed critical damage and both defenses', () => {
  const world = new GameWorld('PVE', undefined, undefined, undefined, { forest: true });
  const modified = { ...base, baseAttack: 14, baseDefense: 10, criticalRate: 1, criticalDamage: 2 };
  world.spawn('sword', { x: 660, y: 460 }, { ...progress, base: modified, effective: effectiveStats(modified, 1) });
  world.setInput('sword', { version: 1, type: 'input', seq: 0, move: { x: 0, y: 0 },
    aim: { x: 1, y: 460 / 2400 }, action: { id: 0, type: 'ATTACK' } }, 0);
  for (let i = 0; i < 50; i++) world.step(1 / 60, i * 1000 / 60);
  const snapshot = world.snapshot(1000);
  assert.equal(snapshot.enemies![0].hp, 48 - ((15 + 4) * 2 - 2));
  assert.equal(snapshot.players[0].hp, 100 - (12 - 10));
});

test('only a current attack can finish and reward one enemy life; Dummy and stale attacks yield none', () => {
  const events: Array<{ id: string; event: string; amount: bigint }> = [];
  const world = new GameWorld('PVE', undefined, undefined, undefined, { forest: true,
    onDefeat: (id, event, amount) => events.push({ id, event, amount }) });
  const strongBase = { ...base, baseAttack: 200 };
  const strong = { ...progress, base: strongBase, effective: effectiveStats(strongBase, 1) };
  world.spawn('sword', { x: 707, y: 460 }, strong);
  const attack = (now: number) => world.setInput('sword', {
    version: 1, type: 'input', seq: 0, move: { x: 0, y: 0 },
    aim: { x: 0.5, y: 460 / 2400 }, action: { id: 0, type: 'ATTACK' },
  }, now);
  attack(0);
  world.step(1 / 60, 0);
  world.revokeController('sword');
  for (let i = 1; i < 45; i++) world.step(1 / 60, i * 1000 / 60);
  assert.equal(events.length, 0);
  world.despawn('sword');
  world.spawn('sword', { x: 707, y: 460 }, strong);
  attack(1000);
  for (let i = 0; i < 60; i++) world.step(1 / 60, 1000 + i * 1000 / 60);
  assert.equal(events.length, 1);
  assert.equal(events[0].amount, 45n);
  assert.equal(events[0].event, world.snapshot(2000).enemies![0].generation);
  assert.equal(parseAuthClient({ version: 1, type: 'grant_experience', amount: 500 }), undefined);
  assert.equal(parseCharacterJoin({ version: 1, type: 'join', characterId: events[0].event, destination: 'JADE_FOREST', level: 99 }), undefined);
});
