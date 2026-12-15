import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GameWorld } from '../src/server/GameWorld.ts';
import { Enemy } from '../src/server/Enemy.ts';
import { Player } from '../src/shared/Player.ts';
import { CLASS_PROFILES, type ClassCode } from '../src/shared/classCombat.ts';
import { effectiveStats, type CharacterProgress } from '../src/shared/rpg.ts';
import { JADE_FOREST, THIEN_CO_CITY } from '../src/shared/worldMap.ts';
import { parseClientObject, type ActionRequest } from '../src/shared/protocol.ts';
import { decodeServerFrame, packSnapshot } from '../src/shared/snapshotCodec.ts';

function experiment(classCode: ClassCode, x = 560, y = 460) {
  const stats = CLASS_PROFILES[classCode].stats;
  const base = { baseHp: stats.base_hp, baseMp: stats.base_mp, baseAttack: stats.base_attack, baseDefense: stats.base_defense,
    moveSpeed: stats.move_speed, criticalRate: 0, criticalDamage: 1.5 };
  const progress: CharacterProgress = { name: 'Thử', classCode, level: 1, experience: '0', nextLevelExp: '40',
    realm: 'Luyện Khí', realmStage: 1, base, effective: effectiveStats(base, 1) };
  const defeats: string[] = [];
  const world = new GameWorld('PVE', undefined, undefined, undefined, { forest: true,
    onDefeat(id) { defeats.push(id); } });
  world.spawn('one', { x, y }, progress);
  let time = 0;
  let sequence = 0;
  function send(type: ActionRequest['type'], target = { x: 755, y: 460 }, id = sequence) {
    world.setInput('one', { version: 1, type: 'input', seq: sequence++, move: { x: 0, y: 0 },
      aim: { x: target.x / 2400, y: target.y / 2400 }, action: { type, id } }, time);
  }
  function step(ticks: number) { for (let i = 0; i < ticks; i++) { time += 1000 / 60; world.step(1 / 60, time); } }
  return { world, progress, send, step, defeats, snapshot: () => world.snapshot(Math.round(time)) };
}

test('Pháp Tu uses one bolt on primary and one MP-charging blast with cooldown, slow and deduplicated damage', () => {
  assert('error' in parseClientObject({ version: 1, type: 'input', seq: 0, move: { x: 0, y: 0 }, aim: { x: 1, y: 0 },
    action: { id: 0, type: 'HO_LINH_TRAN' } }));
  const f = experiment('SPELL_CULTIVATOR', 500);
  f.send('ATTACK');
  f.send('ATTACK', undefined, 0);
  f.step(10);
  assert.equal(f.snapshot().projectiles?.length, 1);
  assert.equal(f.snapshot().classCombat?.bolts[0].kind, 'bolt');
  assert.equal(f.snapshot().players[0].rpg?.mp, 140);
  f.step(32);
  assert.equal(f.snapshot().enemies![0].hp, 33);
  f.send('SKILL_2');
  f.step(15);
  assert.equal(f.snapshot().players[0].rpg?.mp, 120);
  assert.equal(f.snapshot().classCombat?.bolts[0].kind, 'blast');
  const packed = JSON.stringify(packSnapshot(f.snapshot()));
  const unpacked = decodeServerFrame(packed, true);
  assert(unpacked?.type === 'snapshot');
  assert.deepEqual(unpacked.classCombat, f.snapshot().classCombat);
  f.step(40);
  assert.equal(f.snapshot().enemies![0].hp, 3);
  assert((f.snapshot().enemies![0].slowMs ?? 0) > 0);
  const blasts = f.world.drainCombatEvents().filter(event => event.type === 'PROJECTILE_HIT' && event.damage === 30);
  assert.equal(blasts.length, 1);
  f.send('SKILL_2');
  f.step(100);
  assert.equal(f.snapshot().projectiles?.length, 0);
  assert.equal(f.snapshot().enemies![0].slowMs, undefined);
  assert((f.snapshot().classCombat?.players[0].skillMs ?? 0) > 0);
  f.send('ATTACK');
  f.step(45);
  assert.deepEqual(f.defeats, ['one']);
});

