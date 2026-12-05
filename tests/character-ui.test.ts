import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { checkCharacterName, type CharacterDetails, type CharacterRoster } from '../src/shared/characters.ts';
import { Application, type ScreenModel } from '../src/client/ui/Application.ts';
import { CharacterFlow, type CharacterApi } from '../src/client/ui/CharacterFlow.ts';
import { characterAttributes } from '../src/client/ui/characterPresentation.ts';
import { CharacterClient, CharacterRequestError } from '../src/client/network/CharacterClient.ts';
import { AuthClient, LoginRequired } from '../src/client/network/AuthClient.ts';

const records: CharacterDetails[] = ['Kiếm Vân', 'Bạch Tuyết', 'Thanh Lam'].map((name, index) => ({
  id: 'a0000000-0000-4000-8000-00000000000' + index, name, classId: 41, realmId: 51, realmStage: 1,
  level: 1, experience: '9007199254740993',
  stats: { baseHp: 100, baseMp: 100, baseAttack: 10, baseDefense: 5,
    criticalRate: '0.125', criticalDamage: '1.500', moveSpeed: 350 },
}));
const [a, b, c] = records;
const sword = { id: 41, code: 'SWORD_CULTIVATOR', name: 'Kiếm Tu', description: null, creationAvailable: true };
const spell = { ...sword, id: 76, code: 'SPELL_CULTIVATOR', name: 'Pháp Tu', creationAvailable: false };
const realm = { id: 51, code: 'QI_REFINING', name: 'Luyện Khí', rank: 1, maxStage: 9 };
const account = { accountId: 'owner-one', username: 'owner1', expiresAt: new Date(Date.now() + 60_000).toISOString() };

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((accept, refuse) => { resolve = accept; reject = refuse; });
  return { promise, resolve, reject };
}

const turn = () => new Promise<void>(resolve => setImmediate(resolve));
function api(overrides: Partial<CharacterApi> = {}): CharacterApi {
  return {
    roster: async () => ({ characters: [], quota: 3 }),
    classes: async () => [spell, sword],
    realms: async () => [realm],
    details: async id => records.find(record => record.id === id)!,
    create: async () => a,
    ...overrides,
  };
}

function fixture(t: TestContext, overrides: Partial<CharacterApi> = {}) {
  const changed = t.mock.fn();
  const rejected = t.mock.fn();
  const flow = new CharacterFlow(api(overrides), changed, rejected);
  t.after(() => flow.reset());
  return { flow, changed, rejected };
}

test('character flow starts with loading, distinguishes empty from failed, and caches catalog between valid screens', async t => {
  const waiting = deferred<CharacterRoster>();
  const list = t.mock.fn(async (): Promise<CharacterRoster> => ({ characters: [], quota: 3 }));
  list.mock.mockImplementationOnce(() => waiting.promise);
  const classes = t.mock.fn(async () => [spell, sword]);
  const realms = t.mock.fn(async () => [realm]);
  const { flow } = fixture(t, { roster: list, classes, realms });
  const loading = flow.start(account.accountId);
  assert.equal(flow.model.screen, 'CHARACTER_LOADING');
  assert.equal(flow.model.pending, true);
  assert.deepEqual({ roster: flow.model.roster }, { roster: undefined });
  flow.openCreation();
  assert.equal(flow.model.screen, 'CHARACTER_LOADING');
  waiting.reject(new CharacterRequestError(503, 'DATABASE_UNAVAILABLE'));
  await loading;
  assert.equal(flow.model.pending, false);
  assert.deepEqual({ roster: flow.model.roster }, { roster: undefined });
  assert.match(flow.model.error!, /gián đoạn/);
  await flow.reload();
  assert.deepEqual(flow.model.roster, { characters: [], quota: 3 });
  flow.openCreation();
  assert.equal(flow.model.screen, 'CHARACTER_CREATE');
  assert.deepEqual(flow.model.classes, [spell, sword]);
  assert.deepEqual(flow.model.realms, [realm]);
  flow.closeCreation();
  await flow.reload();
  assert.equal(classes.mock.callCount(), 1);
  assert.equal(realms.mock.callCount(), 1);
  assert.equal(list.mock.callCount(), 3);
});

test('name validation uses the exact NFC and Unicode server policy and ignores raw UTF-16 length', () => {
  assert.deepEqual(checkCharacterName("  Kiếm   Vân ".normalize('NFD')), { name: 'Kiếm Vân', length: 8, valid: true });
  assert(checkCharacterName("Đệ Tử-7 O'Lan").valid);
  assert(checkCharacterName('𐐀'.repeat(32)).valid);
  assert(!checkCharacterName('𐐀'.repeat(33)).valid);
  for (const invalid of ['Án', '<b>Tên</b>', '9 Tên', 'Tê_n', "Ngọc--Lan", 'Tên\tHọ', 'Tên\ud800']) {
    assert.equal(checkCharacterName(invalid).valid, false, invalid);
  }
});

