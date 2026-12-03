import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CombatFeedback } from '../src/client/network/CombatFeedback.ts';
import { DUMMY_RESET_SECONDS, GameWorld } from '../src/server/GameWorld.ts';
import { AIR_COMBO, BASIC_COMBO } from '../src/shared/combat.ts';
import { INPUT_TIMEOUT_MS, SIMULATION_HZ, WORLD_SIZE } from '../src/shared/config.ts';
import { Dummy } from '../src/shared/Dummy.ts';
import type { Vec2 } from '../src/shared/math.ts';
import { Player } from '../src/shared/Player.ts';
import { MAX_COMBAT_EVENTS, PROTOCOL_VERSION, type ActionRequest, type CombatHit } from '../src/shared/protocol.ts';

const DT = 1 / SIMULATION_HZ;
const STILL = { x: 0, y: 0 };

function arena(...ids: string[]) {
  const world = new GameWorld();
  for (const id of ids) assert.ok(world.spawn(id));
  const sequences = new Map<string, number>();
  let now = 0;
  const snapshot = () => world.snapshot(now);
  const player = (id: string) => snapshot().players.find((p) => p.id === id)!;
  const dummy = () => snapshot().dummy!;
  function input(id: string, aim: Vec2, move: Vec2 = STILL, action?: ActionRequest) {
    const seq = sequences.get(id) ?? 0;
    sequences.set(id, seq + 1);
    world.setInput(id, {
      version: PROTOCOL_VERSION, type: 'input', seq, move, action,
      aim: { x: aim.x / WORLD_SIZE.width, y: aim.y / WORLD_SIZE.height },
    }, now);
  }
  function step(ticks = 1) {
    for (let i = 0; i < ticks; i++) {
      now += DT * 1000;
      world.step(DT, now);
    }
  }
  function park(id: string, target: Vec2) {
    for (let i = 0; i < 300; i++) {
      const { x, y } = player(id);
      const dx = target.x - x;
      const dy = target.y - y;
      const distance = Math.hypot(dx, dy);
      if (distance <= 25) {
        input(id, dummy());
        step(12);
        return;
      }
      input(id, dummy(), { x: dx / distance, y: dy / distance });
      step();
    }
    assert.fail(`${id} did not reach attack range`);
  }
  return {
    world, player, dummy, input, step, park,
    agePending() { now += INPUT_TIMEOUT_MS + 1; },
    attack(id: string, actionId: number, aim: Vec2 = dummy()) { input(id, aim, STILL, { id: actionId, type: 'ATTACK' }); },
    hits() { return world.drainCombatEvents(); },
  };
}

test('world initializes a shared Dummy at full health and idles without a nearby target', () => {
  const game = arena('a', 'b');
  const initial = game.dummy();
  assert.ok(initial.id);
  assert.deepEqual(initial, {
    id: initial.id, x: 832, y: 360, z: 0, hp: 100, maxHp: 100, state: 'IDLE', facingAngle: Math.PI, attack: undefined,
  });
  game.step(180);
  assert.deepEqual(game.dummy(), initial);
  assert.equal(game.player('a').hp, 100);
  assert.equal(game.player('b').hp, 100);
});

test('melee phases gate damage, lock click aim and suppress duplicates and repeated active hits', () => {
  const game = arena('a');
  game.park('a', { x: 755, y: 360 });
  const fullHp = game.dummy().hp;
  game.attack('a', 0);
  game.input('a', { x: 0, y: 0 });
  game.step(4);
  assert.equal(game.player('a').attack?.phase, 'ATTACK_STARTUP');
  assert.equal(game.dummy().hp, fullHp);
  game.step();
  assert.equal(game.player('a').attack?.phase, 'ATTACK_ACTIVE');
  assert.equal(game.dummy().hp, fullHp);
  game.attack('a', 1);
  game.step();
  const [event] = game.hits();
  assert.deepEqual(event, {
    type: 'MELEE_HIT', id: 0, tick: game.world.currentTick, targetId: game.dummy().id,
    attackerId: 'a', damage: BASIC_COMBO[0].damage, x: 832, y: 360,
  });
  game.step(4);
  assert.equal(game.player('a').attack?.phase, 'ATTACK_RECOVERY');
  assert.equal(game.dummy().hp, fullHp - BASIC_COMBO[0].damage);
  game.step(15);
  assert.equal(game.player('a').attack, undefined);
  game.attack('a', 1);
  game.step(30);
  assert.equal(game.player('a').attack, undefined);
  assert.deepEqual(game.hits(), []);
  game.attack('a', 2);
  game.agePending();
  game.step();
  assert.equal(game.player('a').attack, undefined);
  assert.equal(game.dummy().hp, 85);
});

test('melee misses for distance, angle and elevation and cannot damage another player', () => {
  const game = arena('a', 'b');
  game.attack('a', 0, game.player('b'));
  game.step(28);
  assert.equal(game.player('b').hp, 100);
  assert.equal(game.dummy().hp, 100);
  game.park('a', { x: 755, y: 360 });
  game.attack('a', 1, { x: 600, y: 360 });
  game.step(28);
  assert.equal(game.dummy().hp, 100);
  game.input('a', game.dummy(), STILL, { type: 'JUMP', id: 2 });
  game.step(19);
  assert.ok((game.player('a').z ?? 0) > 65);
  game.attack('a', 3);
  game.step(30);
  assert.equal(game.dummy().hp, 100);
  assert.deepEqual(game.hits(), []);
});

