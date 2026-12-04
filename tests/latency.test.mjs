import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GameWorld } from '../src/server/GameWorld.ts';
import { LatencyTrace } from '../src/server/metrics/LatencyTrace.ts';
import { NetworkClient } from '../src/client/network/NetworkClient.ts';
import { parryTrial } from '../scripts/benchmark/parry-latency.mjs';

const input = (seq, type, id = seq) => ({
  version: 1, type: 'input', seq, move: { x: 0, y: 0 }, aim: { x: 1, y: 0.35 },
  action: type && { id, type },
});

test('diagnostic ring keeps the latest samples ordered in the supplied monotonic clock', () => {
  let time = 410;
  const trace = new LatencyTrace(2, () => time++);
  for (let tick = 0; tick < 4; tick++) trace.record('snapshot', tick);
  assert.deepEqual(trace.read(), [{ stage: 'snapshot', tick: 2, at: 412 }, { stage: 'snapshot', tick: 3, at: 413 }]);
});

test('server trace separates accepted, buffered, executed, rejected, expired and missed actions', () => {
  let now = 0;
  const trace = new LatencyTrace(256, () => now);
  const world = new GameWorld('PVP', undefined, trace);
  world.spawn('first');
  world.setInput('first', input(1, 'ATTACK'), now);
  world.setInput('first', input(1, 'JUMP', 2), now);
  for (let tick = 1; tick <= 55; tick++) {
    now += 1000 / 60;
    world.step(1 / 60, now);
  }
  world.setInput('first', input(3, 'ATTACK'), now);
  now += 200;
  world.step(1 / 60, now);
  const rows = trace.read();
  const stages = (id) => rows.filter((row) => row.origin?.id === id).map(({ stage }) => stage);
  assert.deepEqual(stages(1), ['accepted', 'buffered', 'executed', 'active', 'miss']);
  assert.deepEqual(stages(2), ['rejected']);
  assert.deepEqual(stages(3), ['accepted', 'expired']);
  assert.ok(rows.some((row) => row.stage === 'applied' && row.seq === 1));
});

test('one action correlates three volley IDs and any contacts after the cast state changes', () => {
  let now = 0;
  const trace = new LatencyTrace(256, () => now);
  const world = new GameWorld('PVE', undefined, trace);
  world.spawn('owner');
  world.dummy.pos = { x: 630, y: 252 };
  world.setInput('owner', input(1, 'SKILL_2', 11), now);
  for (let tick = 1; tick <= 55; tick++) {
    now += 1000 / 60;
    world.step(1 / 60, now);
  }
  const rows = trace.read();
  const spawned = rows.filter((row) => row.stage === 'spawned');
  assert.equal(spawned.length, 3);
  assert.equal(new Set(spawned.map((row) => row.projectileId)).size, 3);
  assert.ok(spawned.every((row) => row.origin.id === 11));
  const hits = rows.filter((row) => row.stage === 'projectileContact');
  assert.ok(hits.length >= 1);
  for (const hit of hits) {
    assert.equal(hit.origin.id, 11);
    assert.ok(spawned.some((row) => row.projectileId === hit.projectileId && row.tick <= hit.tick));
    assert.ok(rows.some((row) => row.stage === 'event' && row.eventId === hit.eventId));
  }
  world.despawn('owner');
  world.spawn('new-owner');
  world.setInput('new-owner', input(0, 'JUMP', 11), now);
  now += 1000 / 60;
  world.step(1 / 60, now);
  assert.ok(trace.read().some((row) => row.stage === 'executed' && row.playerId === 'new-owner' && row.origin.type === 'JUMP'));
});

test('urgent sends share the budget, preserve FIFO actions and retry a congested send at the regular pulse', (t) => {
  const sent = [];
  let socket, clock = 0;
  class Socket extends EventTarget {
    static OPEN = 1;
    readyState = 1;
    bufferedAmount = 0;
    constructor() { super(); socket = this; }
    send(text) { sent.push(JSON.parse(text)); }
    close() {}
  }
  t.mock.property(globalThis, 'WebSocket', Socket);
  t.mock.method(performance, 'now', () => clock);
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { setTimeout() {}, clearTimeout() {} } });
  const client = new NetworkClient('ws://localhost', () => {});
  t.after(() => { client.stop(); delete globalThis.window; });
  socket.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({
    version: 1, type: 'welcome', playerId: 'local', world: { width: 1280, height: 720 }, tickRate: 60, snapshotRate: 20,
    movementAbilities: true, meleeCombat: true,
  }) }));
  const move = { x: 0, y: 0 };
  const aim = { x: 0.5, y: 0.5 };
  client.queueAction('JUMP');
  client.flushInput(move, aim);
  clock = 10;
  client.queueAction('ATTACK', { x: 1, y: 0 });
  client.flushInput(move, aim);
  assert.equal(sent.length, 1);
  socket.bufferedAmount = 4096;
  assert.equal(client.sendInput(move, aim), false);
  socket.bufferedAmount = 0;
  assert.equal(client.sendInput(move, aim), true);
  assert.deepEqual(sent.map(({ seq, action }) => [seq, action.id, action.type]), [[0, 0, 'JUMP'], [1, 1, 'ATTACK']]);
  assert.deepEqual(sent[1].aim, { x: 1, y: 0 });
  clock = 68;
  client.flushInput({ x: -1, y: 0 }, aim);
  assert.equal(sent.at(-1).move.x, -1);
});

test('scripted parry fixture distinguishes early expiry, activation boundary and late contact', () => {
  const opts = { mode: 'PVP', priority: true, interpolation: 100, dispatch: 'urgent' };
  const early = parryTrial({ ...opts, offset: -250 });
  const boundary = [-50, -40, -30, -20].map((offset) => parryTrial({ ...opts, offset }))
    .find((trial) => trial.activationTick === trial.contactTick);
  const late = parryTrial({ ...opts, offset: 100 });
  assert.equal(early.success, false);
  assert.equal(boundary?.success, true);
  assert.equal(boundary.hp, 100);
  assert.equal(late.success, false);
  assert.ok(late.hp < 100);
});