test('spell collision sweeps across geometry; blocked blasts never apply damage or slow', () => {
  const f = experiment('SPELL_CULTIVATOR', 590, 228);
  f.send('SKILL_2', { x: 900, y: 280 });
  f.step(45);
  assert.equal(f.snapshot().projectiles?.length, 0);
  assert.equal(f.snapshot().enemies![0].hp, 48);
  assert.equal(f.snapshot().enemies![0].slowMs, undefined);
  assert.equal(f.snapshot().classCombat?.flashes.length, 0);
});

test('slow changes monster movement for a bounded interval and refreshes without stacking', () => {
  const slow = new Enemy(JADE_FOREST.enemies[0]);
  const baseline = new Enemy(JADE_FOREST.enemies[0]);
  const player = new Player(590, 460);
  const unexpected = () => assert.fail('Enemy should be moving');
  slow.slow(.25, 2);
  slow.slow(.25, 2);
  slow.step(1 / 60, [['actor', player]], unexpected);
  baseline.step(1 / 60, [['actor', player]], unexpected);
  assert(Math.abs((755 - slow.pos.x) / (755 - baseline.pos.x) - .75) < 1e-6);
  for (let i = 0; i < 121; i++) slow.step(1 / 60, [], unexpected);
  assert.equal(slow.slowMs, 0);
});

test('Trận Sư commits one stationary ward and mitigates an actual melee hit; resume retains cooldown', () => {
  const f = experiment('FORMATION_MASTER', 650);
  const baseline = experiment('FORMATION_MASTER', 650);
  f.send('SKILL_2');
  f.step(14);
  assert.equal(f.snapshot().players[0].rpg?.mp, 85);
  assert.equal(f.snapshot().projectiles?.length, 0);
  assert.equal(f.snapshot().classCombat?.fields.length, 1);
  assert.equal(f.snapshot().classCombat?.players[0].shielded, true);
  f.step(55);
  baseline.step(69);
  const incoming = (world: GameWorld) => world.drainCombatEvents().find(event => event.type === 'MELEE_HIT' && event.targetId === 'one')?.damage;
  assert.equal(incoming(f.world), 3);
  assert.equal(incoming(baseline.world), 4);
  f.world.revokeController('one');
  assert.deepEqual(f.snapshot().classCombat?.fields, []);
  const oldCooldown = f.snapshot().classCombat!.players[0].skillMs;
  f.world.resetControllerSequence('one');
  f.send('SKILL_2');
  f.step(20);
  assert.equal(f.snapshot().classCombat?.fields.length, 0);
  assert(f.snapshot().classCombat!.players[0].skillMs < oldCooldown);
  baseline.send('ATTACK');
  baseline.step(14);
  assert.equal(baseline.snapshot().classCombat?.flashes.at(-1)?.kind, 'sigil');
  assert.equal(baseline.snapshot().projectiles?.length, 0);
  assert.equal(new GameWorld().spawn('denied', undefined, f.progress), false);
});

test('a ward expires on schedule and insufficient MP never creates a class projectile', () => {
  const f = experiment('FORMATION_MASTER', 360, 370);
  f.send('SKILL_2');
  f.step(30);
  assert.equal(f.snapshot().classCombat?.fields.length, 1);
  f.step(180);
  assert.equal(f.snapshot().classCombat?.fields.length, 0);
  assert((f.snapshot().classCombat?.players[0].skillMs ?? 0) > 0);
  const world = new GameWorld('PVE', undefined, undefined, undefined, { forest: true });
  const { progress } = experiment('SPELL_CULTIVATOR');
  world.spawn('poor', undefined, { ...progress, base: { ...progress.base, baseMp: 0 } });
  world.setInput('poor', { version: 1, type: 'input', seq: 0, move: { x: 0, y: 0 },
    aim: { x: 1, y: 0.5 }, action: { id: 0, type: 'SKILL_2' } }, 0);
  for (let i = 0; i < 35; i++) world.step(1 / 60, i * 1000 / 60);
  assert.equal(world.snapshot(600).projectiles?.length, 0);
  assert.equal(world.snapshot(600).classCombat?.players[0].skillMs, 0);
});

