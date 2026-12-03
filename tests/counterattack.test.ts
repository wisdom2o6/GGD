import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GameWorld, PLAYER_RESET_SECONDS } from '../src/server/GameWorld.ts';
import { DUMMY_ATTACK } from '../src/shared/combat.ts';
import { SIMULATION_HZ } from '../src/shared/config.ts';
import type { Dummy } from '../src/shared/Dummy.ts';
import type { Vec2 } from '../src/shared/math.ts';
import type { Player } from '../src/shared/Player.ts';
import { PROTOCOL_VERSION, type ActionRequest } from '../src/shared/protocol.ts';

const DT = 1 / SIMULATION_HZ;
const STILL = { x: 0, y: 0 };

function fixture(positions: Record<string, Vec2>) {
  const world = new GameWorld();
  // Seed precise geometry and timers; every resulting transition still goes through GameWorld.step.
  const state = world as unknown as { dummy: Dummy; players: Map<string, { player: Player }> };
  for (const [id, pos] of Object.entries(positions)) {
    world.spawn(id);
    state.players.get(id)!.player.pos = { ...pos };
  }
  const sequences = new Map<string, number>();
  let tick = 0;
  const snapshot = () => world.snapshot(tick * DT * 1000);
  const dummy = () => snapshot().dummy!;
  const player = (id: string) => snapshot().players.find((player) => player.id === id)!;
  const raw = (id: string) => state.players.get(id)!.player;
  function step(count = 1) {
    for (let i = 0; i < count; i++) world.step(DT, ++tick * DT * 1000);
  }
  function until(predicate: () => boolean, limit = 210) {
    for (let i = 0; i < limit; i++) {
      if (predicate()) return i;
      step();
    }
    assert.fail('Expected transition missed its tick deadline');
  }
  function input(id: string, move = STILL, action?: ActionRequest, sequence?: number) {
    const seq = sequence ?? (sequences.get(id) ?? -1) + 1;
    sequences.set(id, Math.max(seq, sequences.get(id) ?? -1));
    world.setInput(id, { version: PROTOCOL_VERSION, type: 'input', seq, move, aim: { x: 0.65, y: 0.5 }, action }, tick * DT * 1000);
  }
  return { world, state, raw, step, until, input, dummy, player, hits: () => world.drainCombatEvents() };
}

test('counterattack waits for horizontal detection, chooses nearest, and breaks ties by join order', () => {
  const game = fixture({ far: { x: 600, y: 360 }, first: { x: 690, y: 360 }, second: { x: 975, y: 360 } });
  game.step(160);
  assert.equal(game.dummy().attack, undefined);
  assert.equal(game.state.dummy.attackCooldownTimer, 2.2);
  game.raw('first').pos.x = 732;
  game.raw('second').pos.x = 912;
  assert.ok(game.until(() => game.dummy().attack?.phase === 'ATTACK_STARTUP') >= 132);
  assert.equal(game.dummy().attack?.targetId, 'second');

  const tie = fixture({ first: { x: 732, y: 360 }, second: { x: 932, y: 360 } });
  tie.state.dummy.attackCooldownTimer = 0;
  tie.step();
  assert.equal(tie.dummy().attack?.targetId, 'first');
  assert.equal(tie.dummy().facingAngle, Math.PI);
});

test('startup tracks only its target before locking direction, then active misses a player who leaves the arc', () => {
  const game = fixture({ a: { x: 760, y: 360 } });
  game.state.dummy.attackCooldownTimer = 0;
  game.step();
  assert.equal(game.dummy().attack?.targetId, 'a');
  game.raw('a').pos = { x: 832, y: 424 };
  game.step(18);
  assert.equal(game.dummy().facingAngle, Math.PI / 2);
  game.raw('a').pos = { x: 760, y: 360 };
  const remaining = game.until(() => game.dummy().attack?.phase === 'ATTACK_ACTIVE');
  assert.ok(remaining >= 8 && remaining <= 10);
  assert.equal(game.dummy().facingAngle, Math.PI / 2);
  const active = game.until(() => game.dummy().attack?.phase === 'ATTACK_RECOVERY');
  assert.ok(active >= 6 && active <= 7);
  const recovery = game.until(() => game.dummy().attack === undefined);
  assert.ok(recovery >= 24 && recovery <= 25);
  assert.equal(game.player('a').hp, 100);
  assert.deepEqual(game.hits(), []);
});

