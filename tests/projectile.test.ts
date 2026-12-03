import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GameWorld, DUMMY_RESET_SECONDS, PLAYER_RESET_SECONDS } from '../src/server/GameWorld.ts';
import { DUMMY_ATTACK, PROJECTILE_CONFIG, SKILL_CONFIG } from '../src/shared/combat.ts';
import { ACTION_BUFFER_SECONDS, MAX_ACTIVE_PROJECTILES, SIMULATION_HZ, WORLD_SIZE } from '../src/shared/config.ts';
import { Dummy } from '../src/shared/Dummy.ts';
import { Player, type OnlineAction } from '../src/shared/Player.ts';
import { Projectile } from '../src/shared/Projectile.ts';
import { PROTOCOL_VERSION, parseClientMessage, parseServerMessage } from '../src/shared/protocol.ts';

const DT = 1 / SIMULATION_HZ;
const STILL = { x: 0, y: 0 };
const cfg = SKILL_CONFIG.swordVolley;

function fixture(...ids: string[]) {
  const world = new GameWorld();
  // Place entities and set timers precisely, then advance combat only through GameWorld.
  const state = world as unknown as { dummy: Dummy; players: Map<string, { player: Player }> };
  const seq = new Map<string, number>();
  for (const id of ids) world.spawn(id);
  const raw = (id: string) => state.players.get(id)!.player;
  let now = 0;
  function step(count = 1) {
    for (let i = 0; i < count; i++) world.step(DT, (now += DT * 1000));
  }
  function input(id: string, type?: OnlineAction, actionId = 0, aim = { x: 1, y: 0.5 }, sequence?: number) {
    const next = sequence ?? (seq.get(id) ?? -1) + 1;
    seq.set(id, Math.max(seq.get(id) ?? -1, next));
    world.setInput(id, {
      version: PROTOCOL_VERSION, type: 'input', seq: next, aim, move: STILL,
      action: type ? { id: actionId, type } : undefined,
    }, now);
  }
  const snapshot = () => world.snapshot(Math.floor(now));
  const shots = () => snapshot().projectiles!;
  const player = (id: string) => snapshot().players.find((p) => p.id === id)!;
  return { world, state, raw, input, step, shots, snapshot, player, age(ms: number) { now += ms; } };
}

function near(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);
}

test('original windup, aim, origin, spread, recoil and speed give three owned stable IDs', () => {
  const f = fixture('a');
  f.raw('a').pos = { x: 300, y: 360 };
  f.state.dummy.pos.y = 690;
  f.input('a', 'SKILL_2', 0);
  f.input('a', undefined, 0, { x: 0, y: 0 });
  f.step(5);
  assert.equal(f.player('a').casting, true);
  assert.deepEqual(f.shots(), []);
  f.step();
  const first = f.shots();
  assert.equal(first.length, 3);
  assert.equal(new Set(first.map(({ id }) => id)).size, 3);
  near(f.raw('a').vel.x, -140);
  for (const [i, shot] of first.entries()) {
    const angle = (i - 1) * cfg.spreadAngle;
    assert.equal(shot.ownerId, 'a');
    assert.equal(shot.angle, angle);
    near(shot.x, 300 + Math.cos(angle) * (32 + cfg.projectileSpeed * DT));
    near(shot.y, 360 + Math.sin(angle) * (32 + cfg.projectileSpeed * DT));
    near(shot.life, PROJECTILE_CONFIG.lifetime - DT);
    assert.equal(shot.z, 0);
  }
  f.step();
  for (const [i, shot] of f.shots().entries()) {
    assert.equal(shot.id, first[i].id);
    near(shot.x - first[i].x, Math.cos(shot.angle) * cfg.projectileSpeed * DT);
    near(shot.y - first[i].y, Math.sin(shot.angle) * cfg.projectileSpeed * DT);
  }
  f.step(49);
  assert.deepEqual(f.shots(), []);
  assert.deepEqual(f.world.drainCombatEvents(), []);
});

