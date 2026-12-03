import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GameWorld } from '../src/server/GameWorld.ts';
import { AIR_COMBO, BASIC_COMBO, PARRY_CONFIG } from '../src/shared/combat.ts';
import { PVP_PARRY_STAGGER_SECONDS, SIMULATION_HZ, WORLD_SIZE, type CombatMode } from '../src/shared/config.ts';
import type { Dummy } from '../src/shared/Dummy.ts';
import type { Player, OnlineAction } from '../src/shared/Player.ts';
import { Projectile } from '../src/shared/Projectile.ts';
import { MAX_COMBAT_EVENTS, PROTOCOL_VERSION, parseServerMessage } from '../src/shared/protocol.ts';

const DT = 1 / SIMULATION_HZ;
const STILL = { x: 0, y: 0 };

function arena(mode: CombatMode | undefined = 'PVP', ids = ['a', 'b', 'c']) {
  const world = new GameWorld(mode);
  const state = world as unknown as {
    players: Map<string, { player: Player; actions: unknown[] }>;
    dummy: Dummy;
    projectiles: { id: number; ownerId: string; shot: Projectile }[];
  };
  const raw = (id: string) => state.players.get(id)!.player;
  let now = 0;
  let seq = 0;
  for (const id of ids) assert.ok(world.spawn(id));
  state.dummy.pos = { x: 1000, y: 500 };
  state.dummy.attackCooldownTimer = 100;

  function place(id: string, x: number, y = 300, z = 0) {
    Object.assign(raw(id), { pos: { x, y }, z, vz: 0, vel: { ...STILL } });
  }
  place('a', 300);
  place('b', 373);
  place('c', 800);

  function input(id: string, type?: OnlineAction, x = 1000, actionId = seq, move = STILL) {
    world.setInput(id, {
      version: PROTOCOL_VERSION, type: 'input', seq: seq++, move, aim: { x: x / WORLD_SIZE.width, y: 300 / WORLD_SIZE.height },
      action: type ? { type, id: actionId } : undefined,
    }, now);
  }
  function step(count = 1) {
    for (let i = 0; i < count; i++) world.step(DT, (now += DT * 1000));
  }
  function until(predicate: () => boolean) {
    for (let i = 0; i < 90 && !predicate(); i++) step();
    assert.ok(predicate(), 'expected simulation state');
  }
  function shoot(x: number, y = 300, z = 0, speed = 820) {
    const shot = new Projectile(x, y, z, 0, speed, 14, 90);
    state.projectiles.push({ id: 100 + state.projectiles.length, ownerId: 'a', shot });
    return shot;
  }

  return {
    world, state, raw, place, input, step, until, shoot,
    events: () => world.drainCombatEvents(),
    snapshot: () => world.snapshot(Math.floor(now)),
  };
}

test('default PvE disables both player attack paths and Dummy combat works in both modes', () => {
  assert.equal(new GameWorld().combatMode, 'PVE');
  for (const mode of ['PVE', 'PVP'] as const) {
    const game = arena(mode);
    game.input('a', 'ATTACK');
    game.step(7);
    assert.equal(game.raw('b').hp, mode === 'PVP' ? 85 : 100);
    game.place('b', 530);
    game.input('a', 'SKILL_2');
    game.step(38);
    assert.ok(mode === 'PVP' ? game.raw('b').hp < 85 : game.raw('b').hp === 100);
    assert.equal(game.raw('a').hp, 100);
    assert.equal(game.raw('b').skill2CooldownTimer, 0);
    game.place('b', 650, 450);
    game.state.dummy.pos = { x: 425, y: 300 };
    game.state.dummy.state = 'STAGGER';
    game.state.dummy.stateTimer = 1;
    game.place('a', 350);
    game.input('a', 'ATTACK');
    game.step(10);
    assert.equal(game.state.dummy.hp, 77);
    game.state.dummy.state = 'ATTACK_ACTIVE';
    game.state.dummy.stateTimer = 1;
    game.state.dummy.facingAngle = Math.PI;
    game.step();
    assert.equal(game.raw('a').hp, 80);
    assert.equal(game.raw('a').state, 'STAGGER');
  }
});

