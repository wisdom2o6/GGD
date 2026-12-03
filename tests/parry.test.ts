import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CombatFeedback } from '../src/client/network/CombatFeedback.ts';
import { GameWorld, PLAYER_RESET_SECONDS } from '../src/server/GameWorld.ts';
import { DUMMY_ATTACK, PARRY_CONFIG } from '../src/shared/combat.ts';
import { ACTION_BUFFER_SECONDS, MAX_PENDING_ACTIONS, SIMULATION_HZ, WORLD_SIZE } from '../src/shared/config.ts';
import { Dummy } from '../src/shared/Dummy.ts';
import { Player, type OnlineAction } from '../src/shared/Player.ts';
import { Projectile } from '../src/shared/Projectile.ts';
import { MAX_COMBAT_EVENTS, PROTOCOL_VERSION, parseClientMessage, parseServerMessage } from '../src/shared/protocol.ts';

const DT = 1 / SIMULATION_HZ;
const STILL = { x: 0, y: 0 };
const AIM = { x: 0.65, y: 0.5 };
const AWAY = { x: 0, y: 0.5 };

function arena(...ids: string[]) {
  const world = new GameWorld();
  // Set exact contact geometry and timers, then advance the authoritative world.
  const state = world as unknown as { dummy: Dummy; players: Map<string, { player: Player; actions: unknown[] }> };
  for (const id of ids) {
    world.spawn(id);
    state.players.get(id)!.player.pos = { x: 760, y: 360 };
  }
  state.dummy.attackCooldownTimer = 100;
  const sequences = new Map<string, number>();
  let now = 0;
  const raw = (id: string) => state.players.get(id)!.player;
  const snapshot = () => world.snapshot(Math.floor(now));
  const player = (id: string) => snapshot().players.find((p) => p.id === id)!;
  function input(id: string, type?: OnlineAction, actionId = 0, aim = AIM, forcedSeq?: number) {
    const seq = forcedSeq ?? (sequences.get(id) ?? -1) + 1;
    sequences.set(id, Math.max(sequences.get(id) ?? -1, seq));
    world.setInput(id, {
      version: PROTOCOL_VERSION, type: 'input', seq, move: STILL, aim,
      action: type ? { type, id: actionId } : undefined,
    }, now);
  }
  function step(count = 1) {
    for (let i = 0; i < count; i++) world.step(DT, (now += DT * 1000));
  }
  function strike(angle = Math.PI) {
    state.dummy.state = 'ATTACK_ACTIVE';
    state.dummy.stateTimer = DUMMY_ATTACK.active;
    state.dummy.facingAngle = angle;
    state.dummy.hasHitCurrentSwing = false;
  }
  return { world, state, raw, player, snapshot, input, step, strike, age(ms: number) { now += ms; } };
}

test('failed parry uses original active duration, recovery, movement damping and cooldown', () => {
  const game = arena('a');
  const a = game.raw('a');
  a.vel.x = 100;
  a.comboIndex = 2;
  game.input('a', 'PARRY', 0, AWAY);
  game.input('a');
  game.step();
  assert.equal(game.player('a').parry, 'PARRY_ACTIVE');
  assert.equal(a.stateTimer, PARRY_CONFIG.activeDuration - DT);
  assert.equal(a.parryCooldownTimer, PARRY_CONFIG.cooldown);
  assert.equal(a.vel.x, 70);
  assert.equal(a.comboIndex, 0);
  assert.equal(a.facingAngle, Math.PI);
  game.step(9);
  assert.equal(game.player('a').parry, 'PARRY_ACTIVE');
  game.step();
  assert.equal(game.player('a').parry, 'PARRY_RECOVERY');
  assert.equal(a.stateTimer, PARRY_CONFIG.recoveryDuration);
  assert.ok(a.parryCooldownTimer > 0);
  game.step(16);
  assert.equal(game.player('a').parry, 'PARRY_RECOVERY');
  game.step();
  assert.equal(game.player('a').parry, undefined);
  game.step();
  assert.equal(a.parryCooldownTimer, 0);
  assert.deepEqual(game.world.drainCombatEvents(), []);
});

