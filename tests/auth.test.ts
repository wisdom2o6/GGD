import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { SignJWT, UnsecuredJWT, type JWTPayload } from 'jose';
import { AuthClient, LoginRequired } from '../src/client/network/AuthClient.ts';
import { CharacterClient } from '../src/client/network/CharacterClient.ts';
import { readAuthConfig } from '../src/server/auth/config.ts';
import { PasswordService } from '../src/server/auth/password.ts';
import { RateLimiter, loginFields, registrationFields } from '../src/server/auth/policy.ts';
import { createAccessTokens, createRefreshSecret, parseRefreshCookie, refreshCookie } from '../src/server/auth/tokens.ts';

const env = {
  AUTH_ENABLED: 'true', JWT_SECRET: randomBytes(32).toString('base64url'), JWT_ISSUER: 'test',
  JWT_AUDIENCE: 'test-api', AUTH_ALLOWED_ORIGIN: 'https://example.test',
};
const config = readAuthConfig(env, '127.0.0.1')!;

test('auth configuration is opt-in, bounds resource settings and keeps insecure cookies local', () => {
  assert.equal(readAuthConfig({}, '0.0.0.0'), undefined);
  assert.throws(() => readAuthConfig({ ...env, AUTH_ENABLED: 'yes' }, '127.0.0.1'), /AUTH_ENABLED/);
  assert.throws(() => readAuthConfig({ ...env, JWT_SECRET: 'private-example' }, '127.0.0.1'),
    (error: Error) => /JWT_SECRET/.test(error.message) && !error.message.includes('private-example'));
  assert.throws(() => readAuthConfig({ ...env, ARGON2_MEMORY_KIB: '19000' }, '127.0.0.1'), /ARGON2_MEMORY_KIB/);
  assert.throws(() => readAuthConfig(env, '0.0.0.0'), /loopback/);
  assert.throws(() => readAuthConfig({ ...env, AUTH_COOKIE_SECURE: 'false',
    AUTH_ALLOWED_ORIGIN: 'http://example.test' }, '127.0.0.1'), /AUTH_ALLOWED_ORIGIN/);
  assert.match(refreshCookie(config, ''), /Path=\/api\/auth; HttpOnly; SameSite=Strict; Max-Age=0; Secure$/);
  const refresh = createRefreshSecret();
  const id = randomUUID();
  const cookie = `ggd_refresh=${id}.${refresh.secret}`;
  assert.deepEqual(parseRefreshCookie(cookie), { id, digest: refresh.digest });
  assert.equal(parseRefreshCookie(`${cookie}; ${cookie}`), null);
  assert.equal(parseRefreshCookie(`ggd_refresh=${id}`), null);
});

test('identity validation preserves ASCII canonicalization and exact Unicode password boundaries', () => {
  for (const length of [15, 128]) {
    const password = ' ' + '🦊'.repeat(length - 1);
    assert.deepEqual(registrationFields({ username: 'TES_T', email: 'A+B@EXAMPLE.TEST', password, confirmPassword: password }),
      { username: 'tes_t', email: 'a+b@example.test', password });
    assert.deepEqual(loginFields({ identifier: 'A+B@EXAMPLE.TEST', password }),
      { identifier: 'a+b@example.test', byEmail: true, password });
  }
  for (const password of ['🦊'.repeat(14), 'a'.repeat(129), 'a'.repeat(15) + String.fromCharCode(0xd800)]) {
    assert.throws(() => loginFields({ identifier: 'TEST', password }), /INVALID_FIELDS/);
  }
  assert.throws(() => loginFields({ identifier: 'TEST', password: 'a'.repeat(15), status: 'ACTIVE' }), /INVALID_FIELDS/);
});

test('Argon2id verifies exact passwords with unique encoded salts and fixed output size', async () => {
  const passwords = new PasswordService(config);
  const value = '  Unicode mật khẩu 🦊  ';
  const first = await passwords.hash(value);
  const second = await passwords.hash(value);
  assert.match(first, /^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/);
  assert.notEqual(first.split('$')[4], second.split('$')[4]);
  assert.ok(await passwords.verify(first, value));
  assert.equal(await passwords.verify(first, value.trim()), false);
  assert.equal(await passwords.verify(first.replace('19456', '99999'), value), false);
});