for (const [kind, combo] of [['ground', BASIC_COMBO], ['air', AIR_COMBO]] as const) {
  test(`PvP executes every ${kind} combo stage with base damage and Player hit reaction`, () => {
    const game = arena();
    const [attackerId, targetId] = kind === 'ground' ? ['a', 'b'] : ['b', 'a'];
    const attacker = game.raw(attackerId);
    const target = game.raw(targetId);
    let hp = 100;
    for (const [stage, attack] of combo.entries()) {
      const z = kind === 'ground' ? 0 : 300;
      game.place(attackerId, 400, 300, z);
      game.place(targetId, 470, 300, z);
      game.input(targetId);
      target.state = 'STAGGER';
      target.stateTimer = 1;
      const actionId = 20 + stage;
      game.input(attackerId, 'ATTACK', 1000, actionId);
      game.step();
      assert.equal(game.snapshot().players.find(({ id }) => id === attackerId)?.attack?.stage, stage + 1);
      assert.equal(attacker.currentAttackData, attack);
      game.until(() => attacker.state === 'ATTACK_ACTIVE');
      assert.deepEqual(game.events(), []);
      const vz = target.vz;
      game.step();
      hp -= attack.damage;
      assert.equal(target.hp, hp);
      assert.equal(target.vel.x, attack.knockback);
      assert.equal(target.vz, z === 0 ? 0 : vz - 1350 * 0.95 * DT);
      assert.equal(target.stateTimer, 0.22);
      assert.equal(attacker.hp, 100);
      assert.deepEqual(game.events().map(({ damage }) => damage), [attack.damage]);
      // Duplicate action IDs and the remaining active frames cannot repeat this damage.
      game.input(attackerId, 'ATTACK', 1000, actionId);
      game.until(() => attacker.state === 'IDLE');
      assert.equal(target.hp, hp);
      assert.deepEqual(game.events(), []);
    }
  });
}

test('arc and Z misses leave a swing available while dash contact consumes it across all targets', () => {
  const game = arena();
  game.place('b', 550);
  game.place('c', 240);
  game.input('a', 'ATTACK');
  game.until(() => game.raw('a').state === 'ATTACK_ACTIVE');
  game.step();
  assert.equal(game.raw('a').hasHitCurrentSwing, false);
  game.place('b', 360, 300, 65);
  game.step();
  assert.equal(game.raw('a').hasHitCurrentSwing, false);
  game.place('b', 360);
  game.place('c', 410);
  game.input('b', 'DASH');
  game.step();
  assert.equal(game.raw('b').state, 'DASH');
  assert.equal(game.raw('a').hasHitCurrentSwing, true);
  game.step(3);
  assert.deepEqual(game.events(), []);
  assert.equal(game.raw('c').hp, 100);

  const jumping = arena();
  jumping.input('b', 'JUMP');
  jumping.step(9);
  jumping.input('a', 'ATTACK');
  jumping.step(10);
  assert.ok(jumping.raw('b').z > 65);
  assert.equal(jumping.raw('b').hp, 100);
});

test('nearest melee target wins and equal distances break ties by ID independently of insertion order', () => {
  for (const ids of [['a', 'b', 'c'], ['c', 'b', 'a']]) {
    const game = arena('PVP', ids);
    game.place('b', 375);
    game.place('c', 375);
    game.input('a', 'ATTACK');
    game.step(10);
    assert.deepEqual(game.events().map(({ targetId }) => targetId), ['b']);
    assert.equal(game.raw('c').hp, 100);
  }
  const game = arena();
  game.place('c', 345);
  game.input('a', 'ATTACK');
  game.step(10);
  assert.deepEqual(game.events().map(({ targetId }) => targetId), ['c']);
});

test('either player can parry from any facing on the contact tick and interruption clears the pending combo', () => {
  for (const [attacker, defender, aim, velocity] of [['a', 'b', 1000, -120], ['b', 'a', 0, 120]] as const) {
    const game = arena();
    game.input(attacker, 'ATTACK', aim);
    game.until(() => game.raw(attacker).state === 'ATTACK_ACTIVE');
    game.input(attacker, 'ATTACK', aim);
    game.input(defender, 'PARRY', aim);
    game.step();
    assert.equal(game.raw(defender).hp, 100);
    assert.equal(game.raw(defender).vel.x, velocity);
    assert.equal(game.raw(defender).state, 'IDLE');
    assert.equal(game.raw(defender).parryCooldownTimer, 0);
    assert.equal(game.raw(attacker).stateTimer, PVP_PARRY_STAGGER_SECONDS);
    assert.equal(game.raw(attacker).bufferedAction, null);
    assert.equal(game.raw(attacker).hasHitCurrentSwing, false);
    assert.deepEqual(game.events().map(({ type, attackerId, targetId }) => [type, attackerId, targetId]),
      [['PARRY_SUCCESS', attacker, defender]]);
    game.step(60);
    assert.deepEqual(game.events(), []);
    assert.equal(game.raw(attacker).state, 'IDLE');
  }
});