test('cooldown, input lifetime, duplicate and stale IDs prevent skipped or repeated volleys', () => {
  const f = fixture('a');
  f.raw('a').pos = { x: 300, y: 360 };
  f.state.dummy.pos.y = 690;
  f.input('a', 'SKILL_2', 5);
  f.age(ACTION_BUFFER_SECONDS * 1000 + 1);
  f.step();
  assert.equal(f.player('a').casting, undefined);
  f.input('a', 'SKILL_2', 5);
  f.input('a', 'SKILL_2', 4);
  f.input('a', 'SKILL_2', 999, undefined, 0);
  f.step();
  assert.equal(f.player('a').casting, undefined);
  f.input('a', 'SKILL_2', 6);
  f.step(6);
  near(f.raw('a').skill2CooldownTimer, cfg.cooldown - 5 * DT);
  const ids = f.shots().map((shot) => shot.id);
  for (let i = 7; i < 207; i++) {
    f.input('a', 'SKILL_2', i);
    f.step();
    if (i < 190) assert.ok(f.shots().every((shot) => ids.includes(shot.id)));
  }
  // The cooldown elapsed during the stream, so a new valid intent can launch again.
  assert.ok(f.shots().some((shot) => !ids.includes(shot.id)));
  assert.equal(f.shots().length, 3);
});

test('eligible air and recovery casts share original rules; dash and parry block casting', () => {
  const air = fixture('a');
  air.raw('a').pos = { x: 300, y: 360 };
  air.input('a', 'JUMP', 0);
  air.step();
  air.input('a', 'SKILL_2', 1);
  air.step(6);
  assert.ok(air.player('a').z! > 0);
  for (const shot of air.shots()) assert.equal(shot.z, air.player('a').z);
  const lockedZ = air.shots()[0].z;
  air.step(10);
  assert.ok(air.shots().every((shot) => shot.z === lockedZ));

  for (const [phase, allowed] of [['ATTACK_RECOVERY', true], ['ATTACK_STARTUP', false], ['DASH', false], ['PARRY_ACTIVE', false]] as const) {
    const f = fixture('a');
    f.raw('a').state = phase;
    f.raw('a').stateTimer = 0.3;
    f.raw('a').dashTimer = 0.15;
    f.input('a', 'SKILL_2');
    f.step();
    assert.equal(f.player('a').casting, allowed ? true : undefined);
  }
});

test('sweep detects a grazing intersection skipped by two samples while preserving Z and bounds/lifetime priority', () => {
  const make = (z: number) => new Projectile(100 - cfg.projectileSpeed * DT / 2, 133.9, z, 0, cfg.projectileSpeed, 14, 90);
  const target = new Dummy(100, 100, false);
  const old = make(0);
  assert.equal(old.update(DT, WORLD_SIZE, target), 0);
  assert.ok(old.alive);
  const swept = make(0);
  assert.equal(swept.update(DT, WORLD_SIZE, target, undefined, true), 14);
  assert.equal(swept.alive, false);
  near(Math.hypot(swept.pos.x - 100, swept.pos.y - 100), 34);
  assert.equal(swept.update(DT, WORLD_SIZE, target, undefined, true), 0);
  assert.equal(target.hp, 86);
  assert.equal(make(65).update(DT, WORLD_SIZE, target, undefined, true), 0);
  assert.equal(make(64.9).update(DT, WORLD_SIZE, new Dummy(100, 100), undefined, true), 14);

  const boundary = new Projectile(1275, 360, 0, 0, 820, 14, 90);
  const edgeDummy = new Dummy(1256, 360);
  assert.equal(boundary.update(DT, WORLD_SIZE, edgeDummy, undefined, true), 0);
  assert.equal(boundary.alive, false);
  const atExpiry = new Projectile(85, 100, 0, 0, 820, 14, 90, DT);
  assert.equal(atExpiry.update(DT, WORLD_SIZE, target, undefined, true), 0);
  assert.equal(atExpiry.alive, false);
  const invalid = new Projectile(Infinity, 100, 0, 0, 820, 14, 90);
  assert.equal(invalid.update(DT, WORLD_SIZE, target, undefined, true), 0);
  assert.equal(invalid.alive, false);
});

