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

export async function runUiBrowser(destination, verify) {
  const output = resolve(destination,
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
  const secret = randomUUID() + randomUUID();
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
        JWT_SECRET: secret, CHARACTER_PROFILE: 'development', ACCESS_TOKEN_TTL_SECONDS: '120',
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

  const screen = expected => until(() => evaluate(`(() => {
    const stage = document.querySelector('.app-shell');
    const screen = stage?.dataset.screen;
    return screen?.startsWith('CHARACTER_') && stage.dataset.ready !== 'true' ? undefined : screen;
  })()`)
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
    async function restartBackend() {
      backend = processFor(authPort, true);
      await until(backend.ready, 'development launcher restart');
    }
    await verify({ result, fixture, appOrigin, until, pass, send, evaluate, screen, alert, click, navigate, size, screenshot, fill, key, login, checkQuiet,
      stopBackend: () => stop(backend), restartBackend });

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
      if (error.source === 'network' && response &&
          (response.path.startsWith('/api/auth/') || response.path === '/api/characters') &&
          [400, 401, 404, 409, 429, 500, 502, 503].includes(response.status)) {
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

}
