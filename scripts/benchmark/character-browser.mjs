import assert from 'node:assert/strict';
import { fork, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtempDisposable, readFile, writeFile } from 'node:fs/promises';
import { createServer as createTcpServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'vite';
import { readDatabaseConfig } from '../../src/server/db/config.ts';
import { createDatabase } from '../../src/server/db/database.ts';

const database = createDatabase(readDatabaseConfig(process.env));
try {
  const { rows } = await database.query('SELECT current_database() AS name');
  assert.equal(rows[0].name, 'ggd_dev', 'Browser acceptance requires ggd_dev');
} finally {
  await database.close();
}
const args = process.argv.slice(2);
const checkResume = args.includes('--resume');
const checkPersistence = checkResume || args.includes('--persistence');
const output = resolve(args.find(arg => !arg.startsWith('--')) ??
  `benchmarks/results/${checkResume ? 'phase35b' : checkPersistence ? 'phase35a' : 'phase34'}/browser`);
const chromePath = process.env.GGD_CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
await mkdir(output, { recursive: true });
const runId = new Date().toISOString().replace(/[:.]/g, '-');
const verified = [];
const reservation = createTcpServer();
reservation.listen(0, '127.0.0.1');
await once(reservation, 'listening');
const port = reservation.address().port;
await new Promise(resolve => reservation.close(resolve));
const target = 'http://127.0.0.1:' + port;
process.env.VITE_WS_AUTH = 'true';
const vite = await createServer({
  configFile: false, logLevel: 'error',
  server: { host: '127.0.0.1', port: 0, hmr: false, proxy: { '/api': { target }, '/play': { target, ws: true } } },
});
await vite.listen();
const origin = 'http://127.0.0.1:' + vite.httpServer.address().port;
const profile = await mkdtempDisposable(join(tmpdir(), 'ggd-character-browser-'));
let backend;
let chrome;
let cdp;
let version;
let failure;
const pending = new Map();
let commandId = 0;
async function until(read, label, timeout = 5000) {
  const deadline = performance.now() + timeout;
  do {
    const value = await read();
    if (value) return value;
    await delay(25);
  } while (performance.now() < deadline);
  throw Error('Timed out: ' + label);
}
function pass(step) { verified.push(step); console.log('PASS ' + step); }
async function startBackend() {
  backend = fork('src/server/index.ts', [], {
    execArgv: [], silent: true, windowsHide: true,
    env: { ...process.env, WQL_SERVER_HOST: '127.0.0.1', WQL_SERVER_PORT: String(port),
      AUTH_ENABLED: 'true', AUTH_COOKIE_SECURE: 'false', AUTH_ALLOWED_ORIGIN: origin,
      ACCESS_TOKEN_TTL_SECONDS: '30', CHARACTER_PROFILE: 'development', GAME_MODE: 'pve' },
  });
  let ready = false;
  backend.stdout.on('data', data => { if (data.toString().includes('Game server listening')) ready = true; });
  backend.stderr.resume();
  await until(() => ready, 'persistent backend startup');
}
async function stopBackend() {
  if (!backend || backend.exitCode !== null) return;
  const exited = once(backend, 'exit');
  if (backend.connected) backend.disconnect();
  await exited;
}
function send(method, params = {}) {
  const id = ++commandId;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(Error('CDP timeout: ' + method)); }, 10_000);
    pending.set(id, message => {
      clearTimeout(timer);
      if (message.error) reject(Error('CDP failure: ' + method));
      else resolve(message.result);
    });
    cdp.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression) {
  const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw Error('Browser evaluation failed: ' + result.exceptionDetails.text);
  return result.result.value;
}
async function go(path) {
  await send('Page.navigate', { url: origin + path });
}
async function persistedPosition(id) {
  const reader = createDatabase(readDatabaseConfig(process.env));
  try {
    const { rows } = await reader.query('SELECT saved_x, saved_y, version FROM characters WHERE id = $1', [id]);
    return rows[0];
  } finally {
    await reader.close();
  }
}
function ownPlayer() {
  return evaluate(`(() => {
    const frame = ggdCharacterDev.frame();
    return frame.players.find(player => player.id === frame.playerId);
  })()`);
}