test('early, late, and cooldown-blocked parry take damage; out-of-arc parry earns no reward', () => {
  for (const timing of ['early', 'late', 'cooldown', 'miss']) {
    const game = arena();
    if (timing === 'early') {
      game.input('b', 'PARRY');
      game.step(12);
    }
    if (timing === 'miss') game.place('b', 220);
    game.input('a', 'ATTACK');
    game.until(() => game.raw('a').state === 'ATTACK_ACTIVE');
    if (timing === 'cooldown') {
      game.raw('b').parryCooldownTimer = PARRY_CONFIG.cooldown;
      game.input('b', 'PARRY');
    }
    if (timing === 'miss') game.input('b', 'PARRY');
    game.step();
    if (timing === 'late') {
      game.input('b', 'PARRY');
      game.step();
    }
    assert.equal(game.raw('b').hp, timing === 'miss' ? 100 : 85);
    assert.ok(game.events().every((event) => event.type !== 'PARRY_SUCCESS'));
    if (timing === 'miss') assert.ok(game.raw('b').parryCooldownTimer > 0);
  }
});

test('simultaneous melee rotates priority, and stagger or defeat cancels unresolved attacks', () => {
  for (const idleTicks of [0, 1]) {
    const winner = idleTicks === 0 ? 'a' : 'b';
    const loser = idleTicks === 0 ? 'b' : 'a';
    for (const order of [['a', 'b', 'c'], ['b', 'c', 'a']]) {
      const game = arena('PVP', order);
      game.step(idleTicks);
      game.raw(loser).hp = 6;
      game.input('a', 'ATTACK');
      game.input('b', 'ATTACK', 0);
      game.step(6);
      assert.deepEqual(game.events().map((event) => [event.attackerId, event.targetId, event.damage]), [[winner, loser, 6]]);
      assert.equal(game.raw(loser).hp, 0);
    }
  }
});

test('one parry reward when two attacks contact on the same tick and the next attack damages', () => {
  const game = arena();
  game.place('a', 300);
  game.place('b', 366);
  game.place('c', 432);
  game.input('a', 'ATTACK');
  game.input('c', 'ATTACK', 0);
  game.until(() => game.raw('a').state === 'ATTACK_ACTIVE');
  game.input('b', 'PARRY');
  game.step();
  assert.deepEqual(game.events().map(({ type, targetId }) => [type, targetId]), [['PARRY_SUCCESS', 'b'], ['MELEE_HIT', 'b']]);
  assert.equal(game.raw('b').hp, 85);
});

test('PvP projectile sweep picks first entry across player and Dummy hitboxes, with stable ties', () => {
  const game = arena('PVP', ['c', 'a', 'b']);
  game.place('a', 300);
  game.place('b', 355);
  game.place('c', 350);
  game.state.dummy.pos = { x: 359, y: 300 };
  game.shoot(300, 300, 0, 4200);
  game.step();
  const [hit] = game.events();
  assert.equal(hit.targetId, 'c');
  assert.equal(hit.x, 318);
  assert.equal(hit.damage, 14);
  assert.equal(game.raw('a').hp, 100);
  assert.equal(game.raw('b').hp, 100);
  assert.equal(game.state.dummy.hp, 100);
  assert.equal(game.state.projectiles.length, 0);

  game.place('b', 350);
  game.place('c', 350);
  game.shoot(300, 300, 0, 4200);
  game.step();
  assert.equal(game.events()[0].targetId, 'b');
  game.state.dummy.pos = { x: 330, y: 300 };
  game.shoot(290, 300, 0, 4200);
  game.step();
  assert.equal(game.events()[0].targetId, game.snapshot().dummy?.id);
  assert.equal(game.state.dummy.hp, 86);
});

test('projectile Z and dash filter contacts, while parry takes base damage, interrupts and never reflects', () => {
  const game = arena();
  game.place('b', 350, 300, 65);
  game.place('c', 390);
  game.shoot(300, 300, 0, 6000);
  game.step();
  assert.equal(game.events()[0].targetId, 'c');
  game.place('b', 350);
  game.input('b', 'DASH');
  game.shoot(300, 300, 0, 6000);
  game.step();
  assert.equal(game.events()[0].targetId, 'c');
  assert.equal(game.raw('b').hp, 100);
  game.step(15);
  game.place('b', 350);
  game.input('b', 'PARRY');
  game.shoot(300, 300, 0, 6000);
  game.step();
  assert.deepEqual(game.events().map(({ type, targetId, damage }) => [type, targetId, damage]),
    [['PROJECTILE_HIT', 'b', 14]]);
  assert.equal(game.raw('b').hp, 86);
  assert.equal(game.raw('b').state, 'STAGGER');
  assert.ok(game.raw('b').parryCooldownTimer > 0);
  assert.equal(game.state.projectiles.length, 0);
});