test('contact on the activation tick parries in any facing direction and consumes one swing', () => {
  const game = arena('a', 'b');
  game.input('a', 'PARRY', 0, AWAY);
  game.input('b', 'PARRY', 0);
  game.strike();
  game.step();
  const a = game.raw('a');
  assert.equal(game.player('a').parry, undefined);
  assert.equal(game.player('b').parry, 'PARRY_ACTIVE');
  assert.equal(a.facingAngle, Math.PI);
  assert.equal(a.state, 'IDLE');
  assert.equal(a.vel.x, 120);
  assert.equal(a.parryCooldownTimer, 0);
  assert.equal(game.raw('b').parryCooldownTimer, PARRY_CONFIG.cooldown);
  assert.equal(game.player('a').hp, 100);
  assert.equal(game.player('b').hp, 100);
  assert.equal(game.snapshot().dummy?.state, 'STAGGER');
  assert.equal(game.snapshot().dummy?.attack, undefined);
  assert.equal(game.state.dummy.stateTimer, PARRY_CONFIG.staggerInflicted);
  assert.equal(game.state.dummy.attackCooldownTimer, 1.5);
  assert.equal(game.state.dummy.hasHitCurrentSwing, true);
  const event = {
    type: 'PARRY_SUCCESS', id: 0, tick: 1, attackerId: game.snapshot().dummy!.id,
    targetId: 'a', x: 832, y: 360,
  };
  assert.deepEqual(game.world.drainCombatEvents(), [event]);
  const hp = game.state.dummy.hp;
  game.input('a', 'ATTACK', 1);
  game.step(6);
  assert.equal(game.state.dummy.hp, hp - 23);
  assert.deepEqual(game.world.drainCombatEvents().map(({ type, damage }) => [type, damage]), [['MELEE_HIT', 23]]);

  const nearest = arena('a', 'b');
  nearest.raw('b').pos.x = 778;
  nearest.state.dummy.attackCooldownTimer = 0;
  nearest.step();
  assert.equal(nearest.snapshot().dummy?.attack?.targetId, 'b');
  for (let i = 0; nearest.state.dummy.state !== 'ATTACK_ACTIVE' && i < 30; i++) nearest.step();
  assert.equal(nearest.state.dummy.state, 'ATTACK_ACTIVE');
  nearest.input('a', 'PARRY');
  nearest.input('b', 'PARRY');
  nearest.step();
  assert.deepEqual(nearest.world.drainCombatEvents().map((event) => event.targetId), ['b']);
  assert.equal(nearest.player('a').parry, 'PARRY_ACTIVE');
  assert.equal(nearest.player('b').parry, undefined);
});

test('last active tick can parry; expiration, early input and late input take normal damage', () => {
  for (const [timing, leadTicks, expected] of [
    ['last active', 9, 'PARRY_SUCCESS'],
    ['expiration', 10, 'MELEE_HIT'],
    ['early', 16, 'MELEE_HIT'],
    ['late', null, 'MELEE_HIT'],
  ] as const) {
    const game = arena('a');
    if (leadTicks !== null) {
      game.input('a', 'PARRY');
      game.step(leadTicks);
    }
    game.strike();
    game.step();
    assert.deepEqual(game.world.drainCombatEvents().map((e) => e.type), [expected], timing);
    assert.equal(game.player('a').hp, expected === 'PARRY_SUCCESS' ? 100 : 80);
    if (expected === 'MELEE_HIT') {
      assert.equal(game.player('a').reaction, 'STAGGER');
      assert.equal(game.raw('a').vel.x, -380);
    }
    if (timing === 'late') {
      game.input('a', 'PARRY');
      game.step(20);
      assert.equal(game.player('a').parry, undefined);
      assert.deepEqual(game.world.drainCombatEvents(), []);
    }
  }
});

test('valid parry activation never rewards missing attacks or displaced hitboxes', () => {
  for (const miss of ['distance', 'direction', 'height']) {
    const game = arena('a');
    if (miss === 'distance') game.raw('a').pos.x = 650;
    if (miss === 'height') game.state.dummy.z = 45;
    game.input('a', 'PARRY');
    game.strike(miss === 'direction' ? 0 : Math.PI);
    game.step();
    assert.equal(game.player('a').parry, 'PARRY_ACTIVE');
    assert.equal(game.player('a').hp, 100);
    assert.equal(game.state.dummy.hasHitCurrentSwing, false);
    assert.deepEqual(game.world.drainCombatEvents(), []);
  }
});

