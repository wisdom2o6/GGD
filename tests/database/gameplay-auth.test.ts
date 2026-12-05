import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { connect, createServer, type Socket } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { test, type TestContext } from 'node:test';
import { WebSocket } from 'ws';
import { startGameServer } from '../../src/server/GameServer.ts';
import { createAuthHttp } from '../../src/server/auth/http.ts';
import { readAuthConfig } from '../../src/server/auth/config.ts';
import type { SessionAuthorization } from '../../src/server/auth/service.ts';
import { createAccessTokens } from '../../src/server/auth/tokens.ts';
import { readDatabaseConfig } from '../../src/server/db/config.ts';
import { createDatabase, schemaIdentifier } from '../../src/server/db/database.ts';
import { migrate } from '../../src/server/db/migrations.ts';
import { createAccountRepository, createAuthSessionRepository } from '../../src/server/db/repositories.ts';
import { AUTH_COMPACT_PROTOCOL, AUTH_LEGACY_PROTOCOL, AUTH_PATH } from '../../src/shared/authProtocol.ts';
import { COMPACT_SUBPROTOCOL, decodeServerFrame } from '../../src/shared/snapshotCodec.ts';
import { PVP_SUBPROTOCOL, readObject, type SnapshotMessage } from '../../src/shared/protocol.ts';

const origin = 'http://127.0.0.1:5173';
const cfg = readAuthConfig({
  AUTH_ENABLED: 'true', JWT_SECRET: randomBytes(32).toString('base64url'),
  JWT_ISSUER: 'ws-test', JWT_AUDIENCE: 'ws-api', AUTH_COOKIE_SECURE: 'false', AUTH_ALLOWED_ORIGIN: origin,
}, '127.0.0.1')!;
const issuer = createAccessTokens(cfg);
const uuid = () => randomUUID().replaceAll('-', '');
const credentialsDeadline = () => new Date(Date.now() + 86_400_000);

