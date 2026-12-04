import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createConnection } from 'node:net';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { startGameServer, MAX_BACKLOG, MAX_TRACKED_SOCKETS, exceedsSendBudget } from '../src/server/GameServer.ts';
import { ServerMetrics } from '../src/server/metrics/ServerMetrics.ts';
import { NetworkClient } from '../src/client/network/NetworkClient.ts';
import { MAX_PLAYERS } from '../src/shared/config.ts';

async function until(check) {
  const limit = performance.now() + 3000;
  while (!check() && performance.now() < limit) await sleep(10);
  assert.ok(check());
}

test('projected backlog includes the incoming frame and permits a lone large snapshot', () => {
  assert.equal(exceedsSendBudget(0, 77335), false);
  assert.equal(exceedsSendBudget(MAX_BACKLOG - 100 - 10, 100), false);
  assert.equal(exceedsSendBudget(MAX_BACKLOG - 100 - 9, 100), true);
  assert.equal(exceedsSendBudget(77335, 400), true);
});

test('pending joins reserve slots, rejection transports are bounded, and a released slot admits a new owner',
  { timeout: 7000 }, async (t) => {
    const metrics = new ServerMetrics();
    metrics.reset();
    const server = await startGameServer({ port: 0, metrics, log: () => {} });
    const tcp = [];
    t.after(async () => {
      for (const connection of tcp) connection.destroy();
      await server.close();
      metrics.stop();
    });
    const url = `ws://127.0.0.1:${server.port}`;
    const pending = Array.from({ length: MAX_PLAYERS }, () => new WebSocket(url));
    await Promise.all(pending.map((socket) => once(socket, 'open')));
    assert.equal(server.readResources().pendingHandshakes, MAX_PLAYERS);
    assert.equal(server.readResources().players, 0);
    // Leave the rejected transport open by never answering the server's close frame.
    async function upgrade() {
      const connection = createConnection(server.port, '127.0.0.1');
      tcp.push(connection);
      await once(connection, 'connect');
      connection.write('GET / HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n' +
        'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n');
      return (await once(connection, 'data'))[0].toString('ascii');
    }
    const rejected = await Promise.all(Array.from({ length: MAX_TRACKED_SOCKETS - MAX_PLAYERS }, upgrade));
    assert.ok(rejected.every((response) => response.startsWith('HTTP/1.1 101')));
    assert.match(await upgrade(), /^HTTP\/1\.1 503/);
    assert.equal(server.readResources().activeConnections, MAX_TRACKED_SOCKETS);
    assert.equal(metrics.counts.serverFullRejections, MAX_TRACKED_SOCKETS - MAX_PLAYERS);
    assert.equal(metrics.counts.upgradeRejections, 1);

    pending[0].close();
    await once(pending[0], 'close');
    await until(() => server.readResources().sessionCount === MAX_PLAYERS - 1);
    const replacement = new WebSocket(url);
    await once(replacement, 'open');
    const welcome = once(replacement, 'message');
    replacement.send('{"version":1,"type":"join"}');
    assert.equal(JSON.parse((await welcome)[0].toString()).type, 'welcome');
    assert.equal(server.readResources().players, 1);
    assert.equal(server.readResources().pendingHandshakes, MAX_PLAYERS - 1);
    for (const connection of tcp) connection.destroy();
    await server.close();
    await server.close();
    assert.equal(server.readResources().sessionCount, 0);
    assert.equal(server.readResources().players, 0);
    assert.equal(metrics.counts.slotsReleased, MAX_PLAYERS + 1);
  });

test('join deadline and control heartbeat release stalled sockets and leave a responsive idle socket alone',
  { timeout: 7000 }, async (t) => {
    const metrics = new ServerMetrics();
    metrics.reset();
    const server = await startGameServer({ port: 0, metrics, joinTimeoutMs: 250, heartbeatIntervalMs: 100, log: () => {} });
    t.after(async () => { await server.close(); metrics.stop(); });
    const url = `ws://127.0.0.1:${server.port}`;
    const idle = new WebSocket(url);
    const stalled = new WebSocket(url, { autoPong: false });
    const unjoined = new WebSocket(url);
    await Promise.all([idle, stalled, unjoined].map((socket) => once(socket, 'open')));
    for (const socket of [idle, stalled]) socket.send('{"version":1,"type":"join"}');
    await until(() => metrics.counts.heartbeatTerminations === 1 && metrics.counts.joinTimeouts === 1);
    assert.equal(server.readResources().players, 1);
    assert.equal(server.readResources().pendingHandshakes, 0);
    assert.equal(idle.readyState, WebSocket.OPEN);
    assert.equal(metrics.counts.slotsReleased, 2);
  });

