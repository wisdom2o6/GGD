import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { request } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { decodeJwt } from 'jose';
import { startGameServer } from '../../src/server/GameServer.ts';
import { readAuthConfig } from '../../src/server/auth/config.ts';
import { createAuthHttp } from '../../src/server/auth/http.ts';
import { createAccessTokens } from '../../src/server/auth/tokens.ts';
import { readDatabaseConfig } from '../../src/server/db/config.ts';
import { createDatabase, schemaIdentifier, type Database } from '../../src/server/db/database.ts';
import { migrate } from '../../src/server/db/migrations.ts';

const origin = 'http://127.0.0.1:5173';
const config = readAuthConfig({
  AUTH_ENABLED: 'true', JWT_SECRET: randomBytes(32).toString('base64url'),
  JWT_ISSUER: 'test', JWT_AUDIENCE: 'test-api', AUTH_ALLOWED_ORIGIN: origin, AUTH_COOKIE_SECURE: 'false',
}, '127.0.0.1')!;
const password = '  A different mật khẩu 🦊  ';

async function fixture(db: Database, deadlineMs?: number, authConfig = config) {
  const http = await createAuthHttp(db, authConfig, { deadlineMs });
  const server = await startGameServer({ port: 0, httpListener: http.listener, log() {} });
  const url = `http://127.0.0.1:${server.port}/api/auth/`;
  function api(path: string, {
    method = path === 'session' ? 'GET' : 'POST', body, cookie, token, requestOrigin = origin,
    contentType = 'application/json',
  }: { method?: string; body?: string; cookie?: string; token?: string; requestOrigin?: string; contentType?: string } = {}) {
    const headers: Record<string, string> = { Origin: requestOrigin };
    if (body !== undefined) headers['Content-Type'] = contentType;
    if (cookie) headers.Cookie = cookie;
    if (token) headers.Authorization = `Bearer ${token}`;
    return fetch(url + path, { method, body, headers });
  }
  const register = (username: string, email = `${username}@example.test`) =>
    api('register', { body: JSON.stringify({ username, email, password, confirmPassword: password }) });
  const login = (identifier: string, value = password) =>
    api('login', { body: JSON.stringify({ identifier, password: value }) });
  return { server, url, api, register, login, usage: http.hashUsage };
}

async function credentials(response: Response) {
  assert.equal(response.status, 200);
  const cookie = response.headers.get('set-cookie')!;
  assert.match(cookie, /^ggd_refresh=[\w.-]+; Path=\/api\/auth; HttpOnly; SameSite=Strict; Max-Age=\d+$/);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const { accessToken, tokenType, expiresIn, ...extra } = await response.json() as Record<string, unknown>;
  assert.deepEqual(extra, {});
  assert.equal(tokenType, 'Bearer');
  assert.equal(expiresIn, 900);
  const pair = cookie.split(';')[0];
  assert(typeof accessToken === 'string');
  return { cookie: pair, token: accessToken, sid: String(decodeJwt(accessToken).sid) };
}

async function expectError(response: Response, status: number, code: string) {
  assert.equal(response.status, status);
  const { requestId, ...body } = await response.json() as Record<string, unknown>;
  assert.deepEqual(body, { error: code });
  assert.equal(requestId, response.headers.get('x-request-id'));
}