test('recovery cancel is allowed; startup, active attack, jump, dash and stagger block parry', () => {
  for (const state of ['ATTACK_STARTUP', 'ATTACK_ACTIVE', 'ATTACK_RECOVERY', 'JUMP', 'DASH', 'STAGGER'] as const) {
    const game = arena('a');
    const a = game.raw('a');
    if (state === 'JUMP') game.input('a', 'JUMP');
    else if (state === 'DASH') game.input('a', 'DASH');
    else {
      a.state = state;
      a.stateTimer = 0.3;
      a.comboIndex = 2;
    }
    game.input('a', 'PARRY', 1);
    game.step(state === 'JUMP' || state === 'DASH' ? 2 : 1);
    assert.equal(game.player('a').parry, state === 'ATTACK_RECOVERY' ? 'PARRY_ACTIVE' : undefined);
    if (state === 'ATTACK_RECOVERY') {
      assert.equal(a.comboIndex, 0);
      assert.equal(game.player('a').attack, undefined);
    }
  }
});

test('closely spaced actions use FIFO transport and the original single gameplay slot', () => {
  for (const first of ['ATTACK', 'PARRY'] as const) {
    const game = arena('a');
    game.input('a', first);
    game.input('a', first === 'PARRY' ? 'ATTACK' : 'PARRY', 1);
    game.input('a');
    game.step();
    assert.equal(game.player('a').parry, first === 'PARRY' ? 'PARRY_ACTIVE' : undefined);
    assert.equal(game.player('a').attack?.stage, first === 'ATTACK' ? 1 : undefined);
    game.step(30);
    assert.equal(game.player('a').parry, undefined);
    assert.equal(game.player('a').attack, undefined);
    assert.equal(game.raw('a').bufferedAction, null);
  }

  const success = arena('a');
  success.input('a', 'PARRY');
  success.input('a', 'ATTACK', 1);
  success.strike();
  success.step(2);
  assert.equal(success.player('a').attack?.stage, 1);

  const blocked = arena('a');
  blocked.input('a', 'PARRY');
  blocked.input('a', 'JUMP', 1);
  blocked.input('a', 'DASH', 2);
  blocked.step(29);
  assert.equal(blocked.player('a').z, 0);
  assert.equal(blocked.player('a').dashing, false);
  assert.equal(blocked.raw('a').bufferedAction, null);
});

test('stale sequence, expired pending parry and a full queue cannot extend defensive eligibility', () => {
  const game = arena('a');
  game.input('a', 'PARRY');
  game.age(ACTION_BUFFER_SECONDS * 1000 + 1);
  game.step();
  assert.equal(game.player('a').parry, undefined);
  game.input('a', 'PARRY', 1, AIM, 0);
  game.step();
  assert.equal(game.player('a').parry, undefined);
  for (let i = 1; i <= MAX_PENDING_ACTIONS * 2; i++) game.input('a', 'PARRY', i);
  assert.equal(game.state.players.get('a')!.actions.length, MAX_PENDING_ACTIONS);
  game.step(11);
  assert.equal(game.player('a').parry, 'PARRY_RECOVERY');
  game.step(21);
  assert.equal(game.player('a').parry, undefined);
  game.input('a', 'PARRY', MAX_PENDING_ACTIONS * 2);
  game.step();
  assert.equal(game.player('a').parry, undefined);
  game.input('a', 'PARRY', MAX_PENDING_ACTIONS * 2 + 1);
  game.step();
  assert.equal(game.player('a').parry, 'PARRY_ACTIVE');
});