test('projectile damage applies stagger multiplier, airborne bounce and clamped single-hit damage', () => {
  const target = new Dummy(100, 100, false);
  target.state = 'STAGGER';
  const hit = new Projectile(80, 100, 0, 0, 820, 14, 90);
  assert.equal(hit.update(DT, WORLD_SIZE, target, undefined, true), 21);
  assert.equal(target.hp, 79);
  assert.equal(target.vel.x, 90);
  assert.equal(hit.update(DT, WORLD_SIZE, target, undefined, true), 0);

  target.z = 50;
  target.state = 'AIRBORNE';
  assert.equal(new Projectile(80, 100, 50, 0, 820, 14, 90).update(DT, WORLD_SIZE, target, undefined, true), 14);
  assert.equal(target.vz, 150);
  target.hp = 4;
  assert.equal(new Projectile(80, 100, 50, 0, 820, 14, 90).update(DT, WORLD_SIZE, target, undefined, true), 4);
  assert.equal(target.hp, 0);
  const pass = new Projectile(80, 100, 50, 0, 820, 14, 90);
  assert.equal(pass.update(DT, WORLD_SIZE, target, undefined, true), 0);
  assert.equal(pass.alive, true);
});

test('new shots can hit on birth tick after melee, with newest-first impact order and no PvP or reflection', () => {
  const f = fixture('a', 'b');
  f.raw('a').pos = { x: 778, y: 360 };
  f.raw('b').pos = { x: 760, y: 360 };
  f.input('a', 'SKILL_2');
  f.input('b', 'ATTACK');
  f.step(6);
  const hits = f.world.drainCombatEvents();
  assert.deepEqual(hits.map(({ type, damage }) => [type, damage]), [
    ['MELEE_HIT', 15], ['PROJECTILE_HIT', 14], ['PROJECTILE_HIT', 14], ['PROJECTILE_HIT', 14],
  ]);
  assert.deepEqual(hits.slice(1).map((hit) => hit.type === 'PROJECTILE_HIT' && hit.projectileId), [2, 1, 0]);
  assert.ok(hits.every((hit) => hit.tick === f.world.currentTick));
  assert.deepEqual(f.shots(), []);
  assert.equal(f.snapshot().dummy?.hp, 43);

  const pass = fixture('caster', 'defender');
  pass.raw('caster').pos = { x: 650, y: 360 };
  pass.raw('defender').pos = { x: 712, y: 360 };
  pass.input('caster', 'SKILL_2');
  pass.step(5);
  pass.input('defender', 'PARRY');
  pass.step();
  assert.equal(pass.player('defender').parry, 'PARRY_ACTIVE');
  assert.equal(pass.player('defender').hp, 100);
  assert.equal(pass.player('caster').hp, 100);
  assert.equal(pass.shots().length, 3);
  assert.deepEqual(pass.world.drainCombatEvents(), []);

  const counter = fixture('a');
  counter.raw('a').pos = { x: 778, y: 360 };
  counter.input('a', 'SKILL_2');
  counter.step(5);
  counter.state.dummy.state = 'ATTACK_ACTIVE';
  counter.state.dummy.stateTimer = DUMMY_ATTACK.active;
  counter.state.dummy.facingAngle = Math.PI;
  counter.step();
  const sameTick = counter.world.drainCombatEvents();
  assert.equal(sameTick[0].type, 'MELEE_HIT');
  assert.equal(sameTick[0].targetId, 'a');
  assert.ok(sameTick.slice(1).length > 0 && sameTick.slice(1).every((event) => event.type === 'PROJECTILE_HIT'));
  assert.equal(counter.player('a').hp, 80);
});

test('lethal volley cannot damage a defeated dummy and the reset tick stays protected', () => {
  const f = fixture('a');
  f.raw('a').pos = { x: 778, y: 360 };
  f.state.dummy.hp = 5;
  f.input('a', 'SKILL_2');
  f.step(6);
  const hits = f.world.drainCombatEvents();
  assert.equal(hits.length, 1);
  assert.equal(hits[0].damage, 5);
  assert.equal(f.snapshot().dummy?.hp, 0);
  assert.equal(f.shots().length, 2);
  f.step(Math.round(DUMMY_RESET_SECONDS * SIMULATION_HZ) - 1);
  assert.equal(f.snapshot().dummy?.hp, 0);
  f.step();
  assert.equal(f.snapshot().dummy?.hp, 100);
  assert.deepEqual(f.world.drainCombatEvents(), []);
});