test('detail selection uses UUID, serializes rapid changes, hides stale responses, and preserves precision', async t => {
  const first = deferred<CharacterDetails>();
  const details = t.mock.fn(async (id: string) => records.find(item => item.id === id)!);
  details.mock.mockImplementationOnce(() => first.promise);
  const { flow } = fixture(t, { roster: async () => ({ characters: records }), details });
  await flow.start(account.accountId);
  assert.equal(flow.select('not-owned'), undefined);
  const pending = flow.select(a.id);
  assert.equal(flow.select(a.id), undefined);
  flow.select(b.id);
  flow.select(c.id);
  assert.equal(details.mock.callCount(), 1);
  assert.deepEqual({ detail: flow.model.detail }, { detail: undefined });
  first.resolve(a);
  await pending;
  assert.deepEqual(details.mock.calls.map(call => call.arguments[0]), [a.id, c.id]);
  assert.equal(flow.model.detail?.id, c.id);
  assert.deepEqual(flow.selection, { accountId: account.accountId, characterId: c.id });
  assert(characterAttributes(flow.model.detail!).some(([, value]) => value === '9007199254740993'));
  assert(characterAttributes(flow.model.detail!).some(([, value]) => value === '×1.500'));
});

test('a missing or mismatched detail clears verified selection and 404 removes the stale roster entry', async t => {
  const details = t.mock.fn(async () => b);
  details.mock.mockImplementationOnce(async () => { throw new CharacterRequestError(404, 'CHARACTER_NOT_FOUND'); }, 1);
  const { flow } = fixture(t, { roster: async () => ({ characters: [a, b] }), details });
  await flow.start(account.accountId);
  await flow.select(a.id);
  assert.equal(flow.selection, undefined);
  assert.equal(flow.model.selectedId, undefined);
  await flow.select(a.id);
  assert.deepEqual(flow.model.roster?.characters, [b]);
  assert.match(flow.model.detailError!, /không còn khả dụng/);
});

test('creation requires a real available class and valid name, coalesces submits and verifies a new ID after roster reload', async t => {
  const saving = deferred<CharacterDetails>();
  const create = t.mock.fn((_name: string, _classId: number) => saving.promise);
  const list = t.mock.fn(async () => ({ characters: [a], quota: 3 }));
  list.mock.mockImplementationOnce(async () => ({ characters: [], quota: 3 }));
  const { flow } = fixture(t, { roster: list, create });
  await flow.start(account.accountId);
  flow.openCreation();
  await flow.create(a.name, spell.id);
  await flow.create(a.name, 1);
  await flow.create('<b>Tên</b>', sword.id);
  const pending = flow.create(a.name.normalize('NFD'), sword.id);
  await flow.create(a.name, sword.id);
  flow.closeCreation();
  assert.equal(flow.model.creation, 'pending');
  assert.equal(create.mock.callCount(), 1);
  assert.deepEqual(create.mock.calls[0].arguments.slice(0, 2), [a.name, sword.id]);
  assert.equal(flow.selection, undefined);
  saving.resolve(a);
  await pending;
  await turn();
  assert.equal(list.mock.callCount(), 2);
  assert.equal(flow.model.screen, 'CHARACTER_SELECT');
  assert.equal(flow.model.notice, 'Đã tạo nhân vật.');
  assert.deepEqual(flow.selection, { accountId: account.accountId, characterId: a.id });
});

test('name conflict, server quota, profile unavailable and Retry-After remain distinct', async t => {
  const list = t.mock.fn(async () => ({ characters: [a], quota: 1 }));
  list.mock.mockImplementationOnce(async () => ({ characters: [], quota: 1 }));
  const create = t.mock.fn(async () => a);
  for (const [index, error] of [
    new CharacterRequestError(409, 'CHARACTER_NAME_CONFLICT'), new CharacterRequestError(503, 'CHARACTER_PROFILE_DISABLED'),
    new CharacterRequestError(409, 'CHARACTER_QUOTA'),
  ].entries()) create.mock.mockImplementationOnce(async () => { throw error; }, index);
  const { flow } = fixture(t, { roster: list, create });
  await flow.start(account.accountId);
  flow.openCreation();
  await flow.create(a.name, sword.id);
  assert.match(flow.model.error!, /đã được sử dụng/);
  assert.equal(flow.model.creation, 'idle');
  await flow.create(a.name, sword.id);
  assert.match(flow.model.error!, /đang tắt/);
  await flow.create(a.name, sword.id);
  assert.equal(flow.model.screen, 'CHARACTER_SELECT');
  assert.match(flow.model.notice!, /đã đạt giới hạn/);
  flow.openCreation();
  await flow.create(a.name, sword.id);
  assert.equal(create.mock.callCount(), 3);
});

