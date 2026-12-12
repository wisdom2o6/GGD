import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Application, canTransition, type ScreenModel } from '../src/client/ui/Application.ts';
import { authFeedback, validateLogin, validateRegistration } from '../src/client/ui/authFeedback.ts';
import { gameplayRoute } from '../src/client/ui/routes.ts';
import { AuthClient, AuthRequestError, AuthTemporarilyUnavailable, LoginRequired } from '../src/client/network/AuthClient.ts';

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((accept, refuse) => { resolve = accept; reject = refuse; });
  return { promise, resolve, reject };
}

const password = ' ' + '🦊'.repeat(14);
const fields = { username: 'Aether_42', email: 'aether42@example.test', password, confirmPassword: password };
const session = { accountId: 'fixture-account', username: 'aether_42', expiresAt: new Date(Date.now() + 60_000).toISOString() };

function fixture(t: TestContext, overrides = {}) {
  const auth = {
    login: async () => 'fixture',
    session: async () => session,
    register: async () => {},
    logout: async () => {},
    clearAccess: () => {},
    ...overrides,
  };
  const app = new Application(auth);
  const history: ScreenModel[] = [];
  app.subscribe(model => history.push(model));
  t.after(() => app.dispose());
  return { app, history, model: () => history.at(-1)! };
}

test('auth screens reject invalid transitions and route offline, guest and character harness explicitly', () => {
  assert(canTransition('REGISTER', 'LOGIN'));
  assert(!canTransition('REGISTER', 'AUTHENTICATED_LOBBY'));
  assert(!canTransition('WELCOME', 'AUTHENTICATED_LOBBY'));
  assert(!canTransition('AUTHENTICATED_LOBBY', 'LOGIN'));
  assert.equal(gameplayRoute('', true, true), undefined);
  assert.equal(gameplayRoute('', false, true), undefined);
  assert.equal(gameplayRoute('?mode=guest', true, true), undefined);
  assert.equal(gameplayRoute('?mode=guest', false, true), 'guest');
  assert.equal(gameplayRoute('?characterDev=1', true, true), 'characterDev');
  assert.equal(gameplayRoute('?characterDev=1', true, false), undefined);
  assert.equal(gameplayRoute('?mode=offline&characterDev=1', true, true), 'offline');
});

test('login and registration use the server format and exact Unicode code points and confirmation', () => {
  assert.deepEqual(validateLogin(fields.username, password), { identifier: '', password: '' });
  assert(!validateLogin(fields.email, '🦊'.repeat(128)).password);
  assert(validateLogin('a@example', '🦊'.repeat(14)).password);
  assert(validateLogin('a@example', password).identifier);
  assert(validateLogin(fields.email, '🦊'.repeat(129)).password);
  assert(validateLogin(fields.email, '🦊'.repeat(15) + '\ud800').password);
  assert(Object.values(validateRegistration(fields)).every(value => value === ''));
  assert(validateRegistration({ ...fields, confirmPassword: password.trim() }).confirmPassword);
  assert(validateRegistration({ ...fields, password: 'é'.repeat(15), confirmPassword: 'e\u0301'.repeat(15) }).confirmPassword);
  assert(validateRegistration({ ...fields, username: 'tiếng Việt', email: 'test..a@example.test' }).username);
  assert(validateRegistration({ ...fields, email: 'test..a@example.test' }).email);
});

test('bootstrap runs once and restores a safe identity; actions are blocked during confirmed logout', async t => {
  const restoring = deferred<typeof session>();
  const logout = deferred<void>();
  const getSession = t.mock.fn(() => restoring.promise);
  const { app, model } = fixture(t, { session: getSession, logout: () => logout.promise });
  const starting = app.start();
  assert.equal(app.start(), undefined);
  assert.equal(getSession.mock.callCount(), 1);
  assert.equal(app.navigate('LOGIN'), false);
  restoring.resolve(session);
  await starting;
  assert.equal(model().screen, 'AUTHENTICATED_LOBBY');
  assert.equal(model().account?.username, fields.username.toLowerCase());
  const leaving = app.logout();
  assert.equal(app.navigate('WELCOME'), false);
  assert.equal(app.logout(), undefined);
  assert.equal(model().pending, true);
  logout.resolve();
  await leaving;
  assert.equal(model().screen, 'WELCOME');
  assert.equal(model().account, undefined);
  assert.equal(model().notice, 'Đã đăng xuất.');
});