test('air melee uses the first air attack, and dash can cancel recovery', () => {
  const game = arena('a');
  game.park('a', { x: 755, y: 360 });
  game.input('a', game.dummy(), STILL, { type: 'JUMP', id: 0 });
  game.step();
  game.attack('a', 1);
  game.step(6);
  assert.deepEqual(game.player('a').attack, { phase: 'ATTACK_ACTIVE', air: true, stage: 1 });
  assert.equal(game.hits()[0].damage, AIR_COMBO[0].damage);
  assert.ok(game.dummy().z > 0);
  game.step(4);
  assert.equal(game.player('a').attack?.phase, 'ATTACK_RECOVERY');
  game.input('a', game.dummy(), { x: -1, y: 0 }, { type: 'DASH', id: 2 });
  game.step();
  assert.equal(game.player('a').dashing, true);
  assert.equal(game.player('a').attack, undefined);
});

test('simultaneous attacks share HP and deterministic hit order while another player moves', () => {
  const game = arena('a', 'b', 'c');
  game.park('a', { x: 760, y: 360 });
  game.park('b', { x: 905, y: 360 });
  const before = game.player('c').x;
  game.input('c', game.dummy(), { x: 1, y: 0 });
  game.attack('b', 0);
  game.attack('a', 0);
  game.step(6);
  const hits = game.hits();
  assert.equal(game.dummy().hp, 70);
  assert.deepEqual(hits.map((hit) => hit.attackerId), ['a', 'b']);
  assert.equal(hits[0].tick, hits[1].tick);
  assert.notEqual(hits[0].id, hits[1].id);
  assert.ok(game.player('c').x > before);
  game.step(22);
  game.attack('a', 1);
  game.step();
  game.world.despawn('a');
  game.step(30);
  assert.equal(game.dummy().hp, 70);
  assert.deepEqual(game.hits(), []);
});

test('defeat clamps overkill and suppresses additional hits until the same entity resets', () => {
  const game = arena(...Array.from({ length: 8 }, (_, i) => String(i)));
  const initial = game.dummy();
  for (let i = 0; i < 8; i++) game.park(String(i), { x: 760, y: 360 });
  game.hits(); // Discard counterattacks from the approach before checking the simultaneous strike.
  for (let i = 0; i < 8; i++) game.attack(String(i), 0);
  game.step(6);
  assert.equal(game.dummy().state, 'DEFEATED');
  assert.equal(game.dummy().hp, 0);
  const hits = game.hits();
  assert.deepEqual(hits.map((hit) => hit.damage), [15, 15, 15, 15, 15, 15, 10]);
  assert.deepEqual(hits.map((hit) => hit.attackerId), ['0', '1', '2', '3', '4', '5', '6']);
  assert.equal(new Set(hits.map((hit) => hit.tick)).size, 1);
  game.step(20);
  for (let i = 0; i < 8; i++) game.attack(String(i), 1);
  game.step(Math.round(DUMMY_RESET_SECONDS * SIMULATION_HZ) - 21);
  assert.equal(game.dummy().hp, 0);
  assert.deepEqual(game.hits(), []);
  game.step();
  assert.deepEqual(game.dummy(), initial);
});

test('client feedback is deduplicated, delayed to its snapshot, bounded and cleared on reconnect', () => {
  const feedback = new CombatFeedback();
  const hit: CombatHit = { id: 1, tick: 5, type: 'MELEE_HIT', attackerId: 'a', targetId: 'd', damage: 15, x: 832, y: 360 };
  feedback.receive([hit, hit], 6);
  assert.deepEqual(feedback.takeThrough(5), []);
  assert.deepEqual(feedback.takeThrough(6), [hit]);
  feedback.receive([hit], 9);
  assert.deepEqual(feedback.takeThrough(9), []);
  feedback.receive(Array.from({ length: MAX_COMBAT_EVENTS + 4 }, (_, i) => ({ ...hit, id: i + 2 })), 12);
  assert.equal(feedback.takeThrough(12).length, MAX_COMBAT_EVENTS);
  feedback.receive([{ ...hit, id: MAX_COMBAT_EVENTS + 20 }], 13);
  feedback.reset();
  assert.deepEqual(feedback.takeThrough(13), []);
  feedback.receive([hit], 6);
  assert.deepEqual(feedback.takeThrough(6), [hit]);
});

test('offline melee still advances combo, triggers hit-stop and resets depleted health immediately', () => {
  const player = new Player(755, 360);
  const dummy = new Dummy(832, 360);
  dummy.hp = 10;
  const hitStops: number[] = [];
  player.queueAction('ATTACK');
  for (let i = 0; i < 25; i++) player.update(DT, STILL, dummy.pos, WORLD_SIZE, dummy, [], (value) => hitStops.push(value));
  assert.deepEqual(hitStops, [0.035]);
  assert.equal(dummy.hp, 100);
  assert.equal(dummy.lastDamageTaken, 15);
  assert.equal(player.comboIndex, 1);
  player.queueAction('ATTACK');
  player.update(DT, STILL, dummy.pos, WORLD_SIZE, dummy, [], () => {});
  assert.equal(player.currentAttackData, BASIC_COMBO[1]);
});