test('grazing projectile sweeps, melee precedes shots, and owner defeat preserves in-flight swords', () => {
  const game = arena();
  game.place('b', 350, 331.9);
  const grazing = game.shoot(350 - 820 * DT / 2);
  game.step();
  assert.equal(grazing.alive, false);
  assert.equal(game.events()[0].targetId, 'b');

  game.place('b', 365);
  game.place('c', 470);
  game.raw('b').hp = 5;
  game.input('a', 'ATTACK');
  game.until(() => game.raw('a').state === 'ATTACK_ACTIVE');
  game.shoot(340, 300, 0, 7200);
  game.step();
  assert.deepEqual(game.events().map(({ type, targetId, damage }) => [type, targetId, damage]),
    [['MELEE_HIT', 'b', 5], ['PROJECTILE_HIT', 'c', 14]]);
  const shot = game.shoot(400, 200);
  game.raw('a').hp = 1;
  game.place('c', 350);
  game.place('a', 400);
  game.step(15);
  game.input('c', 'ATTACK');
  game.step(7);
  assert.equal(game.raw('a').hp, 0);
  assert.ok(shot.alive);
  game.world.despawn('a');
  assert.equal(game.state.projectiles.length, 0);
});

test('defeat clears transport and action state, excludes the respawn tick, and retains identity', () => {
  const game = arena();
  game.raw('b').hp = 1;
  game.input('a', 'ATTACK');
  game.until(() => game.raw('a').state === 'ATTACK_ACTIVE');
  game.input('b', 'ATTACK', 0);
  game.input('b', 'PARRY', 0);
  game.step();
  assert.equal(game.raw('b').hp, 0);
  assert.deepEqual(game.state.players.get('b')!.actions, []);
  const defeated = game.raw('b');
  for (const type of ['ATTACK', 'JUMP', 'DASH', 'PARRY', 'SKILL_2'] as const) {
    game.input('b', type);
    game.step();
    assert.equal(game.raw('b'), defeated);
    assert.equal(defeated.bufferedAction, null);
  }
  game.step(30);
  assert.equal(game.raw('b').hp, 0);
  game.shoot(345);
  game.step();
  assert.equal(game.raw('b').hp, 100);
  assert.equal(game.raw('b').state, 'IDLE');
  assert.equal(game.raw('b').parryCooldownTimer, 0);
  assert.equal(game.snapshot().players.find(({ id }) => id === 'b')?.hp, 100);
  assert.deepEqual(game.events().map(({ damage }) => damage), [1]);
});

test('despawn removes pending attacks and parry targets from combat immediately', () => {
  const game = arena();
  game.input('a', 'ATTACK');
  game.until(() => game.raw('a').state === 'ATTACK_ACTIVE');
  game.world.despawn('a');
  game.input('b', 'PARRY');
  game.step();
  assert.equal(game.raw('b').state, 'PARRY_ACTIVE');
  game.world.despawn('b');
  assert.ok(game.world.spawn('a'));
  assert.equal(game.raw('a').state, 'IDLE');
  game.step(20);
  assert.deepEqual(game.events(), []);
});

test('the event queue drops oldest feedback while snapshot HP remains authoritative', () => {
  const game = arena();
  for (let i = 0; i < MAX_COMBAT_EVENTS + 2; i++) {
    game.place('b', 373);
    game.raw('b').hp = 100;
    game.shoot(360);
    game.step();
  }
  const events = game.events();
  assert.equal(events.length, MAX_COMBAT_EVENTS);
  assert.equal(events[0].id, 2);
  assert.equal(events.at(-1)?.id, MAX_COMBAT_EVENTS + 1);
  assert.equal(game.snapshot().players.find(({ id }) => id === 'b')?.hp, 86);
  assert.ok(parseServerMessage(JSON.stringify({ ...game.snapshot(), projectileEvents: events })));
  assert.equal(parseServerMessage(JSON.stringify({ ...game.snapshot(), combatMode: 'PVE', projectileEvents: events })), undefined);
  assert.equal(parseServerMessage(JSON.stringify({ ...game.snapshot(), combatMode: 'OTHER' })), undefined);
});
