import { packSnapshot } from '../src/shared/snapshotCodec.ts';
﻿import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NetworkClient } from '../src/client/network/NetworkClient.ts';
import { AUTH_LEGACY_PROTOCOL } from '../src/shared/authProtocol.ts';
import { AuthTemporarilyUnavailable } from '../src/client/network/AuthClient.ts';

const characterId = 'a0000000-0000-4000-8000-000000000000';
const move = { x: 1, y: 0 };
const aim = { x: .4, y: .5 };
const turn = () => new Promise(resolve => setImmediate(resolve));

function fixture(t, token = Promise.resolve('fixture')) {
  const timers = new Map();
  const sockets = [];
  const stages = [];
  let next = 0;
  class Socket extends EventTarget {
    static OPEN = 1;
    readyState = 0;
    bufferedAmount = 0;
    protocol = AUTH_LEGACY_PROTOCOL;
    sent = [];
    constructor() { super(); sockets.push(this); }
    open() { this.readyState = 1; this.dispatchEvent(new Event('open')); }
    send(value) { this.sent.push(JSON.parse(value)); }
    finish(code = 1006) {
      this.readyState = 3;
      this.dispatchEvent(Object.assign(new Event('close'), { code }));
    }
    close(code) { this.finish(code); }
    message(type, fields = {}) {
      this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ version: 1, type, ...fields }) }));
    }
  }
  t.mock.property(globalThis, 'WebSocket', Socket);
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    setTimeout(fn, ms) { timers.set(++next, { fn, ms }); return next; },
    clearTimeout(id) { timers.delete(id); },
  }});
  const clearAccess = t.mock.fn();
  const auth = { getToken: () => token, refresh: () => token, clearAccess };
  const characters = { selectedId: characterId, select: t.mock.fn(), onSelectionChange: () => () => {} };
  const client = new NetworkClient('ws://localhost/play', () => {}, auth, characters, event => stages.push(event));
  t.after(() => { client.stop(); delete globalThis.window; });
  return {
    client, stages, sockets, timers, clearAccess,
    fire() {
      assert.equal(timers.size, 1);
      const [[id, timer]] = timers;
      timers.delete(id);
      timer.fn();
    },
  };
}

function accept(socket, kind = 'fresh') {
  socket.open();
  socket.message('auth_result', { expiresInMs: 30_000 });
  socket.message('welcome', { playerId: 'local', world: { width: 1280, height: 720 },
    tickRate: 60, snapshotRate: 20, admission: kind, movementAbilities: true, meleeCombat: true });
  socket.message('snapshot', { tick: 5, serverTime: 1000, players: [
    { id: 'local', x: 20, y: 20, facingAngle: 0, state: 'IDLE', hp: 70, maxHp: 100, lastProcessedSeq: -1 },
  ] });
}

test('auth readiness follows matching snapshot and ACK, menu neutralization drops pending actions', async t => {
  const { client, sockets, stages } = fixture(t);
  await turn();
  const socket = sockets[0];
  accept(socket);
  assert.equal(client.queueAction('ATTACK'), false);
  assert.equal(client.sendInput(move, aim), false);
  socket.message('initial_sync', { tick: 5, syncId: characterId });
  assert.deepEqual(socket.sent.map(message => message.type), ['auth', 'join', 'sync_ack']);
  assert.deepEqual(stages.map(event => event.phase), ['connecting', 'authenticating', 'joining', 'synchronizing', 'ready']);
  assert.equal(socket.sent[1].characterId, characterId);
  assert.equal(client.queueAction('ATTACK'), true);
  client.neutralize(aim);
  assert.deepEqual(socket.sent.at(-1).move, { x: 0, y: 0 });
  assert.equal(socket.sent.at(-1).action, undefined);
  assert.equal(client.sendInput(move, aim), true);
  assert.equal(socket.sent.at(-1).action, undefined);
});

test('closing while waiting for a token suppresses late admission work', async t => {
  let issue;
  const { client, stages, sockets, timers } = fixture(t, new Promise(resolve => { issue = resolve; }));
  client.stop();
  issue('fixture');
  await turn();
  assert.deepEqual(sockets, []);
  assert.deepEqual(stages, []);
  assert.equal(timers.size, 0);
});

test('cancel before open ignores late AUTH, WELCOME and close on the obsolete transport', async t => {
  const { client, sockets, stages, timers } = fixture(t);
  await turn();
  client.stop();
  accept(sockets[0]);
  sockets[0].finish();
  assert.deepEqual(sockets[0].sent, []);
  assert.equal(timers.size, 0);
  assert.deepEqual(stages.map(event => event.phase), ['connecting']);
});