test('mutation cooldown survives navigation and a manually refreshed roster', async t => {
  const deadline = Date.now() + 60_000;
  const create = t.mock.fn(async () => { throw new CharacterRequestError(429, 'RATE_LIMITED', deadline); });
  const { flow } = fixture(t, { create });
  await flow.start(account.accountId);
  flow.openCreation();
  await flow.create(a.name, sword.id);
  flow.closeCreation();
  await flow.reload();
  flow.openCreation();
  assert.equal(flow.model.retryAt, deadline);
  await flow.create(a.name, sword.id);
  assert.equal(create.mock.callCount(), 1);
});

test('uncertain POST never repeats automatically and blocks further creation until roster reconciliation', async t => {
  const list = t.mock.fn(async () => ({ characters: [a], quota: 3 }));
  list.mock.mockImplementationOnce(async () => ({ characters: [], quota: 3 }), 0);
  list.mock.mockImplementationOnce(async () => { throw new CharacterRequestError(0, 'NETWORK_FAILURE'); }, 1);
  const create = t.mock.fn(async () => { throw new CharacterRequestError(0, 'REQUEST_TIMEOUT'); });
  const { flow } = fixture(t, { roster: list, create });
  await flow.start(account.accountId);
  flow.openCreation();
  await flow.create(a.name, sword.id);
  assert.equal(flow.model.creation, 'reconcile');
  await flow.create(a.name, sword.id);
  assert.equal(create.mock.callCount(), 1);
  assert.equal(list.mock.callCount(), 1);
  await flow.reload();
  assert.deepEqual({ roster: flow.model.roster }, { roster: undefined });
  await flow.reload();
  assert.deepEqual(flow.model.roster?.characters, [a]);
  assert.equal(flow.selection, undefined);
  assert.equal(create.mock.callCount(), 1);
});

test('successful creation keeps the new ID through a failed reconciliation read', async t => {
  const list = t.mock.fn(async () => ({ characters: [a], quota: 3 }));
  list.mock.mockImplementationOnce(async () => ({ characters: [], quota: 3 }), 0);
  list.mock.mockImplementationOnce(async () => { throw new CharacterRequestError(503, 'DB_BUSY'); }, 1);
  const { flow } = fixture(t, { roster: list });
  await flow.start(account.accountId);
  flow.openCreation();
  await flow.create(a.name, sword.id);
  assert.deepEqual({ roster: flow.model.roster }, { roster: undefined });
  await flow.reload();
  await turn();
  assert.deepEqual(flow.selection, { accountId: account.accountId, characterId: a.id });
});

function appFixture(t: TestContext, apiOverrides: Partial<CharacterApi>) {
  let identityListener = () => {};
  const session = t.mock.fn(async () => account);
  const logout = t.mock.fn(async () => {});
  const auth = {
    session, logout, clearAccess: t.mock.fn(),
    login: async () => 'fixture', register: async () => {},
    onIdentityChange(listener: () => void) { identityListener = listener; return () => { identityListener = () => {}; }; },
  };
  const app = new Application(auth, api(apiOverrides));
  let model: ScreenModel;
  app.subscribe(value => { model = value; });
  t.after(() => app.dispose());
  return { app, auth, model: () => model!, identityChange: () => identityListener() };
}

test('logout during roster load aborts that read and no late result reopens account state', async t => {
  const waiting = deferred<CharacterRoster>();
  let signal: AbortSignal | undefined;
  const { app, model } = appFixture(t, { roster: current => { signal = current; return waiting.promise; } });
  await app.start();
  assert.equal(model().screen, 'CHARACTER_LOADING');
  await app.logout();
  assert(signal?.aborted);
  waiting.resolve({ characters: [a] });
  await turn();
  assert.equal(model().screen, 'WELCOME');
  assert.equal(model().characters, undefined);
});