test('departing Bích Lâm discards field and cast while the character retains its skill cooldown', () => {
  const world = new GameWorld('PVE', undefined, undefined, undefined, { forest: true });
  const { progress } = experiment('FORMATION_MASTER');
  const position = { x: 360, y: 370 };
  const press = (id: string, now: number) => world.setInput(id, { version: 1, type: 'input', seq: 0, move: { x: 0, y: 0 },
    aim: { x: 1, y: 0.5 }, action: { type: 'SKILL_2', id: 0 } }, now);
  world.spawn('first', position, progress, undefined, 'character');
  press('first', 0);
  for (let tick = 1; tick <= 18; tick++) world.step(1 / 60, tick * 1000 / 60);
  assert.equal(world.getResourceCounts().formations, 1);
  world.despawn('first');
  for (let tick = 19; tick <= 48; tick++) world.step(1 / 60, tick * 1000 / 60);
  world.spawn('second', position, progress, undefined, 'character');
  press('second', 800);
  for (let tick = 49; tick <= 66; tick++) world.step(1 / 60, tick * 1000 / 60);
  assert.equal(world.getResourceCounts().formations, 0);
  assert(world.snapshot(1100).classCombat!.players[0].skillMs > 6000);
  assert.equal(world.snapshot(1100).players[0].rpg?.mp, 110);
});

test('the ward is stationary and does not mitigate outside its radius or persist on defeat', () => {
  const f = experiment('FORMATION_MASTER', 530, 460);
  f.send('SKILL_2');
  f.step(18);
  const field = f.snapshot().classCombat!.fields[0];
  f.world.setInput('one', { version: 1, type: 'input', seq: 1, move: { x: -1, y: 0 }, aim: { x: 1, y: .2 } }, 300);
  f.step(24);
  f.world.setInput('one', { version: 1, type: 'input', seq: 2, move: { x: -1, y: 0 }, aim: { x: 1, y: .2 } }, 700);
  f.step(18);
  assert.deepEqual(f.snapshot().classCombat!.fields.map(({ x, y }) => ({ x, y })), [{ x: field.x, y: field.y }]);
  assert.equal(f.snapshot().classCombat!.players[0].shielded, false);
  const low = { ...f.progress, base: { ...f.progress.base, baseHp: 1 } };
  const arena = new GameWorld('PVE', undefined, undefined, undefined, { forest: true });
  arena.spawn('low', { x: 650, y: 460 }, low);
  arena.setInput('low', { version: 1, type: 'input', seq: 0, move: { x: 0, y: 0 }, aim: { x: 1, y: .2 },
    action: { id: 0, type: 'SKILL_2' } }, 0);
  for (let tick = 0; tick < 15; tick++) arena.step(1 / 60, tick * 1000 / 60);
  assert.equal(arena.getResourceCounts().formations, 1);
  for (let tick = 15; tick < 75 && (arena.snapshot(0).players[0].hp ?? 0) > 0; tick++) arena.step(1 / 60, tick * 1000 / 60);
  assert.equal(arena.snapshot(1250).players[0].hp, 0);
  assert.equal(arena.getResourceCounts().formations, 0);
});

test('a hit during startup cancels the cast before the stagger snapshot without charging MP', () => {
  const f = experiment('FORMATION_MASTER', 700, 460);
  f.send('SKILL_2');
  f.step(1);
  const snapshot = f.snapshot();
  assert.equal(snapshot.players[0].reaction, 'STAGGER');
  assert.equal(snapshot.players[0].casting, undefined);
  assert.equal(snapshot.players[0].rpg?.mp, 110);
  assert.equal(snapshot.classCombat?.fields.length, 0);
  assert.equal(decodeServerFrame(JSON.stringify(packSnapshot(snapshot)), true)?.type, 'snapshot');
});

test('travel retains HP, MP and signature cooldown and removes the offensive bolt', () => {
  const source = experiment('SPELL_CULTIVATOR', 500);
  source.send('SKILL_2');
  source.step(15);
  const before = source.snapshot();
  assert.equal(before.players[0].rpg?.mp, 120);
  assert.equal(before.projectiles?.length, 1);
  const city = new GameWorld('PVE', undefined, undefined, undefined, { map: THIEN_CO_CITY });
  assert(source.world.transfer('one', city, THIEN_CO_CITY.spawn));
  const arrival = city.snapshot(0);
  assert.equal(arrival.players[0].hp, before.players[0].hp);
  assert.equal(arrival.players[0].rpg?.mp, before.players[0].rpg?.mp);
  assert.equal(arrival.classCombat?.players[0].skillMs, before.classCombat?.players[0].skillMs);
  assert.equal(source.snapshot().projectiles?.length ?? 0, 0);
  assert.equal(arrival.projectiles?.length ?? 0, 0);
});