test('missing and transient bootstrap results differ, with explicit retry after transient failure', async t => {
  const missing = fixture(t, { session: async () => { throw new LoginRequired(); } });
  await missing.app.start();
  assert.equal(missing.model().retrySession, false);
  assert.equal(missing.model().error, undefined);
  const backend = t.mock.fn(async () => session);
  backend.mock.mockImplementationOnce(async () => { throw new AuthTemporarilyUnavailable('DATABASE_UNAVAILABLE'); });
  const unavailable = fixture(t, { session: backend });
  await unavailable.app.start();
  assert.equal(unavailable.model().retrySession, true);
  assert.match(unavailable.model().error!, /gián đoạn/);
  await unavailable.app.restore();
  assert.equal(unavailable.model().screen, 'AUTHENTICATED_LOBBY');
  assert.equal(backend.mock.callCount(), 2);
});

test('login blocks duplicate and invalid submissions and navigates to lobby on success only', async t => {
  const login = deferred<string>();
  const api = t.mock.fn((_identifier: string, _password: string) => login.promise);
  const getSession = t.mock.fn(async () => session);
  getSession.mock.mockImplementationOnce(async () => { throw new LoginRequired(); });
  const { app, model } = fixture(t, { login: api, session: getSession });
  await app.start();
  assert(app.navigate('LOGIN'));
  assert.equal(app.login('', password), undefined);
  const pending = app.login(fields.email, password);
  assert.equal(app.login(fields.email, password), undefined);
  assert.equal(api.mock.callCount(), 1);
  assert.deepEqual(api.mock.calls[0].arguments, [fields.email, password]);
  login.resolve('fixture');
  await pending;
  assert.equal(model().screen, 'AUTHENTICATED_LOBBY');
});

test('registration success returns to login without fetching a session, conflict and Retry-After are safe', async t => {
  const getSession = t.mock.fn(async () => { throw new LoginRequired(); });
  const register = t.mock.fn(async () => {});
  register.mock.mockImplementationOnce(async () => { throw new AuthRequestError('ACCOUNT_CONFLICT'); }, 0);
  register.mock.mockImplementationOnce(async () => {
    throw new AuthTemporarilyUnavailable('RATE_LIMITED', Date.now() + 30_000);
  }, 2);
  const { app, model } = fixture(t, { register, session: getSession,
    login: async () => { throw new LoginRequired('INVALID_CREDENTIALS'); } });
  await app.start();
  assert(app.navigate('REGISTER'));
  await app.register(fields);
  assert.match(model().error!, /không thể tạo tài khoản với thông tin đã nhập/i);
  await app.register(fields);
  assert.equal(model().screen, 'LOGIN');
  assert.match(model().notice!, /đã tạo tài khoản/i);
  assert.equal(getSession.mock.callCount(), 1);
  await app.login(fields.username, password);
  assert.match(model().error!, /mật khẩu không đúng/);
  assert(app.navigate('REGISTER'));
  await app.register(fields);
  assert(model().retryAt);
  assert(app.navigate('WELCOME'));
  assert(app.navigate('REGISTER'));
  assert.equal(app.register(fields), undefined);
  assert.equal(register.mock.callCount(), 3);
  assert.doesNotMatch(authFeedback(new AuthRequestError('<img onerror=secret>')).message, /secret|img/);
  assert.doesNotMatch(authFeedback(new AuthRequestError('constructor')).message, /constructor/);
});

test('stale login and registration responses cannot navigate or reopen a session', async t => {
  const login = deferred<string>();
  const registration = deferred<void>();
  const clearAccess = t.mock.fn();
  const logout = t.mock.fn(async () => {});
  const getSession = t.mock.fn(async () => { throw new LoginRequired(); });
  const { app, model } = fixture(t, { login: () => login.promise, logout, clearAccess,
    register: () => registration.promise, session: getSession });
  await app.start();
  app.navigate('REGISTER');
  const registering = app.register(fields);
  app.navigate('LOGIN');
  registration.resolve();
  await registering;
  assert.equal(model().screen, 'LOGIN');
  assert.equal(model().notice, undefined);
  const signingIn = app.login(fields.username, password);
  app.navigate('WELCOME');
  login.resolve('fixture');
  await signingIn;
  assert.equal(model().screen, 'WELCOME');
  assert.equal(getSession.mock.callCount(), 1);
  assert.equal(logout.mock.callCount(), 1);
  app.dispose();
  app.dispose();
  assert.equal(clearAccess.mock.callCount(), 1);
  assert.equal(app.navigate('LOGIN'), false);
});

test('login with a transient identity lookup offers restore without revoking the just-issued session', async t => {
  const getSession = t.mock.fn(async () => session);
  getSession.mock.mockImplementationOnce(async () => { throw new LoginRequired(); }, 0);
  getSession.mock.mockImplementationOnce(async () => { throw new AuthTemporarilyUnavailable(); }, 1);
  const logout = t.mock.fn(async () => {});
  const { app, model } = fixture(t, { session: getSession, logout });
  await app.start();
  app.navigate('LOGIN');
  await app.login(fields.username, password);
  assert.equal(model().screen, 'WELCOME');
  assert(model().retrySession);
  assert.equal(logout.mock.callCount(), 0);
  await app.restore();
  assert.equal(model().screen, 'AUTHENTICATED_LOBBY');
});