test('logout during creation and account changes fence new IDs and expired access clears details', async t => {
  const saving = deferred<CharacterDetails>();
  let signal: AbortSignal | undefined;
  const { app, auth, model, identityChange } = appFixture(t, {
    roster: async () => ({ characters: [b] }),
    create: (_name, _classId, current) => { signal = current; return saving.promise; },
  });
  await app.start();
  await turn();
  app.characters!.openCreation();
  const pending = app.characters!.create(a.name, sword.id);
  await app.logout();
  assert(signal?.aborted);
  saving.resolve(a);
  await pending;
  assert.equal(model().characters, undefined);
  auth.session.mock.mockImplementation(async () => ({ ...account, accountId: 'owner-two' }));
  app.navigate('LOGIN');
  await app.login('owner2', 'fifteen-character-password');
  await turn();
  await app.characters!.select(b.id);
  assert.equal(app.characters!.selection?.accountId, 'owner-two');
  identityChange();
  assert.equal(model().screen, 'SESSION_EXPIRED');
  assert.equal(app.characters!.selection, undefined);
});

test('a terminal character 401 routes to expired, while logout network failure reports local-only', async t => {
  const denied = appFixture(t, { roster: async () => { throw new LoginRequired(); } });
  await denied.app.start();
  await turn();
  assert.equal(denied.model().screen, 'SESSION_EXPIRED');
  assert.equal(denied.model().characters, undefined);
  const unavailable = appFixture(t, {});
  await unavailable.app.start();
  unavailable.auth.logout.mock.mockImplementation(async () => { throw new CharacterRequestError(0, 'NETWORK_FAILURE'); });
  await unavailable.app.logout();
  assert.match(unavailable.model().error!, /Chưa xác nhận/);
  assert.equal(unavailable.model().characters, undefined);
});

test('CharacterClient retries only a protected read once after 401, preserves Retry-After and sends only permitted POST fields', async t => {
  const accountToken = 'a.' + Buffer.from(JSON.stringify({ sub: 'owner', sid: 'session' })).toString('base64url') + '.c';
  const calls: [string, RequestInit | undefined][] = [];
  let next = 401;
  const mocked = t.mock.method(globalThis, 'fetch', async (url: string, options?: RequestInit) => {
    calls.push([url, options]);
    if (url.startsWith('/api/auth/')) return Response.json({ accessToken: accountToken, expiresIn: 60 });
    const status = next;
    next = 200;
    return status === 200 ? Response.json([], { headers: { 'Character-Quota': '3' } })
      : Response.json({ error: status === 401 ? 'UNAUTHORIZED' : 'RATE_LIMITED' },
        { status, headers: { 'Retry-After': '15' } });
  });
  const auth = new AuthClient();
  const client = new CharacterClient(auth);
  await auth.login('owner', 'fixture');
  assert.deepEqual(await client.roster(), { characters: [], quota: 3 });
  next = 401;
  await assert.rejects(client.create(a.name, sword.id), LoginRequired);
  next = 429;
  await assert.rejects(client.create(a.name, sword.id), (error: unknown) =>
    error instanceof CharacterRequestError && error.status === 429 && (error.retryAt ?? 0) > Date.now());
  const posts = calls.filter(([url, options]) => url === '/api/characters' && options?.method === 'POST');
  assert.equal(posts.length, 2);
  assert.deepEqual(JSON.parse(String(posts[0][1]?.body)), { name: a.name, classId: sword.id });
  assert.equal(calls.filter(([url]) => url === '/api/auth/refresh').length, 1);
  assert(mocked.mock.callCount() > 0);
});

test('logout cannot revoke a different session acquired by a character read already refreshing', async t => {
  const token = (sub: string, sid: string) => 'a.' + Buffer.from(JSON.stringify({ sub, sid })).toString('base64url') + '.c';
  const issued = deferred<Response>();
  const started = deferred<void>();
  const request = t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url === '/api/auth/login') return Response.json({ accessToken: token('owner-one', 'first'), expiresIn: 60 });
    if (url === '/api/auth/refresh') {
      started.resolve();
      return issued.promise;
    }
    if (url === '/api/characters') return Response.json({ error: 'UNAUTHORIZED' }, { status: 401 });
    throw new Error('Unexpected credential mutation');
  });
  const auth = new AuthClient();
  const client = new CharacterClient(auth);
  await auth.login('owner1', 'fixture');
  const roster = client.roster();
  await started.promise;
  const logout = auth.logout();
  issued.resolve(Response.json({ accessToken: token('owner-two', 'second'), expiresIn: 60 }));
  await Promise.all([assert.rejects(roster, LoginRequired), assert.rejects(logout, LoginRequired)]);
  assert.deepEqual(request.mock.calls.map(call => call.arguments[0]),
    ['/api/auth/login', '/api/characters', '/api/auth/refresh']);
});
