import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Enemy } from '../src/server/Enemy.ts';
import { GameWorld } from '../src/server/GameWorld.ts';
import { Player } from '../src/shared/Player.ts';
import { MAX_PLAYERS, PLAYER_RADIUS } from '../src/shared/config.ts';
import { JADE_FOREST, THIEN_CO_CITY, HUYEN_CO_RUINS, PORTALS, PORTAL_RADIUS, validWorldPosition,
  canEnterRuins, moveInWorld } from '../src/shared/worldMap.ts';
import { decodeServerObject, packSnapshot } from '../src/shared/snapshotCodec.ts';
import { followCamera, screenToWorld, worldToScreen } from '../src/client/camera.ts';

test('portal arrivals are valid and camera and wall collision follow destination dimensions', () => {
  const maps = { JADE_FOREST, THIEN_CO_CITY, HUYEN_CO_RUINS };
  for (const portal of Object.values(PORTALS)) {
    assert(validWorldPosition(maps[portal.from], portal));
    assert(validWorldPosition(maps[portal.to], portal.arrival));
  }
  const map = HUYEN_CO_RUINS;
  const target = { x: 2764, y: 1600 };
  const viewport = followCamera({ width: 1280, height: 850 }, map, target);
  assert.deepEqual(screenToWorld(worldToScreen(target, viewport), viewport), target);
  assert.equal(viewport.x, -1920);
  assert.equal(moveInWorld(map, { x: 1420, y: 1300 }, { x: 250, y: 0 }, PLAYER_RADIUS).x, 1460 - PLAYER_RADIUS);
});

test('transfer validates capacity and invalid arrivals before fencing the same entity', () => {
  const forest = new GameWorld('PVE', undefined, undefined, undefined, { map: JADE_FOREST });
  const city = new GameWorld('PVE', undefined, undefined, undefined, { map: THIEN_CO_CITY });
  const origin = PORTALS['forest-city'];
  forest.spawn('visitor', origin);
  forest.spawn('forest-peer');
  assert(forest.canTravel('visitor', origin, PORTAL_RADIUS, 0));
  assert(!forest.canTravel('visitor', PORTALS['forest-ruins'], PORTAL_RADIUS, 0));
  assert(!forest.transfer('visitor', city, { x: -1, y: 0 }));
  for (let i = 0; i < MAX_PLAYERS; i++) assert(city.spawn('city-' + i));
  assert(!forest.transfer('visitor', city, THIEN_CO_CITY.spawn));
  assert.deepEqual(forest.snapshot(0).players.map(player => player.id), ['visitor', 'forest-peer']);
  city.despawn('city-0');
  const dash = { version: 1, type: 'input', seq: 0, move: { x: 0, y: 0 }, aim: { x: .1, y: .1 }, action: { id: 0, type: 'DASH' } } as const;
  forest.setInput('visitor', dash, 0);
  assert(!forest.canTravel('visitor', origin, PORTAL_RADIUS, 0));
  // A transfer call fences queued input once admission has accepted the move.
  assert(forest.transfer('visitor', city, THIEN_CO_CITY.spawn));
  forest.step(1 / 60, 16);
  city.step(1 / 60, 16);
  assert.equal(forest.position('visitor'), undefined);
  assert.deepEqual(city.position('visitor'), THIEN_CO_CITY.spawn);
  const player = city.snapshot(0).players.find(row => row.id === 'visitor')!;
  assert(!player.dashing);
  city.setInput('visitor', { ...dash, seq: 1, action: { id: 1, type: 'SKILL_2' } }, 17);
  for (let i = 0; i < 120; i++) city.step(1 / 60, 17 + i * 16);
  assert.equal(city.snapshot(0).projectiles?.length ?? 0, 0);
  assert.equal(city.snapshot(0).players.find(row => row.id === 'visitor')?.hp, player.hp);
});

test('boss uses server warning and phase, hits each eligible target once, and renews the life ID once', () => {
  const spawn = HUYEN_CO_RUINS.enemies.find(entry => entry.definition === 'RUIN_BOSS')!;
  const boss = new Enemy(spawn, HUYEN_CO_RUINS);
  const a = new Player(spawn.x - 78, spawn.y);
  const b = new Player(spawn.x + 135, spawn.y);
  const airborne = new Player(spawn.x, spawn.y - 80);
  airborne.z = 50;
  const contacts: string[] = [];
  const step = (dt: number) => boss.step(dt, [['a', a], ['b', b], ['air', airborne]], ([id]) => contacts.push(id));
  step(1 / 60);
  assert.equal(boss.state, 'PREPARE');
  assert.deepEqual(contacts, []);
  assert.equal(boss.snapshot().warning?.kind, 'melee');
  step(.85);
  assert.deepEqual(contacts, ['a']);
  step(.12);
  step(.9);
  assert.deepEqual(contacts, ['a']);
  boss.hit(500);
  assert.equal(boss.phase, 2);
  for (let i = 0; i < 70 && !boss.snapshot().warning; i++) step(1 / 60);
  assert.equal(boss.snapshot().warning?.kind, 'shockwave');
  assert.deepEqual(contacts, ['a']);
  step(.85);
  assert.deepEqual(contacts, ['a', 'a', 'b']);
  boss.hit(650);
  assert.equal(boss.phase, 3);
  boss.hit(1500);
  const generation = boss.generation;
  assert.equal(boss.state, 'DEFEATED');
  assert.equal(boss.hit(1000), 0);
  step(1.1);
  assert.equal(boss.state, 'RESPAWNING');
  assert.equal(boss.generation, generation);
  step(89);
  assert.equal(boss.hp, 1500);
  assert.notEqual(boss.generation, generation);
  assert.equal(boss.id, boss.snapshot().id);
});

test('expanded compact snapshots round-trip and reject mismatched city enemies', () => {
  const world = new GameWorld('PVE', undefined, undefined, undefined, { map: HUYEN_CO_RUINS });
  const snapshot = { ...world.snapshot(Date.now()), map: HUYEN_CO_RUINS.code };
  const compact = packSnapshot(snapshot);
  assert.equal(decodeServerObject(compact, true)?.type, 'snapshot');
  assert.equal(decodeServerObject({ ...compact, w: 'THIEN_CO_CITY' }, true), undefined);
});

test('ruin gate requires each committed progression threshold', () => {
  const eligible = { level: 5, realmCode: 'QI_REFINING', realmStage: 2 } as const;
  assert(canEnterRuins(eligible, true));
  assert(!canEnterRuins(eligible, false));
  assert(!canEnterRuins({ ...eligible, level: 4 }, true));
  assert(!canEnterRuins({ ...eligible, realmStage: 1 }, true));
  assert(canEnterRuins({ ...eligible, realmCode: 'FOUNDATION_ESTABLISHMENT', realmStage: 1 }, true));
});