try {
  await startBackend();
  chrome = spawn(chromePath, ['--headless=new', '--remote-debugging-port=0', '--no-first-run',
    '--disable-background-timer-throttling', '--user-data-dir=' + profile.path, 'about:blank'], {
    windowsHide: true, stdio: 'ignore',
  });
  let spawnError;
  chrome.on('error', error => { spawnError = error; });
  const debug = await until(async () => {
    if (spawnError) throw spawnError;
    return readFile(join(profile.path, 'DevToolsActivePort'), 'utf8').catch(() => undefined);
  }, 'Chrome debugger');
  const address = 'http://127.0.0.1:' + debug.trim().split(/\r?\n/)[0];
  version = (await (await fetch(address + '/json/version')).json()).Browser;
  const tabs = await (await fetch(address + '/json/list')).json();
  cdp = new WebSocket(tabs.find(tab => tab.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { cdp.onopen = resolve; cdp.onerror = reject; });
  cdp.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    const receiver = pending.get(message.id);
    pending.delete(message.id);
    receiver?.(message);
  };
  await send('Page.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `{
    const WS = window.WebSocket;
    const trace = window.ggdBrowserEvents = [];
    const record = type => { if (!trace.includes(type)) trace.push(type); };
    window.WebSocket = class extends WS {
      constructor(url, protocols) {
        super(url, protocols);
        if (!String(url).endsWith('/play')) return;
        this.game = true;
        this.addEventListener('message', ({ data }) => {
          const message = JSON.parse(data);
          record('server:' + (message.t ?? message.type));
        });
      }
      send(data) {
        if (this.game) record('client:' + JSON.parse(data).type);
        return super.send(data);
      }
    };
    const fill = CanvasRenderingContext2D.prototype.fillRect;
    window.ggdDraws = 0;
    CanvasRenderingContext2D.prototype.fillRect = function (...args) {
      window.ggdDraws++;
      return fill.apply(this, args);
    };
  }` });
  await go('/?characterDev=1');
  await until(() => evaluate('!!window.ggdCharacterDev'), 'development harness');
  const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
  const username = 'p34_' + suffix;
  const password = randomUUID() + randomUUID();
  const login = `ggdCharacterDev.auth.login(${JSON.stringify(username)}, ${JSON.stringify(password)}).then(() => true)`;
  assert.equal(await evaluate(`fetch('/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: ${JSON.stringify(JSON.stringify({ username, email: username + '@example.test', password, confirmPassword: password }))},
  }).then(response => response.status)`), 201);
  assert(await evaluate(login));
  pass('Đăng ký tài khoản thử trên ggd_dev và đăng nhập');
  const roster = await evaluate(`(async () => {
    const { characters } = ggdCharacterDev;
    const [classes, realms] = [await characters.classes(), await characters.realms()];
    const sword = classes.find(item => item.creationAvailable);
    const character = await characters.create(${JSON.stringify('Kiếm ' + suffix)}, sword.id);
    const list = await characters.list();
    const details = await characters.details(character.id);
    characters.select(character.id);
    return { classCode: sword.code, realms: realms.length, id: character.id,
      owns: list.some(item => item.id === character.id), details: details.stats.baseHp };
  })()`);
  assert.deepEqual({ classCode: roster.classCode, realms: roster.realms, owns: roster.owns, details: roster.details },
    { classCode: 'SWORD_CULTIVATOR', realms: 3, owns: true, details: 100 });
  const first = await until(() => evaluate(`(() => {
    const frame = ggdCharacterDev.frame();
    const player = frame.players.find(item => item.id === frame.playerId);
    return player && ggdBrowserEvents.includes('client:sync_ack') && { id: frame.playerId, x: player.x };
  })()`), 'AUTH, JOIN, snapshot and ACK');
  const events = await evaluate('ggdBrowserEvents');
  for (const event of ['client:auth', 'server:auth_result', 'client:join', 'server:welcome', 'server:s1', 'server:initial_sync', 'client:sync_ack']) {
    assert(events.includes(event), 'Missing lifecycle event ' + event);
  }
  const initial = checkPersistence ? await persistedPosition(roster.id) : undefined;
  if (initial) {
    assert.equal(initial.version, 0);
    assert.equal(first.x, initial.saved_x);
  }
  pass('Danh mục, tạo, xem, chọn nhân vật; AUTH, JOIN, snapshot compact và ACK');
  await send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'KeyD', key: 'd' });
  await until(() => evaluate(`ggdCharacterDev.frame().players.some(item => item.id === ${JSON.stringify(first.id)} && item.x > ${first.x + 15})`),
    'authoritative movement');
  await send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyD', key: 'd' });
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 700, y: 260 });
  await send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'Digit2', key: '2' });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'Digit2', key: '2' });
  await until(() => evaluate('ggdCharacterDev.frame().projectiles.length > 0'), 'authoritative sword volley');
  pass('Di chuyển và Tam Kiếm Trận qua input trình duyệt');
  await until(() => evaluate('ggdBrowserEvents.includes("server:auth_renew_result")'), 'automatic HTTP/WS renewal', 32_000);
  assert.equal(await evaluate('ggdCharacterDev.frame().playerId'), first.id);
  assert.equal(await evaluate('localStorage.length'), 0);
  pass('Renewal tự động giữ nguyên Runtime Player UUID');
  let committed;
  if (initial) {
    committed = await until(async () => {
      const row = await persistedPosition(roster.id);
      return row.version > initial.version && row.saved_x > initial.saved_x + 15 ? row : undefined;
    }, 'real 30-second autosave and PostgreSQL version', 35_000);
    await evaluate('ggdCharacterDev.characters.select(undefined)');
    await until(() => evaluate('!ggdCharacterDev.frame().playerId'), 'disconnect client');
    await evaluate(`ggdCharacterDev.characters.select(${JSON.stringify(roster.id)})`);
    const restored = await until(ownPlayer, 'restore from PostgreSQL after disconnect');
    assert.equal(restored.id, first.id);
    assert.equal(await evaluate('ggdCharacterDev.frame().admission'), 'resumed');
    assert.deepEqual([restored.x, restored.y, restored.hp, restored.z],
      [committed.saved_x, committed.saved_y, 100, 0]);
    pass('Autosave tăng version và reconnect giữ UUID, vị trí và HP trên cùng entity');
  }
  assert(await evaluate('ggdCharacterDev.auth.logout().then(() => !ggdCharacterDev.characters.selectedId)'));
  await until(() => evaluate('!ggdCharacterDev.frame().playerId'), 'logout cleanup');
  await stopBackend();
  await startBackend();
  assert(await evaluate(login));
  assert(await evaluate(`ggdCharacterDev.characters.list().then(list => list.some(item => item.id === ${JSON.stringify(roster.id)}))`));
  await evaluate(`ggdCharacterDev.characters.select(${JSON.stringify(roster.id)})`);
  const fresh = await until(() => evaluate(`(() => {
    const frame = ggdCharacterDev.frame();
    return frame.players.some(player => player.id === frame.playerId && player.lastProcessedSeq >= 0) && frame.playerId;
  })()`), 'fresh synchronized player after restart');
  assert.notEqual(fresh, first.id);
  assert.equal(await evaluate('ggdCharacterDev.frame().admission'), 'fresh');
  if (committed) {
    const restored = await ownPlayer();
    assert.deepEqual([restored.x, restored.y], [committed.saved_x, committed.saved_y]);
    assert.equal((await persistedPosition(roster.id)).version, committed.version);
    pass('Khởi động lại backend và xác nhận X/Y đã commit cùng version');
  }
  pass('Logout, khởi động lại backend, phục hồi danh sách và JOIN lại bằng cùng Character ID');
  await evaluate('ggdCharacterDev.auth.logout().then(() => true)');
  await go('/?mode=offline');
  await until(() => evaluate('location.search === "?mode=offline" && ggdDraws > 15'), 'offline renders');
  await evaluate(`import('/src/client/Renderer.ts').then(({ Renderer }) => {
    const render = Renderer.prototype.render;
    Renderer.prototype.render = function (player, ...args) {
      window.ggdOfflinePosition = player.pos.x;
      return render.call(this, player, ...args);
    };
  })`);
  const offlineX = await until(() => evaluate('window.ggdOfflinePosition'), 'offline player rendered');
  await send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'KeyD', key: 'd' });
  await until(() => evaluate(`window.ggdOfflinePosition > ${offlineX + 15}`), 'offline movement');
  await send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyD', key: 'd' });
  assert.deepEqual(await evaluate('ggdBrowserEvents'), []);
  pass('Luyện tập offline render Canvas, di chuyển và giữ /play đóng');
} catch (error) {
  failure = error.message;
  console.error(failure);
  process.exitCode = 1;
} finally {
  cdp?.close();
  if (chrome?.exitCode === null) {
    const exited = once(chrome, 'exit');
    chrome.kill();
    await exited;
  }
  await vite.close();
  await stopBackend();
  await profile.remove().catch(() => {});
  await writeFile(join(output, runId + '.json'), JSON.stringify({ version, verified, failure }, null, 2));
}