test('strict synchronization rejects wrong challenge tick and cannot activate input', async t => {
  const { client, sockets, stages } = fixture(t);
  await turn();
  const socket = sockets[0];
  accept(socket);
  socket.message('initial_sync', { tick: 6, syncId: characterId });
  assert(!stages.some(event => event.phase === 'ready'));
  assert.equal(client.sendInput(move, aim), false);
  assert.equal(stages.at(-1).phase, 'failed');
});

test('reconnect ignores obsolete frames, uses a new ACK and cancels its only retry on stop', async t => {
  const { client, stages, sockets, timers, fire } = fixture(t);
  await turn();
  const first = sockets[0];
  accept(first);
  first.message('initial_sync', { tick: 5, syncId: characterId });
  first.finish();
  assert.equal(client.sendInput(move, aim), false);
  assert.equal(timers.size, 1);
  fire();
  await turn();
  const second = sockets[1];
  first.message('initial_sync', { tick: 5, syncId: characterId });
  accept(second, 'resumed');
  assert.equal(client.sendInput(move, aim), false);
  second.message('initial_sync', { tick: 5, syncId: characterId });
  assert.deepEqual(stages.at(-1), { phase: 'ready', admission: 'resumed' });
  second.message('error', { code: 'CHARACTER_SAVE_PENDING' });
  second.finish(1013);
  assert.equal(stages.at(-1).reason, 'CHARACTER_SAVE_PENDING');
  client.stop();
  assert.equal(timers.size, 0);
  assert.equal(client.playerId, undefined);
});

test('terminal revocation clears access and stops the retry lifecycle', async t => {
  const { stages, sockets, clearAccess } = fixture(t);
  await turn();
  sockets[0].open();
  sockets[0].message('auth_revoked');
  assert.deepEqual(stages.at(-1), { phase: 'unauthorized', reason: 'AUTH_REVOKED' });
  assert.equal(clearAccess.mock.callCount(), 1);
});

test('server admission timeout leaves the HTTP session available for the roster', async t => {
  const { stages, sockets, clearAccess, timers } = fixture(t);
  await turn();
  sockets[0].open();
  sockets[0].message('error', { code: 'AUTH_TIMEOUT' });
  sockets[0].finish(4401);
  assert.deepEqual(stages.at(-1), { phase: 'failed', reason: 'AUTH_TIMEOUT' });
  assert.equal(clearAccess.mock.callCount(), 0);
  assert.equal(timers.size, 0);
});

test('token service Retry-After extends the existing single reconnect timer', async t => {
  const until = Date.now() + 12_000;
  const { stages, sockets, timers } = fixture(t,
    Promise.reject(new AuthTemporarilyUnavailable('RATE_LIMITED', until)));
  await turn();
  assert.equal(sockets.length, 0);
  assert.equal(timers.size, 1);
  assert.equal(stages.at(-1).phase, 'retrying');
  assert(stages.at(-1).delayMs >= until - Date.now());
});

test('world travel discards old-map snapshots and waits for server confirmation after sending ACK', async t => {
  const { client, sockets } = fixture(t);
  await turn();
  const socket = sockets[0];
  socket.protocol = 'ggd-auth-character-v1-compact-world-1';
  socket.open();
  socket.message('auth_result', { expiresInMs: 30_000 });
  socket.message('welcome', { playerId: 'local', world: { width: 2400, height: 2400 },
    map: 'JADE_FOREST', tickRate: 60, snapshotRate: 20, admission: 'fresh', movementAbilities: true });
  const snapshot = (map, tick) => socket.message('snapshot', packSnapshot({
    map, tick, serverTime: 1000, players: [{ id: 'local', x: 360, y: 460,
      facingAngle: 0, state: 'IDLE', hp: 70, maxHp: 100, lastProcessedSeq: -1 }],
  }));
  snapshot('JADE_FOREST', 5);
  socket.message('initial_sync', { tick: 5, syncId: characterId });
  assert(client.travel('forest-city'));
  assert.equal(socket.sent.at(-1).generation, 0);
  socket.message('map_transition', { map: 'THIEN_CO_CITY', generation: 1, afterTick: 6 });
  snapshot('THIEN_CO_CITY', 6);
  snapshot('JADE_FOREST', 99);
  assert.equal(client.getRenderFrame(performance.now()).players.length, 0);
  snapshot('THIEN_CO_CITY', 7);
  socket.message('initial_sync', { tick: 7, syncId: characterId });
  assert.equal(socket.sent.at(-1).type, 'sync_ack');
  assert.equal(client.region, 'JADE_FOREST');
  assert.equal(client.sendInput(move, aim), false);
  socket.message('map_ready', { generation: 1 });
  assert.equal(client.region, 'THIEN_CO_CITY');
  assert(client.sendInput(move, aim));
  assert.equal(socket.sent.at(-1).generation, 1);
});
