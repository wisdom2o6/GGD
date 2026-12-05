import assert from 'node:assert/strict';
import { fork, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtempDisposable, readFile, writeFile } from 'node:fs/promises';
import { createServer as tcpServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'vite';
import { readDatabaseConfig } from '../../src/server/db/config.ts';
import { createDatabase, schemaIdentifier } from '../../src/server/db/database.ts';
import { migrate } from '../../src/server/db/migrations.ts';

const output = resolve(process.argv[2] ?? 'benchmarks/results/phase36a/browser',
  new Date().toISOString().replace(/[:.]/g, '-'));
await mkdir(output, { recursive: true });
const config = readDatabaseConfig(process.env, true);
const schema = 'ggd_authui_' + randomUUID().replaceAll('-', '');
const admin = createDatabase(config);
const fixture = createDatabase(config, schema);
const profile = await mkdtempDisposable(join(tmpdir(), 'ggd-auth-ui-'));
const result = { database: new URL(config.connectionString).pathname.slice(1), verified: [], screenshots: [],
  viewports: [], expectedHttpErrors: [], consoleErrors: [], cleanup: {} };
let app;
let guest;
let backend;
let guestBackend;
let chrome;
let client;
let created = false;
let appOrigin;
const pending = new Map();
const network = new Map();
const browserErrors = [];
let sequence = 0;

async function until(read, label, timeout = 8000) {
  const deadline = performance.now() + timeout;
  do {
    const value = await read();
    if (value) return value;
    await delay(25);
  } while (performance.now() < deadline);
  throw Error('Timed out: ' + label);
}

function pass(label) {
  result.verified.push(label);
  console.log('PASS ' + label);
}

async function port() {
  const reservation = tcpServer();
  reservation.listen(0, '127.0.0.1');
  await once(reservation, 'listening');
  const selected = reservation.address().port;
  await new Promise((resolve, reject) => reservation.close(error => error ? reject(error) : resolve()));
  return selected;
}

async function vite(auth, backendPort) {
  process.env.VITE_WS_AUTH = String(auth);
  process.env.VITE_WS_URL = 'ws://127.0.0.1:' + backendPort;
  if (auth) process.env.VITE_WS_URL += '/play';
  const target = 'http://127.0.0.1:' + backendPort;
  const server = await createServer({ configFile: false, logLevel: 'silent',
    server: { host: '127.0.0.1', port: 0, hmr: false, proxy: { '/api': { target }, '/play': { target, ws: true } } } });
  await server.listen();
  return server;
}

function processFor(port, auth) {
  const child = fork(auth ? 'scripts/dev.mjs' : 'src/server/index.ts', auth ? ['--test-schema=' + schema] : [], {
    execArgv: [], silent: true, windowsHide: true,
    env: { ...process.env, WQL_SERVER_HOST: '127.0.0.1', WQL_SERVER_PORT: String(port), GAME_MODE: 'pvp',
      AUTH_ENABLED: String(auth), AUTH_ALLOWED_ORIGIN: appOrigin, AUTH_COOKIE_SECURE: 'false',
      JWT_SECRET: randomUUID() + randomUUID(), CHARACTER_PROFILE: 'development', ACCESS_TOKEN_TTL_SECONDS: '30',
      AUTH_LOGIN_IDENTIFIER_LIMIT: '3', AUTH_LOGIN_IP_LIMIT: '30', AUTH_REGISTER_IP_LIMIT: '5' },
  });
  let ready = false;
  let failure;
  child.on('error', error => { failure = error; });
  child.stdout.on('data', data => { if (data.toString().includes('Game server listening')) ready = true; });
  child.stderr.resume();
  return { child, ready: () => {
    if (failure || child.exitCode !== null) throw Error('Loopback backend failed to start');
    return ready;
  } };
}

async function stop(process) {
  if (!process || process.child.exitCode !== null || process.child.signalCode !== null || !process.child.pid) return;
  const child = process.child;
  const exited = once(child, 'exit');
  const deadline = setTimeout(() => child.kill(), 13_000);
  try {
    if (child.connected) child.disconnect();
    const [code] = await exited;
    assert.equal(code, 0);
  } finally { clearTimeout(deadline); }
}

function send(method, params = {}) {
  const id = ++sequence;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(Error('CDP timeout: ' + method)); }, 10_000);
    pending.set(id, response => {
      clearTimeout(timer);
      if (response.error) reject(Error('CDP failure: ' + method));
      else resolve(response.result);
    });
    client.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(expression) {
  const response = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (response.exceptionDetails) {
    if (/context|navigat/i.test(response.exceptionDetails.text)) return undefined;
    throw Error('Browser evaluation failed: ' + response.exceptionDetails.text);
  }
  return response.result.value;
}

