import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Application, type ScreenModel } from '../src/client/ui/Application.ts';
import { WorldFlow, type StartWorld, type WorldEntry } from '../src/client/ui/WorldFlow.ts';
import type { ConnectionEvent } from '../src/client/network/connectionEvents.ts';
import type { CharacterDetails } from '../src/shared/characters.ts';

const entry: WorldEntry = { accountId: 'account1', accountGeneration: 4,
  characterId: 'a0000000-0000-4000-8000-000000000000', name: 'Kiếm Vân' };
const owned: CharacterDetails = { id: entry.characterId, name: entry.name, classId: 2, realmId: 3, realmStage: 1,
  level: 1, experience: '0', stats: { baseHp:100, baseMp:100, baseAttack:10, baseDefense:5,
    criticalRate:'0', criticalDamage:'1.5', moveSpeed:350 } };
const session = { accountId: entry.accountId, username: 'fixture', expiresAt: new Date(Date.now() + 120_000).toISOString() };

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>(accept => { resolve = accept; });
  return { promise, resolve };
}

function runtime(t: TestContext) {
  const stop = t.mock.fn();
  const setMenu = t.mock.fn((_open: boolean) => {});
  const calls: { entry: WorldEntry; signal: AbortSignal; report: (event: ConnectionEvent) => void }[] = [];
  const launch: StartWorld = async (entry, signal, report) => {
    calls.push({ entry, signal, report });
    return { stop, setMenu };
  };
  return { launch, calls, stop, setMenu, report: (event: ConnectionEvent) => calls.at(-1)!.report(event) };
}

async function appFixture(t: TestContext, launch: StartWorld) {
  const load = t.mock.fn(async () => ({ characters: [owned], quota: 3 }));
  const logout = t.mock.fn(async () => {});
  const clear = t.mock.fn();
  let identityChange = () => {};
  const app = new Application({
    register: async () => {}, login: async () => 'fixture', session: async () => session, logout, clearAccess: clear,
    identityGeneration: entry.accountGeneration,
    onIdentityChange(listener) { identityChange = listener; return () => { identityChange = () => {}; }; },
  }, {
    roster: load, classes: async () => [], realms: async () => [], details: async () => owned, create: async () => owned,
  }, launch);
  let latest: ScreenModel;
  app.subscribe(model => { latest = model; });
  t.after(() => app.dispose());
  await app.start();
  await new Promise<void>(resolve => setImmediate(resolve));
  return { app, load, clear, logout, model: () => latest!, changed: () => identityChange() };
}

test('Enter World requires verified owned details and captures ID and identity generation once', async t => {
  const service = runtime(t);
  const { app, model } = await appFixture(t, service.launch);
  assert.equal(app.enterWorld(), undefined);
  const details = app.characters!.select(owned.id);
  assert.equal(app.enterWorld(), undefined);
  await details;
  const first = app.enterWorld();
  await app.enterWorld();
  await first;
  assert.equal(service.calls.length, 1);
  assert.deepEqual(service.calls[0].entry, entry);
  assert.equal(model().screen, 'WORLD_LOADING');
  assert.match(model().world!.status, /tài nguyên/);
  for (const [phase, pattern] of [
    ['connecting', /kết nối/], ['authenticating', /xác thực/], ['joining', /nạp nhân vật/], ['synchronizing', /đồng bộ/],
  ] as const) {
    service.report({ phase });
    assert.match(model().world!.status, pattern);
    assert.equal(model().screen, 'WORLD_LOADING');
  }
  service.report({ phase: 'ready', admission: 'fresh' });
  assert.equal(model().screen, 'IN_WORLD');
  assert.equal(model().world!.admission, 'fresh');
});

test('cancel and logout during lazy-load discard late runtimes and stale readiness', async t => {
  const first = deferred<Awaited<ReturnType<StartWorld>>>();
  const calls: ((event: ConnectionEvent) => void)[] = [];
  const stopped = t.mock.fn();
  const launch: StartWorld = (_, __, report) => { calls.push(report); return first.promise; };
  const { app, model, logout } = await appFixture(t, launch);
  await app.characters!.select(owned.id);
  const pending = app.enterWorld();
  app.leaveWorld();
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(model().screen, 'CHARACTER_SELECT');
  calls[0]({ phase: 'ready', admission: 'fresh' });
  assert.equal(model().screen, 'CHARACTER_SELECT');
  await app.characters!.select(owned.id);
  const second = app.enterWorld();
  await app.logout();
  first.resolve({ stop: stopped, setMenu() {} });
  await Promise.all([pending, second]);
  for (const report of calls) report({ phase: 'ready' });
  assert.equal(logout.mock.callCount(), 1);
  assert.equal(model().screen, 'WELCOME');
  assert.equal(model().characters, undefined);
  assert.equal(stopped.mock.callCount(), 2);
});

