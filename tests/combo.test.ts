import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GameWorld, PLAYER_RESET_SECONDS } from '../src/server/GameWorld.ts';
import { AIR_COMBO, BASIC_COMBO } from '../src/shared/combat.ts';
import { ACTION_BUFFER_SECONDS, MAX_PENDING_ACTIONS, SIMULATION_HZ, WORLD_SIZE } from '../src/shared/config.ts';
import { Dummy } from '../src/shared/Dummy.ts';
import { Player, type OnlineAction } from '../src/shared/Player.ts';
import { PROTOCOL_VERSION, parseClientMessage } from '../src/shared/protocol.ts';

const DT = 1 / SIMULATION_HZ;
const STILL = { x: 0, y: 0 };
const AIM = { x: 0.65, y: 0.5 };

function arena(...ids: string[]) {
  const world = new GameWorld();
  // Seed geometry and cooldowns at exact boundaries; execute all actions through the authority.
  const state = world as unknown as { dummy: Dummy; players: Map<string, { player: Player; actions: unknown[] }> };
  for (const id of ids) {
    assert.ok(world.spawn(id));
    state.players.get(id)!.player.pos = { x: 760, y: 360 };
  }
  state.dummy.attackCooldownTimer = 100;
  const sequences = new Map<string, number>();
  let now = 0;
  const raw = (id: string) => state.players.get(id)!.player;
  const player = (id: string) => world.snapshot(now).players.find((entity) => entity.id === id)!;
  function input(id: string, type?: OnlineAction, actionId = 0, aim = AIM) {
    const seq = (sequences.get(id) ?? -1) + 1;
    sequences.set(id, seq);
    world.setInput(id, {
      version: PROTOCOL_VERSION, type: 'input', seq, move: STILL, aim,
      action: type ? { type, id: actionId } : undefined,
    }, now);
  }
  function step(count = 1) {
    for (let i = 0; i < count; i++) world.step(DT, (now += DT * 1000));
  }
  function until(predicate: () => boolean, limit = 80) {
    for (let i = 0; i <= limit; i++) {
      if (predicate()) return i;
      if (i < limit) step();
    }
    assert.fail('Combo did not reach the expected phase');
  }
  return { world, state, raw, player, input, step, until, age(ms: number) { now += ms; }, hits: () => world.drainCombatEvents() };
}

function durationTicks(seconds: number) {
  let ticks = 0;
  while (seconds > 0) {
    seconds -= DT;
    ticks++;
  }
  return ticks;
}

function aimDummyAtReach(game: ReturnType<typeof arena>, id: string, offset = 72, verticalOffset = 0) {
  const player = game.raw(id);
  game.state.dummy.pos = { x: player.pos.x + offset, y: player.pos.y };
  game.state.dummy.z = player.z + verticalOffset;
  game.state.dummy.vz = 0;
  game.state.dummy.vel = { ...STILL };
  game.state.dummy.state = 'IDLE';
}

test('ground combo completes all three stages with original frame times and damage, then wraps', () => {
  const game = arena('a');
  const a = game.raw('a');
  for (const [index, definition] of BASIC_COMBO.entries()) {
    aimDummyAtReach(game, 'a');
    game.input('a', 'ATTACK', index, { x: (a.pos.x + 72) / WORLD_SIZE.width, y: 0.5 });
    game.step();
    assert.deepEqual(game.player('a').attack, { stage: index + 1, air: false, phase: 'ATTACK_STARTUP' });
    assert.equal(a.currentAttackData, definition);
    assert.equal(game.until(() => a.state === 'ATTACK_ACTIVE'), durationTicks(definition.startup) - 1);
    assert.equal(game.hits().length, 0);
    assert.equal(game.until(() => a.state === 'ATTACK_RECOVERY'), durationTicks(definition.active));
    assert.deepEqual(game.hits().map((hit) => hit.damage), [definition.damage]);
    assert.equal(game.until(() => a.state === 'IDLE'), durationTicks(definition.recovery));
    assert.equal(game.hits().length, 0);
  }
  assert.equal(game.state.dummy.hp, 30);
  game.input('a', 'ATTACK', 3);
  game.step();
  assert.equal(game.player('a').attack?.stage, 1);
});

test('the selected ground stage changes range and angle, and a miss still advances the combo', () => {
  for (const aimAngle of [0, 70 * Math.PI / 180]) {
    const game = arena('a');
    const a = game.raw('a');
    const target = { x: 832, y: 360 };
    for (const stage of [1, 2, 3]) {
      a.pos = { x: 740, y: 360 };
      a.vel = { ...STILL };
      const aim = { x: (a.pos.x + Math.cos(aimAngle) * 100) / WORLD_SIZE.width, y: (a.pos.y + Math.sin(aimAngle) * 100) / WORLD_SIZE.height };
      game.input('a', 'ATTACK', stage, aim);
      game.step();
      assert.equal(game.player('a').attack?.stage, stage);
      game.until(() => a.state === 'ATTACK_ACTIVE');
      if (aimAngle === 0) aimDummyAtReach(game, 'a', 142);
      else game.state.dummy.pos = { ...target };
      game.until(() => a.state === 'IDLE');
      assert.deepEqual(game.hits().map((hit) => hit.damage), stage === 3 ? [35] : []);
    }
  }
});