test('hash admission bounds native work, rejects overflow and removes aborted waiters', async () => {
  const passwords = new PasswordService({ ...config, hashConcurrency: 2, hashQueueMax: 1 });
  const controller = new AbortController();
  const first = passwords.hash('one');
  const second = passwords.hash('two');
  const queued = passwords.hash('three', controller.signal);
  assert.deepEqual(passwords.usage, { active: 2, queued: 1, peakActive: 2, peakQueue: 1 });
  await assert.rejects(passwords.hash('four'), /AUTH_HASH_BUSY/);
  controller.abort();
  await assert.rejects(queued, { name: 'AbortError' });
  assert.equal(passwords.usage.queued, 0);
  await Promise.all([first, second, passwords.hash('replacement')]);
  assert.equal(passwords.usage.active, 0);
});

test('rate keys are bounded, expire, and a successful attempt releases only its reservation', () => {
  let now = 0;
  const limit = new RateLimiter(2, () => now);
  const release = limit.hit('one', 2, 1000);
  limit.hit('one', 2, 1000);
  assert.throws(() => limit.hit('one', 2, 1000), { retryAfter: 1 });
  release();
  limit.hit('one', 2, 1000);
  limit.hit('two', 1, 1000);
  assert.throws(() => limit.hit('three', 1, 1000), /RATE_LIMITED/);
  now = 1000;
  assert.doesNotThrow(() => limit.hit('three', 1, 1000));
});

test('access JWT validates signature, header, time, audience and required claim types', async () => {
  const now = 1_800_000_000_000;
  const epoch = now / 1000;
  const tokens = createAccessTokens(config, () => now);
  const sub = randomUUID();
  const sid = randomUUID();
  const { accessToken, expiresIn } = await tokens.issue(sub, sid, new Date(now + 60_000));
  assert.equal(expiresIn, 60);
  assert.deepEqual(await tokens.verify(`Bearer ${accessToken}`),
    { accountId: sub, sessionId: sid, accessExpiresAt: now + 60_000 });
  const payload = { sub, sid, iat: epoch, exp: epoch + 60, iss: config.issuer, aud: config.audience, jti: randomUUID() };
  const sign = (claims: JWTPayload, alg = 'HS256', key = config.secret, typ = 'at+jwt') =>
    new SignJWT(claims).setProtectedHeader({ alg, typ }).sign(key);
  for (const credential of [
    undefined, 'Bearer malformed', 'Basic token', `Bearer ${new UnsecuredJWT(payload).encode()}`,
    ...await Promise.all([
      sign(payload, 'HS256', randomBytes(32)), sign(payload, 'HS384'),
      sign(payload, 'HS256', config.secret, 'JWT'), sign({ ...payload, exp: epoch }),
      sign({ ...payload, iss: 'wrong' }), sign({ ...payload, aud: 'wrong' }),
      sign({ ...payload, sid: undefined }), sign({ ...payload, jti: undefined }),
      sign({ ...payload, sub: 123 } as unknown as JWTPayload), sign({ ...payload, sid: 'not-a-uuid' }),
      sign({ ...payload, exp: 'soon' } as unknown as JWTPayload), sign({ ...payload, iat: epoch + 1 }),
    ]).then(all => all.map(value => `Bearer ${value}`)),
  ]) assert.equal(await tokens.verify(credential), null);
});

test('CharacterClient keeps selection through renewal and discards responses across account changes', async t => {
  const issuer = createAccessTokens(config);
  const firstAccount = randomUUID();
  const secondAccount = randomUUID();
  const sessions = new Map([[firstAccount, randomUUID()], [secondAccount, randomUUID()]]);
  const expiresAt = new Date(Date.now() + 60_000);
  let activeAccount = firstAccount;
  let startRoster!: () => void;
  let completeRoster!: (response: Response) => void;
  const rosterStarted = new Promise<void>(resolve => { startRoster = resolve; });
  const rosterResponse = new Promise<Response>(resolve => { completeRoster = resolve; });
  t.mock.method(globalThis, 'fetch', async (url: unknown) => {
    if (url === '/api/auth/login' || url === '/api/auth/refresh') {
      return Response.json(await issuer.issue(activeAccount, sessions.get(activeAccount)!, expiresAt));
    }
    if (url === '/api/auth/logout') return new Response(null, { status: 204 });
    assert.equal(url, '/api/characters');
    startRoster();
    return rosterResponse;
  });

  const auth = new AuthClient();
  const characters = new CharacterClient(auth);
  await auth.login('first', 'fixture');
  const characterId = randomUUID();
  characters.select(characterId);
  await auth.refresh();
  assert.equal(characters.selectedId, characterId);

  const pending = characters.list();
  await rosterStarted;
  activeAccount = secondAccount;
  await auth.refresh();
  assert.equal(characters.selectedId, undefined);
  completeRoster(Response.json([{ id: characterId }]));
  await assert.rejects(pending, LoginRequired);

  characters.select(randomUUID());
  await auth.logout();
  assert.equal(characters.selectedId, undefined);
});