function peer(port: number, protocol = AUTH_COMPACT_PROTOCOL) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}${AUTH_PATH}`, protocol, { origin });
  const messages: string[] = [];
  socket.on('message', payload => {
    messages.push(payload.toString());
    if (messages.length > 128) messages.shift();
  });
  socket.on('error', () => {});
  const closed = once(socket, 'close').then(([code]) => code as number);
  function send(type: string, data?: object) {
    socket.send(JSON.stringify({ version: 1, type, ...data }));
  }
  async function next(type: string, code?: string) {
    const until = performance.now() + 3000;
    while (performance.now() < until) {
      const index = messages.findIndex(raw => {
        const object = readObject(raw);
        return (object?.type === type || (type === 'snapshot' && object?.t === 's1')) &&
          (code === undefined || object?.code === code);
      });
      if (index >= 0) return messages.splice(index, 1)[0];
      await delay(5);
    }
    throw new Error(`Missing WebSocket message ${type} ${code ?? ''}`);
  }
  async function auth(accessToken: string) { send('auth', { accessToken }); await next('auth_result'); }
  async function join(acknowledge = true) {
    send('join');
    const welcome = readObject(await next('welcome'))!;
    const data = readObject(await next('initial_sync'))!;
    if (acknowledge) send('sync_ack', { tick: data.tick, syncId: data.syncId });
    return { playerId: welcome.playerId as string, tick: data.tick, syncId: data.syncId };
  }
  async function snapshot(predicate: (frame: SnapshotMessage) => boolean) {
    for (let i = 0; i < 40; i++) {
      const frame = decodeServerFrame(await next('snapshot'), protocol === AUTH_COMPACT_PROTOCOL);
      if (frame?.type === 'snapshot' && predicate(frame)) return frame;
    }
    throw new Error('No matching snapshot');
  }
  return { socket, opened: once(socket, 'open'), closed, send, next, auth, join, snapshot };
}

function deferred() {
  let resolve!: () => void;
  return { promise: new Promise<void>(done => { resolve = done; }), resolve };
}
const movement = (seq: number) => ({ seq, move: { x: 1, y: 0 }, aim: { x: 1, y: 0.5 } });

test('authenticated WebSockets with real PostgreSQL', { timeout: 45_000 }, async t => {
  const dbConfig = readDatabaseConfig(process.env, true);
  const admin = createDatabase(dbConfig);
  t.after(() => admin.close());
  const schema = `ggd_ws_${uuid()}`;
  const quoted = schemaIdentifier(schema);
  const { rows: [target] } = await admin.query<{ name: string }>('SELECT current_database() AS name');
  assert.equal(target.name, new URL(dbConfig.connectionString).pathname.slice(1));
  await admin.query(`CREATE SCHEMA ${quoted}`);
  const db = createDatabase(dbConfig, schema);
  try {
    await migrate(db);
    const accounts = createAccountRepository(db);
    const sessions = createAuthSessionRepository(db);
    async function identity(accountId?: string) {
      const name = `ws_${uuid().slice(0, 20)}`;
      accountId ??= (await accounts.create({ username: name, email: `${name}@example.test`, passwordHash: 'test-fixture' })).id;
      const session = await sessions.create({
        accountId, refreshTokenHash: randomBytes(32).toString('hex'), expiresAt: credentialsDeadline(),
      });
      const token = async (expiresAt = credentialsDeadline()) => (await issuer.issue(accountId, session.id, expiresAt)).accessToken;
      return { accountId, sessionId: session.id, token };
    }
    async function fixture(sub: TestContext, opts: {
      override?: (service: SessionAuthorization) => SessionAuthorization;
      pool?: typeof db;
      recheckMs?: number;
      leaseMs?: number;
      joinTimeoutMs?: number;
    } = {}) {
      let revoke: ((id: string) => void) | undefined;
      const http = await createAuthHttp(opts.pool ?? db, cfg, { onLogout: id => revoke?.(id) });
      const logs: string[] = [];
      const server = await startGameServer({
        port: 0, httpListener: http.listener, combatMode: 'PVP', joinTimeoutMs: opts.joinTimeoutMs,
        log: message => logs.push(message),
        authenticated: {
          origin, service: opts.override?.(http.authorization) ?? http.authorization,
          recheckMs: opts.recheckMs, leaseMs: opts.leaseMs,
        },
      });
      revoke = server.revokeAuthSession;
      sub.after(() => server.close());
      async function logout(token: string) {
        return fetch(`http://127.0.0.1:${server.port}/api/auth/logout`, {
          method: 'POST', headers: { Origin: origin, Authorization: `Bearer ${token}` },
        });
      }
      function connect(protocol?: string) { return peer(server.port, protocol); }
      return { server, connect, logout, logs };
    }
    async function postUpgrade(port: number, protocol: string, requestOrigin?: string, path = AUTH_PATH) {
      const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`, protocol, { origin: requestOrigin });
      return new Promise<number>((resolve, reject) => {
        socket.on('error', reject);
        socket.once('open', () => { socket.close(); reject(new Error('Unexpected upgrade')); });
        socket.once('unexpected-response', (_, res) => { res.resume(); resolve(res.statusCode!); });
      });
    }

    await t.test('Origin, supported protocol and strict pre-auth/input synchronization gates', async sub => {
      const f = await fixture(sub);
      for (const protocol of [PVP_SUBPROTOCOL, COMPACT_SUBPROTOCOL, 'unsupported']) {
        assert.equal(await postUpgrade(f.server.port, protocol, origin), 426);
      }
      assert.equal(await postUpgrade(f.server.port, AUTH_COMPACT_PROTOCOL), 403);
      assert.equal(await postUpgrade(f.server.port, AUTH_COMPACT_PROTOCOL, 'http://localhost:5173'), 403);
      assert.equal(await postUpgrade(f.server.port, AUTH_COMPACT_PROTOCOL, origin, '/'), 404);
      const a = await identity();
      const p = f.connect(AUTH_LEGACY_PROTOCOL);
      await p.opened;
      p.send('auth');
      await p.next('error', 'INVALID_AUTH_MESSAGE');
      p.send('join');
      await p.next('error', 'AUTH_REQUIRED');
      p.send('input', movement(0));
      await p.next('error', 'AUTH_JOIN_REQUIRED');
      assert.equal(f.server.readResources().players, 0);
      const token = await a.token();
      p.send('auth', { accessToken: token, accountId: a.accountId, sessionId: a.sessionId });
      await p.next('error', 'INVALID_AUTH_MESSAGE');
      await p.auth(token);
      assert.equal(f.server.readResources().players, 0);
      p.send('input', movement(0));
      await p.next('error', 'AUTH_JOIN_REQUIRED');
      const { playerId, tick, syncId } = await p.join(false);
      p.send('join');
      await p.next('error', 'ALREADY_JOINED');
      p.send('input', movement(0));
      await p.next('error', 'SYNC_REQUIRED');
      p.send('sync_ack', { tick, syncId: randomUUID() });
      await p.next('error', 'INVALID_SYNC');
      const initial = await p.snapshot(frame => frame.players.some(player => player.id === playerId && player.lastProcessedSeq === -1));
      const serialized = JSON.stringify(initial);
      assert(!serialized.includes(a.accountId) && !serialized.includes(a.sessionId));
      p.send('sync_ack', { tick, syncId });
      p.send('input', movement(0));
      await p.snapshot(frame => frame.players.some(player => player.id === playerId && player.lastProcessedSeq === 0));
      assert(f.logs.every(message => !message.includes(token) && !message.includes(a.sessionId)));
    });

    await t.test('invalid signatures, issuer/audience, session ownership, expiry, revocation and oversized auth', async sub => {
      const f = await fixture(sub);
      const a = await identity();
      const b = await identity();
      const invalid = [
        (await createAccessTokens({ ...cfg, secret: randomBytes(32) }).issue(a.accountId, a.sessionId, credentialsDeadline())).accessToken,
        (await createAccessTokens({ ...cfg, issuer: 'other' }).issue(a.accountId, a.sessionId, credentialsDeadline())).accessToken,
        (await createAccessTokens({ ...cfg, audience: 'other' }).issue(a.accountId, a.sessionId, credentialsDeadline())).accessToken,
        (await issuer.issue(b.accountId, a.sessionId, credentialsDeadline())).accessToken,
        await a.token(new Date(Date.now() - 1000)),
      ];
      const revoked = await identity();
      await sessions.revoke(revoked.sessionId, revoked.accountId);
      invalid.push(await revoked.token());
      await db.query("UPDATE accounts SET status='DISABLED' WHERE id=$1", [b.accountId]);
      invalid.push(await b.token());
      for (const token of invalid) {
        const p = f.connect();
        await p.opened;
        p.send('auth', { accessToken: token });
        await p.next('error', 'AUTH_INVALID');
        assert.equal(await p.closed, 4401);
      }
      const oversized = f.connect();
      await oversized.opened;
      oversized.send('auth', { accessToken: 'a'.repeat(2400) });
      assert.equal(await oversized.closed, 1009);
      assert.equal(f.server.readResources().players, 0);
    });

    await t.test('single controller across sessions, renewal preserves combat and logout revokes only its binding', async sub => {
      const f = await fixture(sub);
      const a = await identity();
      const b = await identity(a.accountId);
      const other = await identity();
      const p = f.connect();
      const duplicate = f.connect();
      const observer = f.connect(AUTH_LEGACY_PROTOCOL);
      await Promise.all([p.opened, duplicate.opened, observer.opened]);
      const old = await a.token(new Date(Date.now() + 30_000));
      await Promise.all([p.auth(old), duplicate.auth(await b.token()), observer.auth(await other.token())]);
      p.send('join');
      const { playerId } = readObject(await p.next('welcome'))!;
      duplicate.send('join');
      const sync = readObject(await p.next('initial_sync'))!;
      p.send('sync_ack', { tick: sync.tick, syncId: sync.syncId });
      await duplicate.next('error', 'CONTROLLER_EXISTS');
      await duplicate.closed;
      await observer.join();
      p.send('auth_renew', { accessToken: await a.token(new Date(Date.now() + 20_000)) });
      await p.next('error', 'AUTH_STALE');
      await delay(1050);
      p.send('input', { ...movement(8), action: { id: 0, type: 'DASH' } });
      const before = await p.snapshot(frame => frame.players.some(player => player.id === playerId && player.dashing));
      const next = await a.token();
      p.send('auth_renew', { accessToken: next });
      p.send('auth_renew', { accessToken: next });
      await p.next('error', 'AUTH_PENDING');
      await p.next('auth_renew_result');
      const after = await p.snapshot(frame => frame.tick > before.tick &&
        frame.players.some(player => player.id === playerId && player.lastProcessedSeq === 8 && player.dashing));
      assert.equal(after.players.find(player => player.id === playerId)?.hp, before.players.find(player => player.id === playerId)?.hp);
      p.send('input', { ...movement(9), action: { id: 1, type: 'SKILL_2' } });
      assert.equal((await f.logout(next)).status, 204);
      await p.next('auth_revoked');
      assert.equal(await p.closed, 4401);
      await observer.snapshot(frame => frame.players.length === 1 && frame.projectiles?.every(shot => shot.ownerId !== playerId) !== false);
      const protectedOther = await fetch(`http://127.0.0.1:${f.server.port}/api/auth/session`, {
        headers: { Authorization: `Bearer ${await b.token()}` },
      });
      assert.equal(protectedOther.status, 200);
      const renewed = f.connect();
      await renewed.opened;
      await renewed.auth(await b.token());
      assert.notEqual((await renewed.join()).playerId, playerId);
    });

    await t.test('renewal rejects expired, different account and different session credentials', async sub => {
      const f = await fixture(sub);
      const a = await identity();
      const sameAccount = await identity(a.accountId);
      const different = await identity();
      for (const token of [await a.token(new Date(Date.now() - 1000)), await sameAccount.token(), await different.token()]) {
        const p = f.connect();
        await p.opened;
        await p.auth(await a.token());
        await p.join();
        p.send('auth_renew', { accessToken: token });
        await p.next('error', 'AUTH_INVALID');
        assert.equal(await p.closed, 4401);
        assert.equal(f.server.readResources().authControllers, 0);
      }
    });

    await t.test('a late SQL result cannot restore AUTH or renewal after logout, transport close or expiry', async sub => {
      let gate: { entered: ReturnType<typeof deferred>; release: ReturnType<typeof deferred> } | undefined;
      const f = await fixture(sub, { override: service => ({
        ...service, async validate(who) {
          const result = await service.validate(who);
          const hold = gate;
          if (hold) { hold.entered.resolve(); await hold.release.promise; }
          return result;
        },
      }) });
      const hold = () => (gate = { entered: deferred(), release: deferred() });
      async function drained() {
        for (let i = 0; i < 40 && f.server.readResources().authJobs; i++) await delay(10);
        assert.equal(f.server.readResources().authJobs, 0);
      }

      const a = await identity();
      const token = await a.token();
      const pending = f.connect();
      await pending.opened;
      let g = hold();
      pending.send('auth', { accessToken: token });
      pending.send('auth', { accessToken: token });
      await pending.next('error', 'AUTH_PENDING');
      await g.entered.promise;
      assert.equal((await f.logout(token)).status, 204);
      await pending.next('auth_revoked');
      g.release.resolve();
      await pending.closed;
      gate = undefined;
      await drained();
      assert.equal(f.server.readResources().players, 0);

      const b = await identity();
      const p = f.connect();
      await p.opened;
      await p.auth(await b.token(new Date(Date.now() + 2300)));
      await p.join();
      g = hold();
      p.send('auth_renew', { accessToken: await b.token() });
      await g.entered.promise;
      await p.next('auth_expired');
      assert.equal(await p.closed, 4401);
      g.release.resolve();
      gate = undefined;
      await drained();

      for (const mode of ['disconnect', 'logout', 'shutdown']) {
        const c = await identity();
        const socket = f.connect();
        await socket.opened;
        const access = await c.token(new Date(Date.now() + 32_000));
        if (mode === 'logout') { await socket.auth(access); await socket.join(); }
        g = hold();
        socket.send(mode === 'logout' ? 'auth_renew' : 'auth', { accessToken: mode === 'logout' ? await c.token() : access });
        await g.entered.promise;
        if (mode === 'disconnect') socket.socket.close();
        if (mode === 'logout') assert.equal((await f.logout(access)).status, 204);
        if (mode === 'shutdown') await f.server.close();
        await socket.closed;
        g.release.resolve();
        gate = undefined;
        await drained();
        assert.equal(f.server.readResources().authConnections, 0);
      }
    });

    await t.test('external session/account changes and shared database failure fail closed', async sub => {
      const pool = createDatabase(dbConfig, schema);
      sub.after(() => pool.close());
      const f = await fixture(sub, { pool, recheckMs: 160, leaseMs: 600 });
      for (const account of [false, true]) {
        const a = await identity();
        const p = f.connect();
        await p.opened;
        await p.auth(await a.token());
        await p.join();
        if (account) await db.query("UPDATE accounts SET status='DISABLED' WHERE id=$1", [a.accountId]);
        else await sessions.revoke(a.sessionId, a.accountId);
        await p.next('auth_revoked');
        assert.equal(await p.closed, 4401);
      }
      const a = await identity();
      const p = f.connect();
      await p.opened;
      await p.auth(await a.token());
      await p.join();
      const started = performance.now();
      await pool.close();
      const newSocket = f.connect();
      await newSocket.opened;
      newSocket.send('auth', { accessToken: await a.token() });
      await newSocket.next('error', 'AUTH_UNAVAILABLE');
      await p.next('error', 'AUTH_UNAVAILABLE');
      assert.equal(await p.closed, 1013);
      assert(performance.now() - started < 950);
      assert.equal(f.server.readResources().players, 0);
    });

    await t.test('simultaneous joins claim one owner and an old recheck cannot revive it after logout', async sub => {
      const entered = deferred();
      const release = deferred();
      sub.after(() => release.resolve());
      const a = await identity();
      const b = await identity(a.accountId);
      const f = await fixture(sub, { recheckMs: 160, leaseMs: 1500, override: service => ({
        ...service, async batch(identities) {
          const result = await service.batch(identities);
          if (result.has(a.sessionId) || result.has(b.sessionId)) {
            entered.resolve();
            await release.promise;
          }
          return result;
        },
      }) });
      const first = f.connect();
      const second = f.connect();
      await Promise.all([first.opened, second.opened]);
      const firstToken = await a.token();
      const secondToken = await b.token();
      await Promise.all([first.auth(firstToken), second.auth(secondToken)]);
      first.send('join');
      second.send('join');
      const winner = await Promise.race([
        first.next('welcome').then(() => ({ p: first, other: second, token: firstToken, spare: secondToken })),
        second.next('welcome').then(() => ({ p: second, other: first, token: secondToken, spare: firstToken })),
      ]);
      const sync = readObject(await winner.p.next('initial_sync'))!;
      winner.p.send('sync_ack', { tick: sync.tick, syncId: sync.syncId });
      await winner.other.next('error', 'CONTROLLER_EXISTS');
      await winner.other.closed;
      assert.equal(f.server.readResources().authControllers, 1);
      await entered.promise;
      assert.equal((await f.logout(winner.token)).status, 204);
      await winner.p.next('auth_revoked');
      await winner.p.closed;
      const reconnect = f.connect();
      await reconnect.opened;
      await reconnect.auth(winner.spare);
      const { playerId } = await reconnect.join();
      release.resolve();
      reconnect.send('input', movement(0));
      await reconnect.snapshot(frame => frame.players.some(p => p.id === playerId && p.lastProcessedSeq === 0));
      assert.equal(f.server.readResources().authControllers, 1);
    });

    await t.test('auth work and pending slots are bounded and idle sockets time out', async sub => {
      const blocked = deferred();
      sub.after(() => blocked.resolve());
      const f = await fixture(sub, { joinTimeoutMs: 1200, override: service => ({
        ...service, async validate(who) { const result = await service.validate(who); await blocked.promise; return result; },
      }) });
      const a = await identity();
      const token = await a.token();
      const peers = Array.from({ length: 64 }, () => f.connect());
      await Promise.all(peers.map(p => p.opened));
      const full = f.connect();
      await full.opened;
      await full.next('error', 'SERVER_FULL');
      assert.equal(await full.closed, 1013);
      for (const p of peers.slice(0, 5)) p.send('auth', { accessToken: token });
      await peers[4].next('error', 'AUTH_BUSY');
      assert.equal(f.server.readResources().authJobs, 4);
      assert.equal(f.server.readResources().players, 0);
      await peers[5].next('error', 'AUTH_TIMEOUT');
      blocked.resolve();
      await Promise.all(peers.map(p => p.closed));
      assert.equal(f.server.readResources().authConnections, 0);
    });

    await t.test('a silent database transport cannot leave authorization or pool shutdown waiting indefinitely', async sub => {
      const target = new URL(dbConfig.connectionString);
      const sockets = new Set<Socket>();
      let forwarding = true;
      const relay = createServer(client => {
        const upstream = connect(Number(target.port || 5432), target.hostname.replace(/^\[|\]$/g, ''));
        for (const socket of [client, upstream]) {
          sockets.add(socket);
          socket.on('error', () => socket.destroy());
          socket.on('close', () => {
            sockets.delete(socket);
            (socket === client ? upstream : client).destroy();
          });
        }
        client.on('data', data => { if (forwarding) upstream.write(data); });
        upstream.on('data', data => { if (forwarding) client.write(data); });
      });
      relay.listen(0, '127.0.0.1');
      await once(relay, 'listening');
      const address = relay.address();
      assert(address && typeof address !== 'string');
      const endpoint = new URL(target);
      endpoint.hostname = '127.0.0.1';
      endpoint.port = String(address.port);
      const stalled = createDatabase({
        ...dbConfig, connectionString: endpoint.href, max: 1, statementTimeoutMillis: 100,
      }, schema);
      sub.after(async () => {
        try { await stalled.close(); } finally {
          for (const socket of sockets) socket.destroy();
          await new Promise<void>(resolve => relay.close(() => resolve()));
        }
      });
      await stalled.query('SELECT 1');
      forwarding = false;
      const pending = stalled.query('SELECT 1');
      const closed = stalled.close();
      const started = performance.now();
      await assert.rejects(pending, { code: 'DATABASE_IO' });
      await closed;
      assert(performance.now() - started < 3000);
      assert.equal(stalled.resources().admitted, 0);
    });
  } finally {
    await db.close();
    await admin.query(`DROP SCHEMA ${quoted} CASCADE`);
  }
});