test('air combo selects all three aerial definitions and preserves vertical hit checks, lift and slam', () => {
  const game = arena('a');
  const a = game.raw('a');
  game.input('a', 'JUMP', 0);
  game.step();
  assert.ok(a.z > 0);
  a.z = 105;
  a.vz = 0;
  for (const [index, definition] of AIR_COMBO.entries()) {
    game.input('a', 'ATTACK', index + 1, { x: (a.pos.x + 72) / WORLD_SIZE.width, y: 0.5 });
    game.step();
    assert.deepEqual(game.player('a').attack, { stage: index + 1, air: true, phase: 'ATTACK_STARTUP' });
    assert.equal(a.currentAttackData, definition);
    assert.equal(game.until(() => a.state === 'ATTACK_ACTIVE'), durationTicks(definition.startup) - 1);
    if (index === 1) {
      aimDummyAtReach(game, 'a', 72, 70);
      game.step();
      assert.deepEqual(game.hits(), []);
    }
    aimDummyAtReach(game, 'a');
    game.step();
    assert.deepEqual(game.hits().map((hit) => hit.damage), [definition.damage]);
    assert.equal(game.state.dummy.vz, definition.launchVz! - 1350 * DT);
    if (index < 2) assert.ok(a.vz >= 170);
    game.until(() => a.state === 'IDLE');
  }
  assert.equal(game.state.dummy.hp, 13);
  const slam = game.world.snapshot(0).dummy?.groundSlam;
  assert.equal(slam, game.state.dummy.groundSlamEffectTimer);
  assert.ok((slam ?? 0) > 0);
});

test('landing keeps the selected aerial swing, then applies the original grounded recovery progression', () => {
  const game = arena('a');
  const a = game.raw('a');
  a.pos.x = 450;
  a.z = 100;
  game.input('a', 'ATTACK', 0);
  game.step();
  game.until(() => a.state === 'ATTACK_RECOVERY' && a.stateTimer < 0.08);
  game.input('a', 'ATTACK', 1);
  game.until(() => game.player('a').attack?.stage === 2);
  a.z = 1;
  a.vz = -180;
  game.step();
  assert.equal(a.z, 0);
  assert.deepEqual(game.player('a').attack, { stage: 2, air: true, phase: 'ATTACK_STARTUP' });
  game.until(() => a.state === 'IDLE');
  game.input('a', 'ATTACK', 2);
  game.step();
  assert.deepEqual(game.player('a').attack, { stage: 2, air: false, phase: 'ATTACK_STARTUP' });
});

test('a late buffered click survives movement messages; early, duplicate, stale and timed-out clicks cannot chain', () => {
  const game = arena('a');
  const a = game.raw('a');
  a.pos.x = 450;
  game.input('a', 'ATTACK', 10);
  game.step();
  game.input('a', 'ATTACK', 11);
  game.until(() => a.state === 'ATTACK_RECOVERY' && a.stateTimer < 0.08);
  assert.equal(a.bufferedAction, null);
  game.input('a', 'ATTACK', 11);
  game.input('a', 'ATTACK', 9);
  game.step();
  assert.equal(a.bufferedAction, null);
  game.input('a', 'ATTACK', 12);
  game.input('a');
  game.until(() => game.player('a').attack?.stage === 2);
  game.until(() => a.state === 'IDLE');
  game.step(28);
  assert.equal(a.comboIndex, 0);
  game.input('a', 'ATTACK', 13);
  game.age(ACTION_BUFFER_SECONDS * 1000 + 1);
  game.step();
  assert.equal(game.player('a').attack, undefined);
  game.input('a', 'ATTACK', 14);
  game.step();
  assert.equal(game.player('a').attack?.stage, 1);
});

test('burst requests remain bounded and expire by receipt time without leaking into a later combo stage', () => {
  const game = arena('a');
  const a = game.raw('a');
  for (let id = 0; id < 2 * MAX_PENDING_ACTIONS; id++) game.input('a', 'ATTACK', id);
  assert.equal(game.state.players.get('a')!.actions.length, MAX_PENDING_ACTIONS);
  game.step();
  assert.equal(game.player('a').attack?.stage, 1);
  game.until(() => a.state === 'IDLE');
  assert.equal(game.state.players.get('a')!.actions.length, 0);
  game.input('a', 'ATTACK', 2 * MAX_PENDING_ACTIONS - 1);
  game.step(4);
  assert.equal(game.player('a').attack, undefined);
  game.input('a', 'ATTACK', 2 * MAX_PENDING_ACTIONS);
  game.step();
  assert.equal(game.player('a').attack?.stage, 2);

  for (const action of [{ id: 0, type: 'ATTACK', stage: 3 }, { id: 0, type: 'ATTACK', air: true }, { id: 0, type: 'ATTACK_3' }]) {
    const request = { version: PROTOCOL_VERSION, type: 'input', seq: 0, move: STILL, aim: AIM, action };
    assert.deepEqual(parseClientMessage(JSON.stringify(request)), { error: 'INVALID_MESSAGE' });
  }
});

