import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GameWorld } from '../src/server/GameWorld.ts';
import { GRAVITY, JUMP_CONFIG } from '../src/shared/combat.ts';
import { INPUT_TIMEOUT_MS, PLAYER_RADIUS, SIMULATION_HZ, WORLD_SIZE } from '../src/shared/config.ts';
import { Dummy } from '../src/shared/Dummy.ts';
import type { Vec2 } from '../src/shared/math.ts';
import { Player } from '../src/shared/Player.ts';
import { PROTOCOL_VERSION, type InputMessage, type ActionRequest } from '../src/shared/protocol.ts';

const DT = 1 / SIMULATION_HZ;
const still = { x: 0, y: 0 };
const left = { x: -1, y: 0 };
const right = { x: 1, y: 0 };

function worldFixture() {
  const world = new GameWorld();
  const id = 'player';
  world.spawn(id);
  let now = 0;
  let seq = 0;
  return {
    player() { return world.snapshot(now).players[0]; },
    input(move: Vec2 = still, action?: ActionRequest, inputSeq = seq++) {
      const input: InputMessage = { version: PROTOCOL_VERSION, type: 'input', seq: inputSeq, aim: still, move, action };
      world.setInput(id, input, now);
    },
    ticks(count = 1) {
      for (let i = 0; i < count; i++) {
        now += DT * 1000;
        world.step(DT, now);
      }
    },
    elapse(ms: number) { now += ms; },
  };
}

test('jump follows the original height curve and only starts again from the ground', () => {
  const game = worldFixture();
  game.input(still, { id: 0, type: 'JUMP' });
  game.input();
  game.ticks();
  assert.equal(game.player().lastProcessedSeq, 1);
  assert.equal(game.player().z, 1);
  game.input(still, { id: 1, type: 'JUMP' });
  let z = 1;
  let vz: number = JUMP_CONFIG.velocity;
  do {
    z = Math.max(0, z + vz * DT);
    vz -= GRAVITY * 0.95 * DT;
    game.ticks();
    assert.equal(game.player().z, z);
  } while (z > 0);
  game.ticks();
  assert.equal(game.player().z, 0);
  game.input(still, { id: 2, type: 'JUMP' });
  game.ticks();
  assert.equal(game.player().z, 1);
});

test('dash locks the requested direction, completes and enforces the cooldown', () => {
  const game = worldFixture();
  const start = game.player().x;
  game.input(right, { id: 0, type: 'DASH' });
  game.ticks();
  assert.equal(game.player().x, start + 900 * DT);
  assert.equal(game.player().dashing, true);
  game.input(left, { id: 1, type: 'DASH' });
  game.ticks(8);
  assert.equal(game.player().dashing, true);
  assert.equal(game.player().x, start + 9 * 900 * DT);
  game.ticks();
  assert.equal(game.player().dashing, false);
  assert.equal(game.player().x, start + 9 * 900 * DT + 900 * 0.4 * DT);

  game.input(left, { id: 2, type: 'DASH' });
  game.ticks(10);
  assert.equal(game.player().dashing, false);
  game.ticks(11);
  game.input(left, { id: 3, type: 'DASH' });
  game.ticks(2);
  assert.equal(game.player().dashing, false);
  game.ticks(2);
  assert.equal(game.player().dashing, true);
});

test('dash clamps to the arena edge and completes after continuous input expires', () => {
  const game = worldFixture();
  for (let i = 0; i < SIMULATION_HZ; i++) {
    game.input(left);
    game.ticks();
  }
  assert.equal(game.player().x, PLAYER_RADIUS);
  game.input(left, { id: 0, type: 'DASH' });
  game.ticks();
  assert.equal(game.player().dashing, true);
  game.elapse(INPUT_TIMEOUT_MS + 1);
  game.ticks(10);
  assert.equal(game.player().dashing, false);
  assert.equal(game.player().x, PLAYER_RADIUS);
  assert.equal(game.player().state, 'IDLE');
});

test('two requests before the same tick are both consumed and a stationary dash uses facing', () => {
  const game = worldFixture();
  game.input();
  game.ticks();
  const { x, y, facingAngle } = game.player();
  game.input(still, { id: 0, type: 'JUMP' });
  game.input(still, { id: 1, type: 'DASH' });
  game.ticks();
  assert.equal(game.player().z, 1);
  assert.equal(game.player().dashing, false);
  game.ticks();
  assert.equal(game.player().dashing, true);
  assert.equal(game.player().x, x + Math.cos(facingAngle) * 900 * DT);
  assert.equal(game.player().y, y + Math.sin(facingAngle) * 900 * DT);
});

test('duplicate action IDs, stale sequences and expired queued actions cannot trigger abilities', () => {
  const game = worldFixture();
  game.input(still, { id: 0, type: 'JUMP' });
  game.ticks(SIMULATION_HZ);
  assert.equal(game.player().z, 0);
  game.input(still, { id: 0, type: 'JUMP' });
  game.input(right, { id: 999, type: 'DASH' }, 0);
  game.ticks();
  assert.equal(game.player().z, 0);
  assert.equal(game.player().dashing, false);
  game.input(right, { id: 1, type: 'DASH' });
  game.elapse(INPUT_TIMEOUT_MS + 1);
  game.input();
  game.ticks();
  assert.equal(game.player().dashing, false);
  game.input(still, { id: 1, type: 'JUMP' });
  game.ticks();
  assert.equal(game.player().z, 0);
  game.input(still, { id: 2, type: 'JUMP' });
  game.ticks();
  assert.equal(game.player().z, 1);
  game.input(still, { id: 3, type: 'DASH' });
  game.ticks();
  const dashHeight = game.player().z ?? 0;
  assert.ok(dashHeight > 1);
  assert.equal(game.player().dashing, true);
  game.ticks(5);
  assert.equal(game.player().z, dashHeight);
});

test('a jump buffered during dash expires across a server stall', () => {
  const game = worldFixture();
  game.input(right, { id: 0, type: 'DASH' });
  game.ticks();
  game.input(right, { id: 1, type: 'JUMP' });
  game.ticks();
  assert.equal(game.player().z, 0);
  game.elapse(INPUT_TIMEOUT_MS + 1);
  game.input();
  game.ticks(12);
  assert.equal(game.player().dashing, false);
  assert.equal(game.player().z, 0);
});

test('offline and online movement share the original step order, including air dash', () => {
  const offline = new Player(500, 360);
  const online = new Player(500, 360);
  const dummy = new Dummy(900, 600);
  const aim = { x: 700, y: 350 };
  for (let tick = 0; tick < 100; tick++) {
    if (tick === 2 || tick === 14 || tick === 50) {
      const action = tick === 2 ? 'JUMP' : 'DASH';
      offline.queueAction(action);
      online.queueAction(action);
    }
    const move = tick < 14 ? right : still;
    offline.update(DT, move, aim, WORLD_SIZE, dummy, [], () => {});
    online.updateMovement(DT, move, aim, WORLD_SIZE);
    assert.deepEqual(online.pos, offline.pos);
    assert.deepEqual(online.vel, offline.vel);
    assert.equal(online.facingAngle, offline.facingAngle);
    assert.equal(online.z, offline.z);
    assert.equal(online.vz, offline.vz);
    assert.equal(online.dashCooldownTimer, offline.dashCooldownTimer);
    assert.equal(online.state, offline.state);
  }
  assert.equal(online.afterimages.length, 0);
  assert.equal(online.groundRipples.length, 0);
});