test('menu closes on disconnect, resume switches admission, leave reloads roster and blocks stale callbacks', async t => {
  const service = runtime(t);
  const { app, model, load } = await appFixture(t, service.launch);
  await app.characters!.select(owned.id);
  await app.enterWorld();
  service.report({ phase: 'ready', admission: 'fresh' });
  app.world!.setMenu(true);
  assert.equal(model().world!.menu, true);
  assert.deepEqual(service.setMenu.mock.calls[0].arguments, [true]);
  service.report({ phase: 'retrying', reason: 'CHARACTER_SAVE_PENDING', delayMs: 2700 });
  assert.equal(model().screen, 'RECONNECTING');
  assert.match(model().world!.status, /lượt lưu/);
  assert.equal(model().world!.menu, false);
  service.report({ phase: 'ready', admission: 'resumed' });
  assert.equal(model().world!.admission, 'resumed');
  service.report({ phase: 'retrying', reason: '', delayMs: 1300 });
  app.leaveWorld();
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(load.mock.callCount(), 2);
  assert.equal(model().screen, 'CHARACTER_SELECT');
  await app.enterWorld();
  service.calls[0].report({ phase: 'failed', reason: 'CONTROLLER_EXISTS' });
  assert.equal(model().screen, 'WORLD_LOADING');
  assert(service.calls[0].signal.aborted);
  assert.equal(service.stop.mock.callCount(), 1);
});

test('failure and retry exhaustion sanitize notices and stop the runtime once', async t => {
  const service = runtime(t);
  const ended = t.mock.fn();
  const flow = new WorldFlow(service.launch, () => {}, ended);
  await flow.enter(entry);
  service.report({ phase: 'retrying', reason: 'CONTROLLER_EXISTS', delayMs: 3000 });
  assert.match(flow.model!.status, /tài khoản đang có/i);
  service.report({ phase: 'failed', reason: '<b>internal</b>', exhausted: true });
  assert.equal(flow.model!.screen, 'WORLD_FAILED');
  assert.match(flow.model!.status, /hết lượt/);
  assert.doesNotMatch(flow.model!.status, /internal/);
  flow.stop();
  flow.stop();
  assert.equal(service.stop.mock.callCount(), 1);
  assert.equal(ended.mock.callCount(), 0);
});

test('terminal revocation and account change dispose protected world state', async t => {
  const service = runtime(t);
  const { app, model, changed, clear } = await appFixture(t, service.launch);
  await app.characters!.select(owned.id);
  await app.enterWorld();
  service.report({ phase: 'unauthorized', reason: 'AUTH_REVOKED' });
  assert.equal(model().screen, 'SESSION_EXPIRED');
  assert.match(model().error!, /thu hồi/);
  assert.equal(model().characters, undefined);
  assert.equal(clear.mock.callCount(), 1);
  app.navigate('LOGIN');
  await app.login('fixture', 'long-fixture-password');
  await new Promise<void>(resolve => setImmediate(resolve));
  await app.characters!.select(owned.id);
  await app.enterWorld();
  changed();
  assert.equal(model().screen, 'SESSION_EXPIRED');
  assert(service.calls.at(-1)!.signal.aborted);
});

test('logout while reconnecting aborts immediately and preserves unconfirmed remote outcome', async t => {
  const service = runtime(t);
  const { app, model, logout } = await appFixture(t, service.launch);
  const response = deferred<void>();
  logout.mock.mockImplementation(() => response.promise);
  await app.characters!.select(owned.id);
  await app.enterWorld();
  service.report({ phase: 'ready', admission: 'fresh' });
  service.report({ phase: 'retrying', reason: '', delayMs: 1300 });
  const exiting = app.logout();
  assert(service.calls[0].signal.aborted);
  service.report({ phase: 'ready', admission: 'resumed' });
  assert.notEqual(model().screen, 'IN_WORLD');
  response.resolve();
  await exiting;
  assert.equal(model().screen, 'WELCOME');
});