test('a counterattack damages once, interrupts melee, and applies knockback and stun even without further input', () => {
  const game = fixture({ a: { x: 758, y: 360 } });
  game.state.dummy.attackCooldownTimer = 0;
  game.step();
  game.until(() => game.dummy().attack?.phase === 'ATTACK_ACTIVE');
  const x = game.player('a').x;
  game.input('a', STILL, { id: 0, type: 'ATTACK' });
  game.step();
  assert.equal(game.player('a').hp, 80);
  assert.equal(game.player('a').reaction, 'STAGGER');
  assert.equal(game.player('a').attack, undefined);
  assert.equal(game.raw('a').stateTimer, 0.22);
  assert.equal(game.raw('a').vel.x, -DUMMY_ATTACK.knockback);
  assert.deepEqual(game.hits(), [{
    type: 'MELEE_HIT', id: 0, tick: game.world.currentTick,
    attackerId: game.dummy().id, targetId: 'a', damage: 20, x, y: 360,
  }]);
  game.step(13);
  assert.ok(game.player('a').x < x);
  assert.equal(game.player('a').reaction, 'STAGGER');
  game.step();
  assert.equal(game.player('a').reaction, undefined);
  assert.equal(game.player('a').hp, 80);
  assert.deepEqual(game.hits(), []);
  game.until(() => game.dummy().attack === undefined);
  game.raw('a').pos = { x: 750, y: 360 };
  game.raw('a').vel = STILL;
  const cooldown = game.until(() => game.dummy().attack?.phase === 'ATTACK_STARTUP');
  assert.ok(cooldown >= 132 && cooldown <= 133);
});

test('startup and active disconnects clear the lock; a bystander in the original arc can take the only hit', () => {
  for (const disconnectPhase of ['ATTACK_STARTUP', 'ATTACK_ACTIVE']) {
    const game = fixture({ a: { x: 760, y: 360 }, b: { x: 700, y: 455 }, c: { x: 725, y: 455 } });
    game.state.dummy.attackCooldownTimer = 0;
    game.step();
    game.until(() => game.dummy().attack?.phase === disconnectPhase);
    assert.equal(game.dummy().attack?.targetId, 'a');
    const facing = game.dummy().facingAngle;
    game.world.despawn('a');
    game.raw('b').pos = { x: 756, y: 360 };
    game.raw('c').pos = { x: 750, y: 372 };
    assert.equal(game.dummy().attack?.targetId, undefined);
    game.until(() => game.dummy().attack?.phase === 'ATTACK_RECOVERY');
    assert.equal(game.dummy().facingAngle, facing);
    assert.equal(game.player('b').hp, 80);
    assert.equal(game.player('c').hp, 100);
    assert.deepEqual(game.hits().map((hit) => hit.targetId), ['b']);
  }
});