test('defeat discards parry while respawn and new sessions start without old defense or cooldown', () => {
  const game = arena('a');
  game.raw('a').hp = 20;
  game.input('a', 'PARRY');
  game.step(11);
  game.strike();
  game.step();
  assert.equal(game.player('a').reaction, 'DEFEATED');
  assert.equal(game.player('a').parry, undefined);
  game.input('a', 'PARRY', 1);
  game.step(Math.round(PLAYER_RESET_SECONDS / DT));
  assert.equal(game.player('a').hp, 100);
  assert.equal(game.player('a').parry, undefined);
  assert.equal(game.raw('a').parryCooldownTimer, 0);
  game.input('a', 'PARRY', 1);
  game.step();
  assert.equal(game.player('a').parry, undefined);
  game.input('a', 'PARRY', 2);
  game.step();
  assert.equal(game.player('a').parry, 'PARRY_ACTIVE');
  game.world.despawn('a');
  game.world.spawn('new-a');
  assert.equal(game.raw('new-a').parryCooldownTimer, 0);
  assert.equal(game.player('new-a').parry, undefined);
});

test('protocol rejects client-reported outcomes and validates parry state and feedback separately from hits', () => {
  for (const action of [
    { type: 'PARRY', id: -1 }, { type: 'PARRY', id: 0, success: true },
    { type: 'PARRY', id: 0, damage: 0 }, { type: 'PARRY', id: 0, cooldown: 0 },
  ]) {
    const request = { version: PROTOCOL_VERSION, type: 'input', seq: 0, move: STILL, aim: AIM, action };
    assert.deepEqual(parseClientMessage(JSON.stringify(request)), { error: 'INVALID_MESSAGE' });
  }
  const game = arena('a');
  game.input('a', 'PARRY');
  game.strike();
  game.step();
  const [parry] = game.world.drainCombatEvents();
  assert.equal(parry.type, 'PARRY_SUCCESS');
  const snapshot = { ...game.snapshot(), parryEvents: [parry] };
  assert.deepEqual(parseServerMessage(JSON.stringify(snapshot))?.type, 'snapshot');
  for (const bad of [
    { ...snapshot, parryEvents: [{ ...parry, damage: 0 }] },
    { ...snapshot, parryEvents: [{ ...parry, attackerId: 'a' }] },
    { ...snapshot, parryEvents: [{ ...parry, tick: snapshot.tick + 1 }] },
    { ...snapshot, parryEvents: Array.from({ length: MAX_COMBAT_EVENTS + 1 }, () => parry) },
    { ...snapshot, players: [{ ...snapshot.players[0], parry: 'PARRY_SUCCESS' }] },
    { ...snapshot, players: [{ ...snapshot.players[0], parry: 'PARRY_ACTIVE', reaction: 'STAGGER' }] },
  ]) assert.equal(parseServerMessage(JSON.stringify(bad)), undefined);

  const feedback = new CombatFeedback();
  feedback.receive([parry, parry], 2);
  assert.deepEqual(feedback.takeThrough(1), []);
  assert.deepEqual(feedback.takeThrough(2), [parry]);
  feedback.receive([parry], 3);
  assert.deepEqual(feedback.takeThrough(3), []);
  feedback.reset();
  assert.deepEqual(feedback.takeThrough(4), []);
});

test('offline still uses parry hit-stop and a projectile separately damages a staggered dummy', () => {
  const player = new Player(760, 360);
  const dummy = new Dummy(832, 360);
  dummy.state = 'ATTACK_ACTIVE';
  dummy.stateTimer = DUMMY_ATTACK.active;
  dummy.facingAngle = Math.PI;
  const stop: number[] = [];
  const onHitStop = (seconds: number) => stop.push(seconds);
  player.queueAction('PARRY');
  player.update(DT, STILL, { x: 0, y: 360 }, WORLD_SIZE, dummy, [], onHitStop);
  dummy.update(DT, WORLD_SIZE, player, onHitStop);
  assert.equal(player.hp, 100);
  assert.equal(dummy.state, 'STAGGER');
  assert.equal(player.parryCooldownTimer, 0);
  assert.deepEqual(stop, [0.065]);
  const projectile = new Projectile(820, 360, 0, 0, 820, 14, 90);
  projectile.update(DT, WORLD_SIZE, dummy, onHitStop);
  assert.equal(projectile.alive, false);
  assert.equal(dummy.hp, 79);
  assert.deepEqual(stop, [0.065, 0.025]);
});