test('server shutdown clears joined and pending sockets and ends a concurrent reconnect attempt',
  { timeout: 7000 }, async (t) => {
    const server = await startGameServer({ port: 0, log: () => {} });
    t.after(() => server.close());
    const url = `ws://127.0.0.1:${server.port}`;
    const active = new WebSocket(url);
    const pending = new WebSocket(url);
    await Promise.all([once(active, 'open'), once(pending, 'open')]);
    const welcome = once(active, 'message');
    active.send('{"version":1,"type":"join"}');
    assert.equal(JSON.parse((await welcome)[0].toString()).type, 'welcome');
    const activeClose = once(active, 'close');
    const pendingClose = once(pending, 'close');
    const stopping = server.close();
    const replacement = new WebSocket(url);
    replacement.on('error', () => {});
    const replacementClose = new Promise(resolve => replacement.once('close', resolve));
    await Promise.all([stopping, replacementClose]);
    assert.equal((await activeClose)[0], 1001);
    assert.equal((await pendingClose)[0], 1001);
    const { activeConnections, sessionCount, pendingHandshakes, players, projectiles, pendingActions, queuedEvents } = server.readResources();
    assert.deepEqual([activeConnections, sessionCount, pendingHandshakes, players, projectiles, pendingActions, queuedEvents],
      [0, 0, 0, 0, 0, 0, 0]);
  });

test('browser client backs off, ignores an obsolete socket, resets on snapshots, and stops on incompatibility',
  (t) => {
    const timers = new Map();
    const sockets = [];
    let timerId = 0;
    class Socket extends EventTarget {
      static OPEN = 1;
      readyState = 1;
      constructor() { super(); sockets.push(this); }
      send() {}
      close() { this.finish(4000); }
      finish(code) {
        this.readyState = 3;
        this.dispatchEvent(Object.assign(new Event('close'), { code }));
      }
      message(message) { this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(message) })); }
    }
    t.mock.property(globalThis, 'WebSocket', Socket);
    Object.defineProperty(globalThis, 'window', { configurable: true, value: {
      setTimeout(fn, ms) { timers.set(++timerId, { fn, ms }); return timerId; },
      clearTimeout(id) { timers.delete(id); },
    } });
    t.after(() => { delete globalThis.window; });
    t.mock.method(Math, 'random', () => 0.5);
    function fire(ms) {
      assert.equal(timers.size, 1);
      const [[id, timer]] = timers.entries();
      assert.equal(timer.ms, ms);
      timers.delete(id);
      timer.fn();
    }
    const client = new NetworkClient('ws://localhost', () => {});
    sockets[0].message({ version: 1, type: 'error', code: 'SERVER_FULL' });
    sockets[0].finish(1013);
    fire(2700);
    sockets[1].finish(1006);
    fire(2700);
    sockets[0].finish(1006);
    assert.equal(timers.size, 1);
    sockets[2].message({
      version: 1, type: 'welcome', playerId: 'new', world: { width: 1280, height: 720 }, tickRate: 60, snapshotRate: 20,
    });
    sockets[2].message({ version: 1, type: 'snapshot', tick: 1, serverTime: 1, players: [] });
    assert.equal(client.playerId, 'new');
    sockets[2].finish(1006);
    fire(1350);
    sockets[3].message({ version: 1, type: 'error', code: 'PVP_CLIENT_REQUIRED' });
    assert.equal(timers.size, 0);
    const next = new NetworkClient('ws://localhost', () => {});
    sockets[4].finish(1006);
    assert.equal(timers.size, 1);
    next.stop();
    assert.equal(timers.size, 0);
  });