test('moving out, a high jump, and a dash inside the hitbox avoid damage for different reasons', () => {
  for (const defense of ['out', 'jump', 'dash', 'lowJump']) {
    const game = fixture({ a: { x: 758, y: 360 } });
    game.state.dummy.attackCooldownTimer = 0;
    game.step(19);
    if (defense === 'out') game.input('a', { x: -1, y: 0 }, { id: 0, type: 'DASH' });
    if (defense === 'jump') game.input('a', STILL, { id: 0, type: 'JUMP' });
    game.until(() => game.dummy().attack?.phase === 'ATTACK_ACTIVE');
    if (defense === 'dash') {
      game.raw('a').pos = { ...game.state.dummy.pos };
      game.input('a', { x: 1, y: 0 }, { id: 0, type: 'DASH' });
    }
    if (defense === 'lowJump') game.input('a', STILL, { id: 0, type: 'JUMP' });
    game.step();
    if (defense === 'dash') {
      assert.equal(game.player('a').dashing, true);
      assert.ok(game.state.dummy.hasHitCurrentSwing);
    }
    if (defense === 'jump') assert.ok((game.player('a').z ?? 0) >= 45);
    if (defense === 'lowJump') assert.equal(game.player('a').reaction, 'STAGGER');
    game.until(() => game.dummy().attack?.phase === 'ATTACK_RECOVERY');
    assert.equal(game.player('a').hp, defense === 'lowJump' ? 80 : 100);
    assert.equal(game.hits().length, defense === 'lowJump' ? 1 : 0);
  }
});

test('player defeat clamps damage, excludes the target, and drops actions until a fresh input after recovery', () => {
  const game = fixture({ a: { x: 758, y: 360 }, b: { x: 914, y: 360 } });
  game.raw('a').hp = 5;
  game.state.dummy.attackCooldownTimer = 0;
  game.step(2);
  game.until(() => game.dummy().attack?.phase === 'ATTACK_ACTIVE');
  game.step();
  const defeated = game.player('a');
  assert.equal(defeated.hp, 0);
  assert.equal(defeated.reaction, 'DEFEATED');
  assert.equal(game.hits()[0].damage, 5);
  game.input('a', { x: 1, y: 0 }, { id: 0, type: 'ATTACK' });
  game.input('a', { x: 1, y: 0 }, { id: 1, type: 'JUMP' });
  game.input('a', { x: 1, y: 0 }, { id: 2, type: 'DASH' });
  game.step(12);
  assert.deepEqual(game.player('a'), defeated);
  game.state.dummy.state = 'IDLE';
  game.state.dummy.attackCooldownTimer = 0;
  game.step();
  assert.equal(game.dummy().attack?.targetId, 'b');
  game.step(Math.round(PLAYER_RESET_SECONDS * SIMULATION_HZ) - 13);
  const recovered = game.player('a');
  assert.equal(recovered.hp, 100);
  assert.equal(recovered.reaction, undefined);
  assert.equal(recovered.x, 320);
  game.input('a', { x: 1, y: 0 }, { id: 3, type: 'ATTACK' }, 1);
  game.step();
  assert.deepEqual(game.player('a'), recovered);
  game.input('a', STILL, { id: 2, type: 'DASH' });
  game.step();
  assert.equal(game.player('a').dashing, false);
  game.input('a', { x: 1, y: 0 }, { id: 3, type: 'DASH' });
  game.step();
  assert.equal(game.player('a').dashing, true);
});

test('player attack resolves first; a startup interrupt or lethal hit prevents an otherwise valid counterattack', () => {
  for (const lethal of [false, true]) {
    const game = fixture({ a: { x: 758, y: 360 } });
    if (lethal) game.state.dummy.hp = 15;
    game.input('a', STILL, { id: 0, type: 'ATTACK' });
    game.step(5);
    game.state.dummy.state = lethal ? 'ATTACK_ACTIVE' : 'ATTACK_STARTUP';
    game.state.dummy.stateTimer = DT / 2;
    game.state.dummy.facingAngle = Math.PI;
    game.step();
    assert.equal(game.player('a').hp, 100);
    assert.equal(game.dummy().attack, undefined);
    assert.deepEqual(game.hits().map((hit) => hit.attackerId), ['a']);
    if (lethal) {
      assert.equal(game.dummy().state, 'DEFEATED');
      game.step(36);
      assert.equal(game.dummy().hp, 100);
      assert.equal(game.dummy().attack, undefined);
      assert.equal(game.state.dummy.attackCooldownTimer, 2.2);
    } else {
      assert.equal(game.dummy().state, 'IDLE');
      assert.ok(game.state.dummy.attackCooldownTimer < 1.2);
    }
  }
});