test('authentication HTTP API backed by a disposable PostgreSQL schema', async t => {
  const dbConfig = readDatabaseConfig(process.env, true);
  const admin = createDatabase(dbConfig);
  const schema = `ggd_auth_${randomUUID().replaceAll('-', '')}`;
  t.after(() => admin.close());
  const { rows: [target] } = await admin.query<{ name: string }>('SELECT current_database() AS name');
  assert.equal(target.name, new URL(dbConfig.connectionString).pathname.slice(1));
  await admin.query(`CREATE SCHEMA ${schemaIdentifier(schema)}`);
  const db = createDatabase(dbConfig, schema);
  // One cleanup owns both pools and keeps their order explicit.
  const cleanup = async () => {
    await db.close();
    await admin.query(`DROP SCHEMA ${schemaIdentifier(schema)} CASCADE`);
  };
  try {
    await migrate(db);

    await t.test('valid refresh quota returns Retry-After without committing the rejected rotation', async sub => {
      const f = await fixture(db, undefined, { ...config, refreshSessionLimit: 1 });
      sub.after(() => f.server.close());
      const username = 'refresh_' + randomUUID().replaceAll('-', '').slice(0, 16);
      assert.equal((await f.register(username)).status, 201);
      const first = await credentials(await f.login(username));
      const rotated = await credentials(await f.api('refresh', { cookie: first.cookie }));
      const before = await db.query<{ refresh_token_hash: string }>(
        'SELECT refresh_token_hash FROM auth_sessions WHERE id = $1', [first.sid]);
      await expectError(await f.api('refresh', { cookie: first.cookie }), 401, 'UNAUTHORIZED');
      const denied = await f.api('refresh', { cookie: rotated.cookie });
      assert.match(denied.headers.get('retry-after') ?? '', /^\d+$/);
      assert.equal(denied.headers.get('set-cookie'), null);
      await expectError(denied, 429, 'RATE_LIMITED');
      const after = await db.query<{ refresh_token_hash: string }>(
        'SELECT refresh_token_hash FROM auth_sessions WHERE id = $1', [first.sid]);
      assert.deepEqual(after.rows, before.rows);
    });

    await t.test('registration validation, database uniqueness races and bounded HTTP bodies', async sub => {
      const f = await fixture(db);
      sub.after(() => f.server.close());
      await expectError(await f.api('login', { method: 'GET' }), 405, 'METHOD_NOT_ALLOWED');
      await expectError(await f.api('register', { body: '{}', contentType: 'text/plain' }), 415, 'UNSUPPORTED_MEDIA_TYPE');
      await expectError(await f.api('register', { body: '{' }), 400, 'INVALID_JSON');
      await expectError(await f.api('register', { body: 'x'.repeat(8193) }), 413, 'BODY_TOO_LARGE');
      const chunkedStatus = await new Promise<number | undefined>((resolve, reject) => {
        const req = request(f.url + 'register', { method: 'POST', headers: {
          Origin: origin, 'Content-Type': 'application/json', 'Transfer-Encoding': 'chunked',
        } }, res => { res.resume(); resolve(res.statusCode); });
        req.on('error', reject);
        req.write('x'.repeat(4096));
        req.end('x'.repeat(4097));
      });
      assert.equal(chunkedStatus, 413);
      // Each fixture owns its limiter. Invalid requests count toward the IP window.
      const validation = await fixture(db);
      sub.after(() => validation.server.close());
      const valid = { username: 'valid_user', email: 'valid@example.test', password, confirmPassword: password };
      for (const bad of [
        { username: 'a@bc' }, { email: 'a..b@wrong.test' }, { password: 'short', confirmPassword: 'short' },
        { password: 'x'.repeat(129), confirmPassword: 'x'.repeat(129) }, { confirmPassword: 'different' },
      ]) await expectError(await validation.api('register', { body: JSON.stringify({ ...valid, ...bad }) }), 400, 'INVALID_FIELDS');
      const limited = await validation.register('limited');
      await expectError(limited, 429, 'RATE_LIMITED');
      assert.ok(Number(limited.headers.get('retry-after')) > 0);

      const race = await fixture(db);
      sub.after(() => race.server.close());
      const results = await Promise.all([
        race.register('Race_User', 'first@example.test'), race.register('race_user', 'second@example.test'),
      ]);
      assert.deepEqual(results.map(r => r.status).sort(), [201, 409]);
      const winner = results.find(r => r.status === 201)!;
      assert.equal(winner.headers.get('set-cookie'), null);
      const data = await winner.json() as { accountId: string; username: string };
      assert.deepEqual(Object.keys(data).sort(), ['accountId', 'username']);
      assert.equal(data.username, 'race_user');
      const { rows: [stored] } = await db.query<{ password_hash: string; email: string; status: string }>(
        'SELECT password_hash, email, status FROM accounts WHERE id=$1', [data.accountId]);
      assert.notEqual(stored.password_hash, password);
      assert.match(stored.password_hash, /^\$argon2id\$/);
      assert.equal(stored.status, 'ACTIVE');
      await expectError(await race.register('third_user', stored.email.toUpperCase()), 409, 'ACCOUNT_CONFLICT');
      const emails = await Promise.all([
        race.register('emailrace1', 'same@example.test'), race.register('emailrace2', 'SAME@example.test'),
      ]);
      assert.deepEqual(emails.map(response => response.status).sort(), [201, 409]);
    });

    await t.test('credentials, authorization by DB session, rate limiting and fail closed on database shutdown', async sub => {
      const owned = createDatabase(dbConfig, schema);
      const f = await fixture(owned);
      sub.after(async () => { await f.server.close(); await owned.close(); });
      assert.equal((await f.register('Canon_User')).status, 201);
      const username = await credentials(await f.login('CANON_USER'));
      const email = await credentials(await f.login('CANON_USER@EXAMPLE.TEST'));
      await expectError(await f.api('session'), 401, 'UNAUTHORIZED');
      await expectError(await f.api('session', { token: 'broken' }), 401, 'UNAUTHORIZED');
      const session = await f.api('session', username);
      const safe = await session.json() as { accountId: string; username: string; expiresAt: string };
      assert.equal(session.status, 200);
      assert.deepEqual(Object.keys(safe).sort(), ['accountId', 'expiresAt', 'username']);
      assert.equal(safe.username, 'canon_user');
      const invalid = await createAccessTokens(config).issue(randomUUID(), username.sid, new Date(safe.expiresAt));
      await expectError(await f.api('session', { token: invalid.accessToken }), 401, 'UNAUTHORIZED');
      const { rows: [stored] } = await db.query<{ refresh_token_hash: string }>(
        'SELECT refresh_token_hash FROM auth_sessions WHERE id=$1 AND account_id=$2', [username.sid, safe.accountId]);
      assert.equal(stored.refresh_token_hash, createHash('sha256').update(username.cookie.split('.')[1]).digest('hex'));
      assert.equal((await f.api('session', email)).status, 200);

      for (let i = 0; i < 5; i++) {
        await expectError(await f.login(i % 2 ? 'canon_user' : 'CANON_USER', 'incorrect password'), 401, 'INVALID_CREDENTIALS');
      }
      await expectError(await f.login('CANON_USER'), 429, 'RATE_LIMITED');
      await expectError(await f.login('unknown_user'), 401, 'INVALID_CREDENTIALS');
      await db.query("UPDATE accounts SET status='DISABLED' WHERE id=$1", [safe.accountId]);
      await expectError(await f.login('canon_user@example.test'), 401, 'INVALID_CREDENTIALS');
      await expectError(await f.api('session', email), 401, 'UNAUTHORIZED');
      await expectError(await f.api('refresh', email), 401, 'UNAUTHORIZED');
      await db.query("UPDATE accounts SET status='ACTIVE' WHERE id=$1", [safe.accountId]);
      await db.query("UPDATE auth_sessions SET expires_at=clock_timestamp()-INTERVAL '1 second' WHERE id=$1", [username.sid]);
      await expectError(await f.api('session', username), 401, 'UNAUTHORIZED');
      await expectError(await f.api('refresh', username), 401, 'UNAUTHORIZED');
      await owned.close();
      await expectError(await f.api('session', email), 503, 'DATABASE_UNAVAILABLE');
      await expectError(await f.login('another_user'), 503, 'DATABASE_UNAVAILABLE');
      await expectError(await f.api('refresh', email), 503, 'DATABASE_UNAVAILABLE');
    });

    await t.test('atomic rotation, distinct sessions, idempotent logout, and restart', async sub => {
      const firstPool = createDatabase(dbConfig, schema);
      const f = await fixture(firstPool);
      sub.after(async () => { await f.server.close(); await firstPool.close(); });
      assert.equal((await f.register('rotate_user')).status, 201);
      const old = await credentials(await f.login('rotate_user'));
      const other = await credentials(await f.login('rotate_user'));
      const expiry = async () => (await db.query<{ expires_at: Date }>(
        'SELECT expires_at FROM auth_sessions WHERE id=$1', [old.sid])).rows[0].expires_at;
      const originalExpiry = await expiry();
      await expectError(await f.api('refresh', { ...old, requestOrigin: 'http://foreign.test' }), 403, 'INVALID_ORIGIN');
      await expectError(await f.api('logout', { ...old, requestOrigin: 'null' }), 403, 'INVALID_ORIGIN');
      const results = await Promise.all([f.api('refresh', old), f.api('refresh', old)]);
      assert.deepEqual(results.map(r => r.status).sort(), [200, 401]);
      const rotated = await credentials(results.find(r => r.status === 200)!);
      await expectError(results.find(r => r.status === 401)!, 401, 'UNAUTHORIZED');
      assert.notEqual(rotated.cookie, old.cookie);
      assert.deepEqual(await expiry(), originalExpiry);
      await expectError(await f.api('refresh', old), 401, 'UNAUTHORIZED');

      const [race, logout] = await Promise.all([f.api('refresh', rotated), f.api('logout', rotated)]);
      assert.ok([200, 401].includes(race.status));
      assert.equal(logout.status, 204);
      assert.match(logout.headers.get('set-cookie')!, /^ggd_refresh=; Path=\/api\/auth; HttpOnly; SameSite=Strict; Max-Age=0$/);
      if (race.status === 200) {
        const issued = await credentials(race);
        await expectError(await f.api('session', issued), 401, 'UNAUTHORIZED');
        await expectError(await f.api('refresh', issued), 401, 'UNAUTHORIZED');
      }
      const revokedAt = async () => (await db.query<{ revoked_at: Date }>(
        'SELECT revoked_at FROM auth_sessions WHERE id=$1', [old.sid])).rows[0].revoked_at;
      const revoked = await revokedAt();
      assert.ok(revoked instanceof Date);
      assert.equal((await f.api('logout', rotated)).status, 204);
      assert.deepEqual(await revokedAt(), revoked);
      await expectError(await f.api('session', rotated), 401, 'UNAUTHORIZED');
      await expectError(await f.api('refresh', rotated), 401, 'UNAUTHORIZED');

      await f.server.close();
      await firstPool.close();
      const secondPool = createDatabase(dbConfig, schema);
      const restarted = await fixture(secondPool);
      sub.after(async () => { await restarted.server.close(); await secondPool.close(); });
      assert.equal((await restarted.api('session', other)).status, 200);
      assert.equal((await restarted.api('refresh', other)).status, 200);
    });

    await t.test('database overload, session insert rollback, request timeout/abort and server shutdown', async sub => {
      const f = await fixture(db);
      sub.after(() => f.server.close());
      assert.equal((await f.register('failure_user')).status, 201);
      await db.query('ALTER TABLE auth_sessions ADD CONSTRAINT phase32_test_block_session CHECK (false) NOT VALID');
      try {
        const failed = await f.login('failure_user');
        await expectError(failed, 503, 'DATABASE_UNAVAILABLE');
        assert.equal(failed.headers.get('set-cookie'), null);
        const { rows: [count] } = await db.query<{ count: string }>(
          "SELECT count(*) FROM auth_sessions s JOIN accounts a ON a.id=s.account_id WHERE a.username='failure_user'");
        assert.equal(count.count, '0');
      } finally {
        await db.query('ALTER TABLE auth_sessions DROP CONSTRAINT phase32_test_block_session');
      }
      assert.equal((await f.login('failure_user')).status, 200);
      const tiny = createDatabase({ ...dbConfig, max: 1, queueMax: 0 }, schema);
      const bounded = await fixture(tiny, 500);
      sub.after(async () => { await bounded.server.close(); await tiny.close(); });
      let unlock!: () => void;
      let held!: () => void;
      const ready = new Promise<void>(resolve => { held = resolve; });
      const holding = tiny.transaction(async () => {
        held();
        await new Promise<void>(resolve => { unlock = resolve; });
      });
      await ready;
      try {
        await expectError(await bounded.login('failure_user'), 503, 'DB_BUSY');
      } finally {
        unlock();
        await holding;
      }

      function incomplete() {
        const req = request(bounded.url + 'login', { method: 'POST', headers: {
          Origin: origin, 'Content-Type': 'application/json', 'Content-Length': '200',
        } });
        req.write('{');
        return req;
      }

      const slow = incomplete();
      const timeout = await new Promise<number | undefined>((resolve, reject) => {
        slow.on('response', response => { response.resume(); resolve(response.statusCode); });
        slow.on('error', reject);
      });
      assert.equal(timeout, 408);
      slow.destroy();
      const abandoned = incomplete();
      abandoned.on('error', () => {});
      await delay(20);
      abandoned.destroy();
      const shutdown = incomplete();
      shutdown.on('error', () => {});
      await bounded.server.close();
      shutdown.destroy();
      await tiny.close();

      const capacity = await fixture(db, 3000);
      sub.after(() => capacity.server.close());
      const pending = Array.from({ length: 32 }, (_, index) => request(capacity.url + (index < 30 ? 'login' : 'register'), {
        method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', 'Content-Length': '200' },
      }));
      try {
        await Promise.all(pending.map(req => new Promise<void>((resolve, reject) => {
          req.on('error', reject);
          req.on('response', res => res.resume());
          req.write('{', 'utf8', error => error ? reject(error) : resolve());
        })));
        let overload = await capacity.api('session');
        const deadline = performance.now() + 750;
        while (overload.status !== 503 && performance.now() < deadline) {
          await overload.arrayBuffer();
          await delay(15);
          overload = await capacity.api('session');
        }
        await expectError(overload, 503, 'AUTH_HTTP_BUSY');
        assert.equal(overload.headers.get('retry-after'), '1');
      } finally {
        for (const req of pending) req.destroy();
      }
    });

    await t.test('refresh checks expiry again after waiting for a session lock', async sub => {
      const f = await fixture(db);
      sub.after(() => f.server.close());
      assert.equal((await f.register('expiry_race')).status, 201);
      const current = await credentials(await f.login('expiry_race'));
      const { rows: [before] } = await db.query<{ refresh_token_hash: string }>(
        "UPDATE auth_sessions SET expires_at=clock_timestamp()+INTERVAL '1 second' WHERE id=$1 RETURNING refresh_token_hash",
        [current.sid]);
      let unlock!: () => void;
      let locked!: () => void;
      const ready = new Promise<void>(resolve => { locked = resolve; });
      const holding = db.transaction(async client => {
        await client.query('SELECT id FROM auth_sessions WHERE id=$1 FOR UPDATE', [current.sid]);
        locked();
        await new Promise<void>(resolve => { unlock = resolve; });
      });
      await ready;
      const refreshing = f.api('refresh', current);
      try {
        let waiting = false;
        const deadline = performance.now() + 2000;
        while (!waiting && performance.now() < deadline) {
          const { rows: [activity] } = await db.query<{ waiting: boolean }>(`
            SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE query LIKE 'SELECT id FROM auth_sessions%'
              AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()) AS waiting`);
          waiting = activity.waiting;
          if (!waiting) await delay(15);
        }
        assert.ok(waiting, 'Refresh reached PostgreSQL and waited for the session row');
        await delay(1100);
      } finally {
        unlock();
        await holding;
      }
      await expectError(await refreshing, 401, 'UNAUTHORIZED');
      const { rows: [after] } = await db.query<{ refresh_token_hash: string }>(
        'SELECT refresh_token_hash FROM auth_sessions WHERE id=$1', [current.sid]);
      assert.deepEqual(after, before);
    });
  } finally {
    await cleanup();
  }
});