test('local logout clears memory with an unconfirmed notice and ignores disposed completion', async t => {
  const rejecting = deferred<void>();
  const clearAccess = t.mock.fn();
  const { app, model } = fixture(t, { logout: () => rejecting.promise, clearAccess });
  await app.start();
  const leaving = app.logout();
  rejecting.reject(new AuthTemporarilyUnavailable('NETWORK_FAILURE'));
  await leaving;
  assert.equal(clearAccess.mock.callCount(), 1);
  assert.match(model().error!, /Chưa xác nhận/);
  assert.equal(model().account, undefined);
  const late = deferred<void>();
  const disposed = fixture(t, { logout: () => late.promise });
  await disposed.app.start();
  const pending = disposed.app.logout();
  const updates = disposed.history.length;
  disposed.app.dispose();
  late.resolve();
  await pending;
  assert.equal(disposed.history.length, updates);
});

test('expired lobby session clears identity and disabled-auth welcome makes no auth work', async t => {
  const clearAccess = t.mock.fn();
  const { app, model } = fixture(t, { clearAccess, session: async () => ({ ...session, expiresAt: new Date(0).toISOString() }) });
  await app.start();
  app.expireSession();
  assert.equal(model().screen, 'SESSION_EXPIRED');
  assert.equal(model().account, undefined);
  assert.equal(clearAccess.mock.callCount(), 1);
  const guest = new Application();
  let last: ScreenModel | undefined;
  guest.subscribe(model => { last = model; });
  await guest.start();
  assert.equal(last?.screen, 'WELCOME');
  assert.equal(guest.navigate('LOGIN'), false);
  guest.dispose();
});

test('AuthClient coalesces refresh, fences stale identity and preserves safe HTTP error metadata', async t => {
  const auth = new AuthClient();
  const token = 'a.' + Buffer.from(JSON.stringify({ sub: session.accountId, sid: 'fixture-session' })).toString('base64url') + '.c';
  const response = () => Response.json({ accessToken: token, expiresIn: 30 });
  const refreshResponse = deferred<Response>();
  const api = t.mock.method(globalThis, 'fetch', () => refreshResponse.promise);
  const first = auth.refresh();
  assert.equal(auth.refresh(), first);
  refreshResponse.resolve(response());
  assert.equal(await first, token);
  assert.equal(api.mock.callCount(), 1);
  api.mock.mockImplementation(async () => Response.json(session));
  assert.deepEqual(await auth.session(), session);
  const late = deferred<Response>();
  api.mock.mockImplementation(() => late.promise);
  const lookup = auth.session();
  await new Promise(setImmediate);
  auth.clearAccess();
  late.resolve(Response.json(session));
  await assert.rejects(lookup, LoginRequired);
  api.mock.mockImplementation(async () => Response.json({ error: 'RATE_LIMITED' },
    { status: 429, headers: { 'Retry-After': '15' } }));
  await assert.rejects(auth.register(fields), (error: unknown) => error instanceof AuthTemporarilyUnavailable &&
    error.code === 'RATE_LIMITED' && (error.retryAt ?? 0) > Date.now());
  api.mock.mockImplementation(async () => { throw new TypeError('private internal detail'); });
  await assert.rejects(auth.refresh(), (error: unknown) => error instanceof AuthRequestError &&
    error.code === 'NETWORK_FAILURE' && !error.message.includes('private'));
});

test('logout with near-expiry access refreshes once and refuses to revoke a different cookie session', async t => {
  const auth = new AuthClient();
  const signed = (sid: string) => 'a.' + Buffer.from(JSON.stringify({ sub: session.accountId, sid })).toString('base64url') + '.c';
  const calls: string[] = [];
  let refreshSession = 'other-session';
  const fetch = t.mock.method(globalThis, 'fetch', async (url: string | URL | Request, request?: RequestInit) => {
    calls.push(String(url));
    if (String(url).endsWith('/logout')) {
      assert.equal(new Headers(request?.headers).get('Authorization'), 'Bearer ' + signed('login-session'));
      return new Response(null, { status: 204 });
    }
    const sid = String(url).endsWith('/login') ? 'login-session' : refreshSession;
    return Response.json({ accessToken: signed(sid), expiresIn: 1 });
  });
  await auth.login(fields.username, password);
  await assert.rejects(auth.logout(), LoginRequired);
  assert.deepEqual(calls, ['/api/auth/login', '/api/auth/refresh']);
  refreshSession = 'login-session';
  await auth.logout();
  assert.deepEqual(calls.slice(2), ['/api/auth/refresh', '/api/auth/logout']);
  assert.equal(fetch.mock.callCount(), 4);
});