test('owner defeat interrupts pending cast but fired shots survive respawn and are removed at disconnect', () => {
  for (const fired of [false, true]) {
    const f = fixture('a');
    f.raw('a').pos = { x: 765, y: 300 };
    f.raw('a').hp = 20;
    f.state.dummy.pos = { x: 832, y: 300 };
    f.input('a', 'SKILL_2', 0, { x: 0, y: 300 / WORLD_SIZE.height });
    f.step(fired ? 6 : 3);
    const ids = f.shots().map((shot) => shot.id);
    f.state.dummy.state = 'ATTACK_ACTIVE';
    f.state.dummy.stateTimer = DUMMY_ATTACK.active;
    f.state.dummy.facingAngle = Math.PI;
    f.step();
    assert.equal(f.player('a').reaction, 'DEFEATED');
    assert.equal(f.player('a').casting, undefined);
    f.input('a', 'SKILL_2', 1);
    f.step(Math.round(PLAYER_RESET_SECONDS * SIMULATION_HZ));
    assert.equal(f.player('a').hp, 100);
    assert.deepEqual(f.shots().map((shot) => shot.id), ids);
    f.world.despawn('a');
    assert.deepEqual(f.shots(), []);
    f.world.spawn('new-a');
    assert.deepEqual(f.shots(), []);
  }
});

test('protocol rejects client-controlled projectile properties and invalid snapshot IDs or state', () => {
  const input = { version: PROTOCOL_VERSION, type: 'input', seq: 0, move: STILL, aim: STILL };
  for (const action of [
    { type: 'SHOOT', id: 0 }, { type: 'SKILL_2', id: 0, speed: 1000 }, { type: 'SKILL_2', id: 0, ownerId: 'fake' },
    { type: 'SKILL_2', id: 0, projectileId: 9 }, { type: 'SKILL_2', id: -1 },
  ]) assert.deepEqual(parseClientMessage(JSON.stringify({ ...input, action })), { error: 'INVALID_MESSAGE' });
  assert.deepEqual(parseClientMessage('{"version":1,"type":"input","seq":0,"move":{"x":0,"y":0},"aim":{"x":1e400,"y":0},"action":{"type":"SKILL_2","id":0}}'),
    { error: 'INVALID_MESSAGE' });

  const f = fixture('a', 'b');
  f.input('a', 'SKILL_2');
  f.input('b', 'SKILL_2');
  f.step(6);
  assert.equal(f.shots().length, 6);
  assert.equal(new Set(f.shots().map(({ id }) => id)).size, 6);
  const original = f.snapshot();
  const shot = f.shots()[0];
  assert.ok(parseServerMessage(JSON.stringify(original)));
  for (const projectiles of [
    [{ ...shot, ownerId: 'missing' }], [{ ...shot, life: 0 }], [{ ...shot, life: 0.86 }],
    [{ ...shot, angle: 4 }], [shot, shot],
    Array.from({ length: MAX_ACTIVE_PROJECTILES + 1 }, (_, id) => ({ ...shot, id })),
  ]) assert.equal(parseServerMessage(JSON.stringify({ ...original, projectiles })), undefined);
});

test('offline volley still uses the original cast timing, projectile trail and hit-stop', () => {
  const offline = new Player(778, 360);
  const dummy = new Dummy(832, 360);
  const shots: Projectile[] = [];
  const stops: number[] = [];
  offline.queueAction('SKILL_2');
  for (let i = 0; i < 5; i++) offline.update(DT, STILL, dummy.pos, WORLD_SIZE, dummy, shots, (dt) => stops.push(dt));
  assert.equal(shots.length, 0);
  offline.update(DT, STILL, dummy.pos, WORLD_SIZE, dummy, shots, (dt) => stops.push(dt));
  assert.equal(shots.length, 3);
  for (const shot of shots) shot.update(DT, WORLD_SIZE, dummy, (dt) => stops.push(dt));
  assert.equal(dummy.hp, 58);
  assert.ok(shots.every((shot) => shot.trail.length === 1 && !shot.alive));
  assert.deepEqual(stops, [0.025, 0.025, 0.025]);
});