test('Jump and Dash cancels use original reset rules, and counterattack interrupts without leaking buffered attacks', () => {
  for (const interrupt of ['JUMP', 'DASH', 'hit', 'defeat'] as const) {
    const game = arena('a', 'b');
    const a = game.raw('a');
    a.pos.x = 740;
    game.raw('b').pos.x = 500;
    game.input('a', 'ATTACK', 0);
    game.step();
    game.until(() => a.state === 'IDLE');
    game.input('a', 'ATTACK', 1);
    game.step();
    assert.equal(game.player('a').attack?.stage, 2);
    game.until(() => a.state === 'ATTACK_RECOVERY');
    if (interrupt === 'JUMP' || interrupt === 'DASH') {
      game.input('a', interrupt, 2);
      game.step();
      assert.equal(a.comboIndex, 0);
      assert.equal(game.player('a').attack, undefined);
      if (interrupt === 'JUMP') assert.ok(a.z > 0);
      else assert.equal(game.player('a').dashing, true);
    } else {
      if (interrupt === 'defeat') a.hp = 1;
      aimDummyAtReach(game, 'a');
      game.state.dummy.facingAngle = Math.PI;
      game.state.dummy.state = 'ATTACK_ACTIVE';
      game.state.dummy.stateTimer = DT;
      game.state.dummy.hasHitCurrentSwing = false;
      game.input('a', 'ATTACK', 2);
      game.step();
      assert.equal(a.comboIndex, 0);
      assert.equal(game.player('a').attack, undefined);
      assert.equal(game.player('a').reaction, interrupt === 'hit' ? 'STAGGER' : 'DEFEATED');
      assert.equal(a.vel.x, interrupt === 'hit' ? -380 : 0);
      game.step(Math.ceil(PLAYER_RESET_SECONDS / DT));
      assert.equal(game.player('a').attack, undefined);
      game.input('a', 'ATTACK', 3);
      game.step();
      assert.equal(game.player('a').attack?.stage, 1);
      assert.equal(game.player('b').hp, 100);
    }
  }
});

test('same-tick hits with different stages apply to one HP in join order and disconnect drops the active combo', () => {
  const game = arena('a', 'b');
  const a = game.raw('a');
  a.pos.x = 410;
  game.input('a', 'ATTACK', 0);
  game.step();
  game.until(() => a.state === 'IDLE');
  a.pos = { x: 760, y: 360 };
  game.state.dummy.hp = 32;
  game.input('a', 'ATTACK', 1);
  game.step();
  game.input('b', 'ATTACK', 0);
  game.step();
  assert.equal(game.player('a').attack?.stage, 2);
  assert.equal(game.player('b').attack?.stage, 1);
  game.until(() => game.state.dummy.hp === 0);
  const hits = game.hits();
  assert.deepEqual(hits.map(({ attackerId, damage }) => [attackerId, damage]), [['a', 20], ['b', 12]]);
  assert.equal(hits[0].tick, hits[1].tick);
  assert.equal(game.player('b').hp, 100);
  game.world.despawn('a');
  assert.equal(game.player('a'), undefined);
  game.world.spawn('new-a');
  assert.equal(game.player('new-a').attack, undefined);
  assert.equal(game.raw('new-a').comboIndex, 0);
});

test('offline and online share combo phase, aim and reset timing across misses and jump/dash cancels', () => {
  const online = new Player(400, 360);
  const offline = new Player(400, 360);
  const dummy = new Dummy(900, 650);
  const presses = new Map<number, OnlineAction>([[0, 'ATTACK'], [21, 'ATTACK'], [51, 'DASH'], [70, 'JUMP'], [77, 'ATTACK'], [97, 'ATTACK'], [124, 'ATTACK']]);
  const aim = { x: 850, y: 360 };
  for (let tick = 0; tick < 210; tick++) {
    const press = presses.get(tick);
    if (press) {
      offline.queueAction(press);
      online.queueAction(press);
    }
    offline.update(DT, STILL, aim, WORLD_SIZE, dummy, [], () => {});
    online.updateMovement(DT, STILL, aim, WORLD_SIZE, { onActive: () => online.hitDummy(dummy, () => {}) });
    assert.deepEqual(online.pos, offline.pos);
    assert.equal(online.z, offline.z);
    assert.equal(online.state, offline.state);
    assert.equal(online.comboIndex, offline.comboIndex);
    assert.equal(online.currentAttackData, offline.currentAttackData);
  }
});