const screen = expected => until(() => evaluate('document.querySelector(".app-shell")?.dataset.screen')
  .then(value => value === expected), expected);
const alert = async pattern => until(() => evaluate('document.querySelector(".feedback.error")?.textContent')
  .then(value => pattern.test(value ?? '')), 'localized feedback ' + pattern);
const click = (text, selector = 'button,a') => evaluate(`(() => {
  const button = [...document.querySelectorAll(${JSON.stringify(selector)})].find(el => el.textContent.trim() === ${JSON.stringify(text)});
  if (!button) throw Error('Missing UI action');
  button.click();
})()`);
const navigate = url => send('Page.navigate', { url });
async function size(width, height) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
}
async function screenshot(name) {
  const data = (await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })).data;
  await writeFile(join(output, name + '.png'), Buffer.from(data, 'base64'));
  result.screenshots.push(name + '.png');
}

async function fill(name, value) {
  await evaluate(`document.querySelector('[name="${name}"]').focus(); document.querySelector('[name="${name}"]').select()`);
  await send('Input.insertText', { text: value });
}
async function key(type, code, key) {
  const enter = code === 'Enter'
    ? { windowsVirtualKeyCode: 13, ...(type === 'keyDown' && { text: '\r', unmodifiedText: '\r' }) } : {};
  await send('Input.dispatchKeyEvent', { type, code, key, ...enter });
}
async function login(identifier, password) {
  await fill('identifier', identifier);
  await fill('password', password);
  await key('keyDown', 'Enter', 'Enter');
  await key('keyUp', 'Enter', 'Enter');
}

const checkQuiet = () => evaluate(`({
  sockets: phase36.sockets.length, gameplayListeners: phase36.gameplayListeners, draws: phase36.draws,
  canvas: !!document.querySelector('canvas'), characterRequests: phase36.requests.filter(p => p.startsWith('/api/characters')).length
})`);

