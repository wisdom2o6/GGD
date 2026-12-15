import assert from 'node:assert/strict';
import { execFile, fork, spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID, X509Certificate } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtempDisposable, readFile, writeFile } from 'node:fs/promises';
import { createServer as tcpServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { createServer } from 'vite';
import { readDatabaseConfig } from '../../src/server/db/config.ts';
import { createDatabase, schemaIdentifier } from '../../src/server/db/database.ts';
import { migrate } from '../../src/server/db/migrations.ts';
import { createAccessTokens } from '../../src/server/auth/tokens.ts';

export async function runUiBrowser(destination, verify, options = {}) {
  const output = resolve(destination,
    new Date().toISOString().replace(/[:.]/g, '-'));
  await mkdir(output, { recursive: true });
  const restricted = process.env.GGD_RESTRICTED_BROWSER === '1';
  const config = readDatabaseConfig(process.env, !restricted);
  if (restricted) {
    assert.equal(new URL(config.connectionString).pathname, '/ggd_restricted_test');
    assert.equal(process.env.DB_TLS, 'verify-full');
    assert.equal(process.env.MIGRATION_DATABASE_URL, undefined);
    assert(options.https);
  }
  const schema = restricted ? undefined : 'ggd_authui_' + randomUUID().replaceAll('-', '');
  const admin = schema && createDatabase(config);
  const fixtureConfig = restricted
    ? readDatabaseConfig({ ...process.env, DATABASE_URL: process.env.GGD_BROWSER_FIXTURE_SQL_URL })
    : config;
  if (restricted) {
    const runtime = new URL(config.connectionString);
    const testWriter = new URL(fixtureConfig.connectionString);
    assert(testWriter.host === runtime.host && testWriter.pathname === runtime.pathname);
    assert(testWriter.username === 'fixture_owner' && runtime.username === 'fixture_runtime');
  }
  const fixture = createDatabase(fixtureConfig, schema);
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
  let tls;
  let proxyKey;
  let expectSocketOutage = false;
  const secret = randomUUID() + randomUUID();
  const pending = new Map();
  const network = new Map();
  const socketRequests = new Set();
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
    const secure = auth && tls;
    process.env.VITE_WS_URL = secure ? '' : 'ws://127.0.0.1:' + backendPort + (auth ? '/play' : '');
    const target = 'http://127.0.0.1:' + backendPort;
    const configure = secure ? proxy => {
      const forward = (outgoing, incoming) => {
        outgoing.setHeader('x-forwarded-for', incoming.socket.remoteAddress);
        outgoing.setHeader('x-forwarded-proto', 'https');
        outgoing.setHeader('x-ggd-proxy-auth', proxyKey);
      };
      proxy.on('proxyReq', forward);
      proxy.on('proxyReqWs', forward);
    } : undefined;
    const server = await createServer({ configFile: false, logLevel: 'silent',
      server: { host: '127.0.0.1', port: 0, hmr: false,
        ...(secure && {
          https: tls.credentials,
          headers: { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
            'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' wss:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" },
        }),
        proxy: { '/api': { target, configure }, '/play': { target, ws: true, configure } } } });
    await server.listen();
    return server;
  }

  function processFor(port, auth) {
    const childEnv = { ...process.env };
    delete childEnv.GGD_BROWSER_FIXTURE_SQL_URL;
    const child = fork(auth && schema ? 'scripts/dev.mjs' : 'src/server/index.ts',
      auth && schema ? ['--test-schema=' + schema] : [], {
      execArgv: [], silent: true, windowsHide: true,
      env: { ...childEnv, WQL_SERVER_HOST: '127.0.0.1', WQL_SERVER_PORT: String(port), GAME_MODE: 'pvp',
        AUTH_ENABLED: String(auth), AUTH_ALLOWED_ORIGIN: appOrigin, AUTH_COOKIE_SECURE: String(Boolean(auth && tls)),
        ...(auth && tls && { AUTH_TRUSTED_PROXY_IP: '127.0.0.1', AUTH_TRUSTED_PROXY_KEY: proxyKey }),
        JWT_SECRET: secret, CHARACTER_PROFILE: 'development', ACCESS_TOKEN_TTL_SECONDS: '120',
        AUTH_LOGIN_IDENTIFIER_LIMIT: '3', AUTH_LOGIN_IP_LIMIT: '30', AUTH_REGISTER_IP_LIMIT: '5',
        ...(auth && options.backend) },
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

  function send(method, params = {}, sessionId) {
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { pending.delete(id); reject(Error('CDP timeout: ' + method)); }, 10_000);
      pending.set(id, response => {
        clearTimeout(timer);
        if (response.error) reject(Error('CDP failure: ' + method));
        else resolve(response.result);
      });
      client.send(JSON.stringify({ id, method, params, ...(sessionId && { sessionId }) }));
    });
  }

  async function evaluate(expression) {
    const response = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (response.exceptionDetails) {
      if (/context|navigat/i.test(response.exceptionDetails.text)) return undefined;
      throw Error('Browser evaluation failed: ' + (response.exceptionDetails.exception?.description ?? response.exceptionDetails.text));
    }
    return response.result.value;
  }

  const screen = expected => until(() => evaluate(`(() => {
    const stage = document.querySelector('.app-shell, .world-stage');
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
    const virtualKey = { Enter: 13, Tab: 9, Escape: 27 }[code];
    await send('Input.dispatchKeyEvent', { type, code, key,
      ...(virtualKey && { windowsVirtualKeyCode: virtualKey }),
      ...(code === 'Enter' && type === 'keyDown' && { text: '\r', unmodifiedText: '\r' }) });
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
    const browserEnv = { ...process.env };
    for (const key of ['DATABASE_URL', 'TEST_DATABASE_URL', 'MIGRATION_DATABASE_URL', 'GGD_BROWSER_FIXTURE_SQL_URL',
      'AUTH_TRUSTED_PROXY_KEY', 'JWT_SECRET', 'GGD_FIXTURE_TLS_KEY']) delete browserEnv[key];
    chrome = spawn(process.env.GGD_UI_BROWSER ?? process.env.GGD_CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe',
      ['--headless=new', '--remote-debugging-port=0', '--no-first-run', '--disable-background-timer-throttling',
        '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
        ...(tls ? ['--ignore-certificate-errors-spki-list=' + tls.pin] : []),
        '--user-data-dir=' + profile.path, 'about:blank'], { stdio: 'ignore', windowsHide: true, env: browserEnv });
    let error;
    chrome.on('error', value => { error = value; });
    const debug = await until(() => {
      if (error) throw error;
      return readFile(join(profile.path, 'DevToolsActivePort'), 'utf8').catch(() => undefined);
    }, 'Chrome debugger');
    const address = 'http://127.0.0.1:' + debug.trim().split(/\r?\n/)[0];
    const version = await (await fetch(address + '/json/version')).json();
    result.chrome = version.Browser;
    result.browserUserAgent = version['User-Agent'];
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
      } else if (message.method === 'Network.webSocketCreated' && new URL(message.params.url).pathname === '/play') {
        socketRequests.add(message.params.requestId);
      } else if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') {
        const { networkRequestId, source, text } = message.params.entry;
        browserErrors.push({ networkRequestId, source,
          duringSocketOutage: expectSocketOutage,
          socketRelated: /WebSocket|ERR_CONNECTION_REFUSED/i.test(text),
          networkErrorCode: source === 'network' ? text.match(/ERR_[A-Z_]+/)?.[0] : undefined });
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
    if (restricted) {
      const key = await readFile(process.env.GGD_FIXTURE_TLS_KEY);
      const cert = await readFile(process.env.GGD_FIXTURE_TLS_CERT);
      tls = { credentials: { key, cert },
        pin: createHash('sha256').update(new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' })).digest('base64') };
      proxyKey = randomBytes(32).toString('base64url');
      result.https = { trust: 'fixture CA for Node clients and pinned certificate SPKI for browser',
        authenticationProxy: true, restrictedRuntime: true, databaseTls: 'verify-full' };
    } else if (options.https) {
      const passphrase = randomBytes(18).toString('base64url');
      await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', String.raw`
        $ErrorActionPreference = 'Stop'
        $rsa = [Security.Cryptography.RSA]::Create(2048)
        $request = [Security.Cryptography.X509Certificates.CertificateRequest]::new('CN=127.0.0.1', $rsa,
          [Security.Cryptography.HashAlgorithmName]::SHA256, [Security.Cryptography.RSASignaturePadding]::Pkcs1)
        $san = [Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()
        $san.AddIpAddress([Net.IPAddress]::Loopback)
        $request.CertificateExtensions.Add($san.Build())
        $cert = $request.CreateSelfSigned([DateTimeOffset]::UtcNow.AddMinutes(-1), [DateTimeOffset]::UtcNow.AddHours(1))
        [IO.File]::WriteAllBytes((Join-Path (Get-Location) 'fixture.pfx'), $cert.Export('Pfx', $env:GGD_FIXTURE_CERT_PASSWORD))
        [IO.File]::WriteAllBytes((Join-Path (Get-Location) 'fixture.cer'), $cert.Export('Cert'))
      `], { cwd: profile.path, windowsHide: true, timeout: 15000,
        env: { ...process.env, GGD_FIXTURE_CERT_PASSWORD: passphrase } });
      const cert = new X509Certificate(await readFile(join(profile.path, 'fixture.cer')));
      tls = { credentials: { passphrase, pfx: await readFile(join(profile.path, 'fixture.pfx')) },
        pin: createHash('sha256').update(cert.publicKey.export({ type: 'spki', format: 'der' })).digest('base64') };
      proxyKey = randomBytes(32).toString('base64url');
      result.https = { trust: 'ephemeral certificate SPKI pinned in disposable browser', authenticationProxy: true };
    }
    if (schema) {
      await admin.query('CREATE SCHEMA ' + schemaIdentifier(schema));
      created = true;
      await migrate(fixture);
    }
    const authPort = await port();
    app = await vite(true, authPort);
    appOrigin = (tls ? 'https' : 'http') + '://127.0.0.1:' + app.httpServer.address().port;
    backend = processFor(authPort, true);
    await until(backend.ready, 'development launcher');
    await prepareBrowser();
    await size(1920, 1080);
    async function restartBackend() {
      backend = processFor(authPort, true);
      await until(backend.ready, 'development launcher restart');
    }
    await verify({ result, fixture, appOrigin, until, pass, send, evaluate, screen, alert, click, navigate, size, screenshot, fill, key, login, checkQuiet,
      stopBackend: () => stop(backend), restartBackend,
      expectSocketFailures: value => { expectSocketOutage = value; },
      ...(options.seedAdmission && {
        fixtureBackendPort: authPort,
        issueFixtureAccess: createAccessTokens({
          secret: Buffer.from(secret, 'base64url'), issuer: process.env.JWT_ISSUER,
          audience: process.env.JWT_AUDIENCE, accessTtl: 120,
        }).issue,
      }) });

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
    const outageErrorCount = browserErrors.filter(error => error.duringSocketOutage && error.source === 'network').length;
    const matchIsolatedOutage = result.isolatedSocketOutage && outageErrorCount === result.outageAttempts;
    for (const error of browserErrors) {
      const response = network.get(error.networkRequestId);
      if (error.duringSocketOutage && error.source === 'network' && !response &&
          (socketRequests.has(error.networkRequestId) || error.socketRelated || matchIsolatedOutage)) {
        (result.expectedSocketErrors ??= []).push(error.networkErrorCode ?? 'network error during isolated loopback socket attempt');
      } else if (error.source === 'network' && response &&
          (response.path.startsWith('/api/auth/') || response.path === '/api/characters') &&
          [400, 401, 404, 409, 429, 500, 502, 503].includes(response.status)) {
        result.expectedHttpErrors.push(response);
      } else {
        result.consoleErrors.push({ source: error.source, code: error.networkErrorCode, ...response });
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
    if (admin) await cleanup('adminPool', () => admin.close());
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