async function prepareBrowser() {
  chrome = spawn(process.env.GGD_CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    ['--headless=new', '--remote-debugging-port=0', '--no-first-run', '--disable-background-timer-throttling',
      '--user-data-dir=' + profile.path, 'about:blank'], { stdio: 'ignore', windowsHide: true });
  let error;
  chrome.on('error', value => { error = value; });
  const debug = await until(() => {
    if (error) throw error;
    return readFile(join(profile.path, 'DevToolsActivePort'), 'utf8').catch(() => undefined);
  }, 'Chrome debugger');
  const address = 'http://127.0.0.1:' + debug.trim().split(/\r?\n/)[0];
  result.chrome = (await (await fetch(address + '/json/version')).json()).Browser;
  const tabs = await (await fetch(address + '/json/list')).json();
  client = new WebSocket(tabs.find(tab => tab.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { client.onopen = resolve; client.onerror = reject; });
  client.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) {
      const receive = pending.get(message.id);
      pending.delete(message.id);
      receive?.(message);
    } else if (message.method === 'Network.responseReceived') {
      const { response, requestId } = message.params;
      network.set(requestId, { path: new URL(response.url).pathname, status: response.status });
    } else if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') {
      const { networkRequestId, source } = message.params.entry;
      browserErrors.push({ networkRequestId, source });
    } else if (message.method === 'Runtime.exceptionThrown' ||
        (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error')) {
      browserErrors.push({ source: message.method });
    }
  };
  for (const domain of ['Page', 'Network', 'Log', 'Runtime']) await send(domain + '.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `{
    const phase36 = window.phase36 = { requests: [], sockets: [], protocols: [], gameplayListeners: 0, draws: 0, inputs: 0 };
    const request = window.fetch;
    window.fetch = function (url, ...args) {
      phase36.requests.push(new URL(url, location.href).pathname);
      return request.call(this, url, ...args);
    };
    const Socket = window.WebSocket;
    window.WebSocket = class extends Socket {
      constructor(url, protocols) {
        super(url, protocols);
        if (protocols !== 'vite-hmr') {
          phase36.sockets.push(new URL(url).pathname);
          this.addEventListener('open', () => phase36.protocols.push(this.protocol));
        }
      }
      send(data) {
        if (typeof data === 'string' && JSON.parse(data).type === 'input') phase36.inputs++;
        return super.send(data);
      }
    };
    const listen = window.addEventListener;
    window.addEventListener = function (event, ...args) {
      if ((event === 'keydown' || event === 'keyup') && Error().stack.includes('/Input.ts')) phase36.gameplayListeners++;
      return listen.call(this, event, ...args);
    };
    const fill = CanvasRenderingContext2D.prototype.fillRect;
    CanvasRenderingContext2D.prototype.fillRect = function (...args) {
      phase36.draws++;
      return fill.apply(this, args);
    };
  }` });
}

try {
  await admin.query('CREATE SCHEMA ' + schemaIdentifier(schema));
  created = true;
  await migrate(fixture);
  const authPort = await port();
  app = await vite(true, authPort);
  appOrigin = 'http://127.0.0.1:' + app.httpServer.address().port;
  backend = processFor(authPort, true);
  await until(backend.ready, 'development launcher');
  await prepareBrowser();
  await size(1920, 1080);
  await navigate(appOrigin);
  await screen('WELCOME');
  assert.equal(await evaluate('document.querySelector(".game-title").textContent'), 'Linh Cơ Giới');
  await screenshot('welcome');
  await click('Đăng ký');
  await screen('REGISTER');
  await screenshot('register');
  await click('Tạo tài khoản');
  assert.equal(await evaluate('document.querySelectorAll("[aria-invalid=true]").length'), 4);
  assert.equal(await evaluate('document.activeElement.name'), 'username');
  await screenshot('validation');
  pass('Welcome and registration render, with inline errors and focus on the first invalid field');

  const username = 'ui_' + randomUUID().replaceAll('-', '').slice(0, 16);
  const email = username + '@example.test';
  const password = ' ' + randomUUID() + ' 🦊 ';
  async function fillRegistration() {
    for (const [name, value] of Object.entries({ username, email, password, confirmPassword: password })) {
      await fill(name, value);
    }
  }

  await fillRegistration();
  await click('Hiện', '.reveal');
  assert.equal(await evaluate('document.querySelector("[name=password]").type'), 'text');
  await click('Ẩn', '.reveal');
  assert.equal(await evaluate('document.querySelector("[name=password]").type'), 'password');
  await click('Tạo tài khoản');
  await screen('LOGIN');
  assert.match(await evaluate('document.querySelector(".notice").textContent'), /Đã tạo tài khoản/);
  await screenshot('login');
  await click('Chưa có tài khoản? Đăng ký');
  await fillRegistration();
  await click('Tạo tài khoản');
  await alert(/đăng nhập hoặc email đã được sử dụng/);
  await screenshot('account-conflict');
  await click('Đã có tài khoản? Đăng nhập');
  await login(username, 'wrong-password-long-enough');
  await alert(/mật khẩu không đúng/);
  await screenshot('invalid-login');
  pass('Real registration, generic conflict, password visibility and incorrect credentials');

  await login(email.toUpperCase(), password);
  await screen('AUTHENTICATED_LOBBY');
  assert.equal(await evaluate('document.querySelector(".account-name").textContent'), username);
  await screenshot('lobby');
  const cookies = (await send('Network.getCookies', { urls: [appOrigin + '/api/auth/refresh'] })).cookies;
  const refresh = cookies.find(cookie => cookie.name === 'ggd_refresh');
  assert(refresh?.httpOnly);
  assert.equal(refresh.sameSite, 'Strict');
  assert.equal(refresh.path, '/api/auth');
  assert.equal(refresh.secure, false);
  result.cookie = { httpOnly: refresh.httpOnly, sameSite: refresh.sameSite, path: refresh.path, secure: refresh.secure };
  assert.deepEqual(await evaluate('[localStorage.length, sessionStorage.length, document.cookie]'), [0, 0, '']);
  assert.deepEqual(await checkQuiet(), { sockets: 0, gameplayListeners: 0, draws: 0, canvas: false, characterRequests: 0 });

  await send('Page.reload');
  await screen('AUTHENTICATED_LOBBY');
  assert.deepEqual(await evaluate('phase36.requests'), ['/api/auth/refresh', '/api/auth/session']);
  assert.deepEqual(await evaluate('[localStorage.length, sessionStorage.length, document.cookie]'), [0, 0, '']);
  await click('Đăng xuất');
  await screen('WELCOME');
  assert.equal(await evaluate('document.querySelector(".notice").textContent'), 'Đã đăng xuất.');
  const { rows: logoutRows } = await fixture.query(`SELECT revoked_at FROM auth_sessions s JOIN accounts a
    ON a.id = s.account_id WHERE a.username = $1`, [username]);
  assert.equal(logoutRows.length, 1);
  assert(logoutRows[0].revoked_at);
  assert.equal((await send('Network.getCookies', { urls: [appOrigin + '/api/auth/refresh'] })).cookies.length, 0);
  pass('Email login, in-memory token, HttpOnly Strict cookie, one refresh on reload and confirmed PostgreSQL revocation');

  for (let i = 0; i < 6; i++) {
    await click('Đăng nhập');
    await click('Chưa có tài khoản? Đăng ký');
    await click('Về trang chính');
  }
  await click('Đăng nhập');
  await fill('identifier', username);
  for (const [code, value] of [['Space', ' '], ['ShiftLeft', 'Shift'], ['KeyE', 'e'], ['Digit2', '2']]) {
    await key('keyDown', code, value);
    await key('keyUp', code, value);
  }
  assert.deepEqual(await checkQuiet(), { sockets: 0, gameplayListeners: 0, draws: 0, canvas: false, characterRequests: 0 });
  await login(username, password);
  await screen('AUTHENTICATED_LOBBY');
  assert.equal(await evaluate('phase36.requests.filter(p => p.endsWith("/login")).length'), 1);
  assert.equal(await evaluate('phase36.requests.filter(p => p.endsWith("/refresh")).length'), 1);
  const revoked = await fixture.query(`UPDATE auth_sessions SET revoked_at = now() WHERE revoked_at IS NULL
    AND account_id = (SELECT id FROM accounts WHERE username = $1)`, [username]);
  assert.equal(revoked.rowCount, 1);
  await send('Page.reload');
  await screen('WELCOME');
  assert.match(await evaluate('document.querySelector(".notice").textContent'), /hết hạn/);
  assert.deepEqual(await checkQuiet(), { sockets: 0, gameplayListeners: 0, draws: 0, canvas: false, characterRequests: 0 });
  pass('Repeated navigation has a single submit and no extra refresh, Canvas, gameplay listeners, character calls or socket; revoked session returns to Welcome');

  await click('Đăng nhập');
  for (let i = 0; i < 4; i++) {
    await login('retry_' + username, 'wrong-password-long-enough');
    await alert(i < 3 ? /mật khẩu không đúng/ : /quá nhiều yêu cầu/);
  }
  assert.match(await evaluate('document.querySelector(".progress").textContent'), /Có thể thử lại từ/);
  await click('Về trang chính');
  await click('Đăng nhập');
  assert.equal(await evaluate('document.querySelector("button[type=submit]").disabled'), true);
  await click('Về trang chính');
  pass('Real HTTP 429 honors Retry-After across form navigation');

  await click('Đăng ký');
  for (const [width, height] of [[1920, 1080], [1600, 900], [1366, 768], [1280, 720], [390, 640], [640, 360]]) {
    await size(width, height);
    const geometry = await evaluate(`(() => {
      const submit = document.querySelector('button[type=submit]');
      submit.scrollIntoView({ block: 'end' });
      const bounds = submit.getBoundingClientRect();
      return { width: innerWidth, height: innerHeight, scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth, submitVisible: bounds.top >= -1 && bounds.bottom <= innerHeight + 1 };
    })()`);
    assert.equal(geometry.width, width);
    assert.equal(geometry.height, height);
    result.viewports.push(geometry);
    assert(geometry.scrollWidth <= geometry.clientWidth);
    assert(geometry.submitVisible, 'Submit must be reachable at ' + width + ' × ' + height);
    if (width === 390) await screenshot('register-small');
  }
  await send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 });
  assert.equal(await evaluate('visualViewport.scale'), 2);
  await fill('username', username);
  assert.equal(await evaluate('document.activeElement.value'), username);
  result.pageScale = 2;
  await send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 });
  await size(1280, 720);
  await navigate('chrome://settings/appearance');
  await until(() => evaluate('typeof chrome.settingsPrivate?.setDefaultZoom === "function"'), 'Chrome zoom settings');
  await evaluate('chrome.settingsPrivate.setDefaultZoom(2)');
  await navigate(appOrigin);
  await screen('WELCOME');
  await click('Đăng ký');
  assert.deepEqual(await evaluate('[devicePixelRatio, innerWidth, innerHeight]'), [2, 640, 360]);
  assert.equal(await evaluate('document.documentElement.scrollWidth === document.documentElement.clientWidth'), true);
  await fill('username', username);
  assert.equal(await evaluate('document.activeElement.value'), username);
  result.browserZoom = 2;
  await screenshot('register-zoom');
  await navigate('chrome://settings/appearance');
  await until(() => evaluate('typeof chrome.settingsPrivate?.setDefaultZoom === "function"'), 'reset Chrome zoom');
  await evaluate('chrome.settingsPrivate.setDefaultZoom(1)');
  await navigate(appOrigin);
  await screen('WELCOME');
  await click('Đăng nhập');
  await login(username, password);
  await screen('AUTHENTICATED_LOBBY');
  pass('Responsive registration at four desktop sizes and two narrower layouts, plus 200% Chrome browser zoom');

  await stop(backend);
  await click('Đăng xuất');
  await screen('WELCOME');
  await alert(/Chưa xác nhận được việc thu hồi/);
  assert.notEqual(await evaluate('document.querySelector(".notice").textContent'), 'Đã đăng xuất.');
  await screenshot('logout-unconfirmed');
  pass('Logout during backend outage reports local sign-out and unconfirmed remote revocation');
  const unavailableStart = performance.now();
  await send('Page.reload');
  await screen('WELCOME');
  await alert(/xác thực/);
  result.unavailableMs = Math.round(performance.now() - unavailableStart);
  await screenshot('backend-unavailable');
  await click('Luyện tập offline', 'a');
  await until(() => evaluate('location.search === "?mode=offline" && phase36.draws > 15'), 'offline rendering');
  await evaluate(`import('/src/client/Renderer.ts').then(({ Renderer }) => {
    const render = Renderer.prototype.render;
    Renderer.prototype.render = function (player, ...args) {
      window.offlineX = player.pos.x;
      return render.call(this, player, ...args);
    };
  })`);
  const x = await until(() => evaluate('window.offlineX'), 'offline player position');
  await key('keyDown', 'KeyD', 'd');
  await until(() => evaluate(`window.offlineX > ${x + 15}`), 'offline movement');
  await key('keyUp', 'KeyD', 'd');
  assert.deepEqual(await evaluate('[phase36.requests, phase36.sockets]'), [[], []]);
  await screenshot('offline');
  pass('Backend outage resolves with safe feedback; offline Canvas and keyboard movement work with no backend or socket');

  const guestPort = await port();
  guestBackend = processFor(guestPort, false);
  await until(guestBackend.ready, 'guest backend');
  guest = await vite(false, guestPort);
  const guestOrigin = 'http://127.0.0.1:' + guest.httpServer.address().port;
  await navigate(guestOrigin);
  await screen('WELCOME');
  assert.deepEqual(await evaluate('phase36.requests'), []);
  await click('Chơi online với tư cách khách', 'a');
  await until(() => evaluate('location.search === "?mode=guest" && phase36.draws > 15 && phase36.inputs > 0'), 'guest input');
  assert.deepEqual(await evaluate('[phase36.requests, phase36.sockets]'), [[], ['/']]);
  assert.deepEqual(await evaluate('phase36.protocols'), ['ggd-pvp-v1-compact-1']);
  await screenshot('guest');
  pass('Guest launcher navigates to compact PvP and sends gameplay input without auth');
} catch (error) {
  result.failure = error.message;
} finally {
  for (const error of browserErrors) {
    const response = network.get(error.networkRequestId);
    if (error.source === 'network' && (response?.path.startsWith('/api/auth/') &&
      [401, 409, 429, 500, 502].includes(response.status))) {
      result.expectedHttpErrors.push(response);
    } else {
      result.consoleErrors.push({ source: error.source, ...response });
    }
  }
  if (result.consoleErrors.length) result.failure ??= 'Unexpected browser console errors';
  client?.close();
  const cleanup = async (name, action) => {
    try { await action(); result.cleanup[name] = true; }
    catch { result.cleanup[name] = false; result.failure ??= 'Cleanup failed: ' + name; }
  };
  await cleanup('chrome', async () => {
    if (chrome?.pid && chrome.exitCode === null && chrome.signalCode === null) {
      const exited = once(chrome, 'exit');
      chrome.kill();
      await exited;
    }
  });
  await cleanup('backend', () => stop(backend));
  await cleanup('guestBackend', () => stop(guestBackend));
  await cleanup('vite', () => app?.close());
  await cleanup('guestVite', () => guest?.close());
  await cleanup('fixturePool', () => fixture.close());
  await cleanup('schema', async () => {
    if (created) {
      await admin.query('DROP SCHEMA ' + schemaIdentifier(schema) + ' CASCADE');
      const { rows } = await admin.query('SELECT to_regnamespace($1) IS NULL AS removed', [schema]);
      assert(rows[0].removed);
    }
  });
  await cleanup('adminPool', () => admin.close());
  await cleanup('chromeProfile', async () => {
    for (let attempt = 0; ; attempt++) {
      try { await profile.remove(); return; }
      catch (error) {
        if (attempt === 5) throw error;
        await delay(150);
      }
    }
  });
  await writeFile(join(output, 'results.json'), JSON.stringify(result, null, 2));
  console.log(output);
  if (result.failure) {
    console.error(result.failure);
    process.exitCode = 1;
  }
}
