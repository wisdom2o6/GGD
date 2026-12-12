import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { runUiBrowser } from './ui-browser-fixture.mjs';

function installProbe() {
  const probe = window.worldProbe = {
    sockets: [], hold: '', held: [], wait: [], raf: new Set(), inputListeners: new Set(), menuListeners: new Set(),
    retryTimers: new Set(), shortenRetries: false, frame: undefined, frameTimes: [], longTasks: [],
    release() {
      this.hold = '';
      for (const deliver of this.wait.splice(0)) deliver();
    },
  };
  if (PerformanceObserver.supportedEntryTypes.includes('longtask')) {
    new PerformanceObserver(list => probe.longTasks.push(...list.getEntries().map(entry => entry.duration)))
      .observe({ type: 'longtask', buffered: true });
  }
  const Native = window.WebSocket;
  window.WebSocket = class extends Native {
    constructor(url, protocols) {
      super(url, protocols);
      if (new URL(url).pathname !== '/play') return;
      const data = this.sample = { socket: this, sent: [], received: [], entries: [] };
      probe.sockets.push(data);
      super.addEventListener('message', event => {
        const pkt = JSON.parse(event.data);
        const type = pkt.type ?? pkt.t;
        if (!data.received.includes(type)) data.received.push(type);
        if (type === 'welcome') data.entries.push({ id: pkt.playerId, admission: pkt.admission });
      });
    }
    addEventListener(type, listener, ...rest) {
      if (type !== 'message' || !this.sample) return super.addEventListener(type, listener, ...rest);
      return super.addEventListener(type, event => {
        const pkt = JSON.parse(event.data);
        const frame = pkt.type ?? pkt.t;
        if (probe.hold === frame || probe.wait.length) {
          if (probe.hold === frame && !probe.held.includes(frame)) probe.held.push(frame);
          if (probe.wait.length < 24) probe.wait.push(() => listener(event));
        } else listener(event);
      }, ...rest);
    }
    send(data) {
      if (this.sample) {
        const pkt = JSON.parse(data);
        this.sample.sent.push({ type: pkt.type,
          ...(pkt.type === 'join' && { characterId: pkt.characterId }),
          ...(pkt.type === 'input' && { move: pkt.move, action: pkt.action?.type }) });
      }
      return super.send(data);
    }
  };
  const request = window.requestAnimationFrame;
  const cancel = window.cancelAnimationFrame;
  window.requestAnimationFrame = function (callback) {
    if (!Error().stack.includes('/gameplay.ts')) return request.call(window, callback);
    const id = request.call(window, now => {
      probe.raf.delete(id);
      callback(now);
    });
    probe.raf.add(id);
    return id;
  };
  window.cancelAnimationFrame = function (id) { probe.raf.delete(id); return cancel.call(window, id); };
  function trackListener(target, type, callback, options) {
    if (options?.signal) {
      const caller = Error().stack;
      const collection = caller?.includes('/Input.ts') ? probe.inputListeners
        : target === window && type === 'keydown' && caller?.includes('/worldScreens.ts') ? probe.menuListeners : undefined;
      if (collection) {
        collection.add(callback);
        options.signal.addEventListener('abort', () => collection.delete(callback), { once: true });
      }
    }
  }
  const listen = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (type, callback, options) {
    if (this !== window) trackListener(this, type, callback, options);
    return listen.call(this, type, callback, options);
  };
  const listenOnWindow = window.addEventListener;
  window.addEventListener = function (type, callback, options) {
    trackListener(window, type, callback, options);
    return listenOnWindow.call(window, type, callback, options);
  };
  const schedule = window.setTimeout;
  const unschedule = window.clearTimeout;
  window.setTimeout = function (callback, ms, ...args) {
    if (!Error().stack.split('\n')[2]?.includes('NetworkClient.scheduleReconnect')) return schedule.call(window, callback, ms, ...args);
    const id = schedule.call(window, () => {
      probe.retryTimers.delete(id);
      callback(...args);
    }, probe.shortenRetries ? 45 : ms);
    probe.retryTimers.add(id);
    return id;
  };
  window.clearTimeout = function (id) { probe.retryTimers.delete(id); return unschedule.call(window, id); };
}

const acceptance = process.argv.includes('--acceptance');
const options = {
  https: process.argv.includes('--https'),
  backend: { ACCESS_TOKEN_TTL_SECONDS: '30',
    ...(acceptance ? { CHARACTER_GRACE_MS: '15000', CHARACTER_COMBAT_LIMIT_MS: '30000', CHARACTER_COMBAT_QUIET_MS: '5000' }
      : { CHARACTER_GRACE_MS: '5500', CHARACTER_COMBAT_LIMIT_MS: '7000', CHARACTER_COMBAT_QUIET_MS: '1200' }) },
};

await runUiBrowser(process.argv[2] ?? 'benchmarks/results/phase36c/browser', async browser => {
  const { result, fixture, appOrigin, until, pass, send, evaluate, screen, click, navigate,
    size, screenshot, fill, login, key, alert, stopBackend, restartBackend, expectSocketFailures } = browser;
  const username = 'world_' + randomUUID().replaceAll('-', '').slice(0, 24);
  const password = randomUUID() + ' Linh Cơ Giới ';
  const post = (path, body, token) => fetch(appOrigin + path, {
    method: 'POST', headers: { Origin: appOrigin, 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
    body: JSON.stringify(body), signal: AbortSignal.timeout(5000),
  });
  const fixtureNames = process.env.GGD_RESTRICTED_BROWSER === '1'
    ? ['Kiếm Vân', 'Thanh Hà', 'Đặng Nguyễn Hoàng Minh Vân'].map(name => name + ' ' + username.slice(-5))
    : ['Kiếm Vân', 'Thanh Hà', 'Đặng Nguyễn Hoàng Minh Kiếm Vân'];
  const names = fixtureNames.slice(0, acceptance ? 3 : 2);
  const people = [];
  if (!acceptance) {
    assert.equal((await post('/api/auth/register', { username, email: username + '@example.test', password, confirmPassword: password })).status, 201);
    const signed = await post('/api/auth/login', { identifier: username, password });
    assert.equal(signed.status, 200);
    const { accessToken } = await signed.json();
    const classId = (await fixture.query("SELECT id FROM character_classes WHERE code = 'SWORD_CULTIVATOR'")).rows[0].id;
    for (const name of names) {
      const response = await post('/api/characters', { name, classId }, accessToken);
      assert.equal(response.status, 201);
      people.push(await response.json());
    }
  }

  const source = '(' + installProbe.toString() + ')()';
  await send('Page.addScriptToEvaluateOnNewDocument', { source });
  await navigate(appOrigin);
  await screen('WELCOME');
  const ax = async (name, role, label) => {
    const { nodes } = await send('Accessibility.getFullAXTree');
    assert(nodes.some(node => !node.ignored && node.role?.value === role && node.name?.value === label));
    (result.accessibilityTree ??= []).push({ screen: name, role, name: label });
  };
  const noOverflow = () => evaluate('document.documentElement.scrollWidth <= document.documentElement.clientWidth');
  if (acceptance) {
    await ax('WELCOME', 'heading', 'Chọn cách chơi');
    await screenshot('welcome');
    await click('Đăng ký');
    await screen('REGISTER');
    await ax('REGISTER', 'textbox', 'Tên đăng nhập');
    await size(320, 600);
    assert(await noOverflow());
    await screenshot('register-320');
    await size(1920, 1080);
    for (const [name, value] of Object.entries({ username, email: username + '@example.test', password, confirmPassword: password })) {
      await fill(name, value);
    }
    const before = await evaluate('phase36.requests.length');
    await evaluate(`const input = document.querySelector('[name=username]');
      input.focus();
      input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      input.form.requestSubmit();`);
    await key('keyDown', 'Enter', 'Enter');
    await key('keyUp', 'Enter', 'Enter');
    assert.equal(await evaluate('phase36.requests.length'), before);
    await evaluate(`document.querySelector('[name=username]').dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))`);
    await click('Tạo tài khoản');
    await screen('LOGIN');
    await ax('LOGIN', 'textbox', 'Tên đăng nhập hoặc email');
    await screenshot('login');
  } else await click('Đăng nhập');
  await login(username, password);
  await screen('CHARACTER_SELECT');
  if (acceptance) {
    result.initialCharacterRequests = await evaluate('phase36.requests.filter(path => path.startsWith("/api/characters")).sort()');
    assert.deepEqual(result.initialCharacterRequests, ['/api/characters', '/api/characters/classes', '/api/characters/realms']);
    for (let count = 0; count <= names.length; count++) {
      await size(320, 600);
      assert(await noOverflow());
      assert.equal(await evaluate('document.querySelectorAll(".character-choice").length'), count);
      await screenshot('roster-' + count + '-320');
      if (count === names.length) break;
      await click('Tạo nhân vật');
      await screen('CHARACTER_CREATE');
      await ax('CHARACTER_CREATE', 'textbox', 'Tên nhân vật');
      assert(await noOverflow());
      if (!count) await screenshot('creation-320');
      await evaluate(`[...document.querySelectorAll('.class-choice')].find(button =>
        button.querySelector('strong').textContent === 'Kiếm Tu').click()`);
      await fill('characterName', names[count].normalize('NFD'));
      await click('Xác nhận tạo nhân vật');
      await screen('CHARACTER_SELECT');
      const { rows } = await fixture.query('SELECT id FROM characters WHERE name = $1', [names[count]]);
      assert.equal(rows.length, 1);
      people.push(rows[0]);
    }
    await size(1920, 1080);
    await navigate(appOrigin);
    await screen('CHARACTER_SELECT');
    await ax('CHARACTER_SELECT', 'heading', 'Chọn nhân vật');
    assert((await evaluate('phase36.requests')).includes('/api/auth/refresh'));
    pass('Registration, account IME guard, login, reload and refresh, zero to three Kiếm Tu via DOM (320 CSS px)');
  }
  await evaluate(`import('/src/client/Renderer.ts').then(({ Renderer }) => {
    const render = Renderer.prototype.renderOnline;
    Renderer.prototype.renderOnline = function (frame, id, ...args) {
      const now = args[1];
      if (worldProbe.lastFrame !== undefined && worldProbe.frameTimes.length < 3600)
        worldProbe.frameTimes.push(now - worldProbe.lastFrame);
      worldProbe.lastFrame = now;
      const self = frame.players.find(p => p.id === id);
      worldProbe.frame = self ? { x: self.x, y: self.y, hp: self.hp, id, attack: self.attack?.phase } : undefined;
      if (self?.attack) worldProbe.attackSeen = true;
      worldProbe.volley = !!frame.projectiles.length;
      return render.call(this, frame, id, ...args);
    };
  })`);
  const state = () => evaluate(`({
    canvas: document.querySelectorAll('#gameCanvas').length, frames: worldProbe.raf.size,
    listeners: worldProbe.inputListeners.size, menuListeners: worldProbe.menuListeners.size,
    sockets: worldProbe.sockets.filter(s => s.socket.readyState < 2).length,
    retries: worldProbe.retryTimers.size
  })`);
  const empty = { canvas: 0, frames: 0, listeners: 0, menuListeners: 0, sockets: 0, retries: 0 };
  const active = { canvas: 1, frames: 1, listeners: 8, menuListeners: 1, sockets: 1, retries: 0 };
  const trace = () => evaluate(`worldProbe.sockets.map(s => ({ entries: s.entries, sent: s.sent, received: s.received }))`);
  const select = async name => {
    await evaluate(`[...document.querySelectorAll('.character-choice')].find(b =>
      b.querySelector('strong').textContent === ${JSON.stringify(name)}).click()`);
    await until(() => evaluate('document.querySelector(".character-name")?.textContent').then(value => value === name), 'verified details');
  };
  const status = re => until(() => evaluate('document.querySelector(".world-status")?.textContent')
    .then(value => re.test(value ?? '')), 'world status ' + re);
  const frame = () => evaluate('worldProbe.frame');
  const close = () => evaluate('worldProbe.sockets.at(-1).socket.close(4000, "fixture transport drop")');
  const enter = () => click('Vào thế giới');
  const leave = async () => {
    await click('Về danh sách nhân vật');
    await screen('CHARACTER_SELECT');
    assert.deepEqual(await state(), empty);
  };
  const tap = async (code, value) => { await key('keyDown', code, value); await key('keyUp', code, value); };

  if (process.argv.includes('--faults-only')) {
    for (const type of ['auth_result', 'welcome']) {
      await select(names[0]);
      const previous = (await trace()).length;
      await evaluate(`worldProbe.held = []; worldProbe.hold = ${JSON.stringify(type)}`);
      await enter();
      await until(() => evaluate(`worldProbe.held.includes(${JSON.stringify(type)})`), type + ' held');
      await close();
      await status(/chờ thử lại/);
      await evaluate('worldProbe.release()');
      await screen('IN_WORLD');
      const attempts = (await trace()).slice(previous);
      assert.equal(attempts.length, 2);
      assert(!attempts[0].sent.some(message => message.type === 'sync_ack' || message.type === 'input'));
      assert.deepEqual(attempts[1].sent.slice(0, 3).map(message => message.type), ['auth', 'join', 'sync_ack']);
      assert.deepEqual(await state(), active);
      await tap('Escape', 'Escape');
      await leave();
      pass('Transport drop during ' + type + ' recovers on one new connection and ACK, with stale callbacks fenced');
    }
    await select(names[0]);
    await enter();
    await screen('IN_WORLD');
    const expired = await fixture.query(`UPDATE auth_sessions SET expires_at = NOW() WHERE id =
      (SELECT s.id FROM auth_sessions s JOIN accounts a ON a.id = s.account_id
      WHERE a.username = $1 AND s.revoked_at IS NULL ORDER BY s.created_at DESC LIMIT 1)`, [username]);
    assert.equal(expired.rowCount, 1);
    await screen('SESSION_EXPIRED');
    assert.deepEqual(await state(), empty);
    await screenshot('actual-session-expiry');
    pass('PostgreSQL session expiry ends the running application session and disposes gameplay');

    await stopBackend();
    await click('Đăng nhập');
    await login(username, password);
    await alert(/xác thực|kết nối|thử lại/i);
    await screen('LOGIN');
    assert.deepEqual(await state(), empty);
    await screenshot('login-backend-unavailable');
    await restartBackend();
    await login(username, password);
    await screen('CHARACTER_SELECT');
    pass('Login while the backend is stopped reports safe feedback and recovers on manual retry');
    return;
  }

  assert.deepEqual(await state(), empty);
  assert.equal(await evaluate('[...document.querySelectorAll("button")].find(b => b.textContent === "Vào thế giới").disabled'), true);
  await select(names[0]);
  await evaluate('worldProbe.hold = "auth_result"');
  await evaluate(`const enter = [...document.querySelectorAll('button')].find(b => b.textContent === 'Vào thế giới');
    enter.click(); enter.click();`);
  await screen('WORLD_LOADING');
  await status(/xác thực/);
  if (acceptance) await ax('WORLD_LOADING', 'status', '');
  await until(() => evaluate('worldProbe.held.includes("auth_result")'), 'AUTH held');
  assert.equal((await trace()).length, 1);
  await screenshot('world-loading');
  await click('Hủy vào thế giới');
  await screen('CHARACTER_SELECT');
  await evaluate('worldProbe.release()');
  assert.deepEqual(await state(), empty);
  assert(!(await trace())[0].sent.some(message => message.type === 'join'));

  await select(names[0]);
  await evaluate('worldProbe.hold = "welcome"');
  await enter();
  await status(/nạp nhân vật/);
  await until(() => evaluate('worldProbe.held.includes("welcome")'), 'JOIN response held');
  await click('Hủy vào thế giới');
  await screen('CHARACTER_SELECT');
  await evaluate('worldProbe.release()');
  assert.deepEqual(await state(), empty);
  assert(!(await trace()).at(-1).sent.some(message => message.type === 'sync_ack'));

  await select(names[0]);
  await evaluate('worldProbe.hold = "initial_sync"');
  await enter();
  await status(/đồng bộ/);
  await until(() => evaluate('worldProbe.wait.length > 0'), 'initial synchronization paused');
  await click('Hủy vào thế giới');
  await screen('CHARACTER_SELECT');
  await evaluate('worldProbe.release(); worldProbe.held = []');
  assert.deepEqual(await state(), empty);
  assert(!(await trace()).at(-1).sent.some(message => message.type === 'sync_ack'));

  await select(names[0]);
  await evaluate('worldProbe.hold = "initial_sync"; worldProbe.enteredAt = performance.now()');
  await enter();
  await status(/đồng bộ/);
  await until(() => evaluate('worldProbe.held.includes("initial_sync")'), 'full snapshot held before ACK');
  await key('keyDown', 'KeyD', 'd');
  await tap('Digit2', '2');
  assert(!(await trace()).at(-1).sent.some(message => message.type === 'input'));
  assert.equal((await state()).canvas, 0);
  const gameplayResource = await evaluate(`performance.getEntriesByType('resource')
     .filter(e => new URL(e.name).pathname === '/src/client/gameplay.ts')
     .map(e => ({ durationMs: e.duration, transferSize: e.transferSize }))`);
  result.gameplayModuleResources = gameplayResource;
  await evaluate('worldProbe.release()');
  await screen('IN_WORLD');
  await key('keyUp', 'KeyD', 'd');
  const initial = await until(frame, 'first authoritative frame');
  const admission = (await trace()).at(-1);
  assert.equal(admission.entries[0].admission, 'fresh');
  assert.equal(admission.sent.find(message => message.type === 'join').characterId, people[0].id);
  assert.deepEqual(admission.sent.slice(0, 3).map(message => message.type), ['auth', 'join', 'sync_ack']);
  assert(admission.received.includes('s1'));
  assert.deepEqual(await state(), active);
  if (options.https) {
    const { cookies } = await send('Network.getCookies', { urls: [appOrigin + '/api/auth/refresh'] });
    const refresh = cookies.find(cookie => cookie.name === 'ggd_refresh');
    assert(refresh?.secure && refresh.httpOnly && refresh.sameSite === 'Strict');
    assert(await evaluate('worldProbe.sockets.at(-1).socket.url.startsWith("wss:")'));
    assert(await evaluate('isSecureContext'));
    pass('Pinned HTTPS fixture uses the trusted proxy, Secure refresh cookie and actual WSS admission');
  }
  if (acceptance) {
    await ax('IN_WORLD', 'status', '');
    await tap('Tab', 'Tab');
    assert.equal(await evaluate('document.activeElement.textContent'), 'Trình đơn');
    await tap('Enter', 'Enter');
    await ax('MENU', 'dialog', 'Trình đơn');
    await tap('Escape', 'Escape');
    assert.equal(await evaluate('document.activeElement.textContent'), 'Trình đơn');
    await evaluate('document.querySelector("#gameCanvas").focus()');
  }
  await screenshot('in-world');
  pass('Real AUTH → JOIN → compact snapshot → ACK from roster; double-click and cancellation during AUTH, JOIN and sync fenced');

  await key('keyDown', 'KeyD', 'd');
  await until(() => frame().then(value => value?.x > initial.x + 15), 'movement');
  if (acceptance) {
    for (const source of [
      'document.querySelector(".world-hud button").focus()',
      'window.dispatchEvent(new Event("blur"))',
      'Object.defineProperty(document, "hidden", { configurable: true, value: true }); ' +
        'document.dispatchEvent(new Event("visibilitychange")); delete document.hidden;',
    ]) {
      const previous = (await trace()).at(-1).sent.length;
      await evaluate(source);
      await delay(150);
      const samples = (await trace()).at(-1).sent.slice(previous).filter(message => message.type === 'input');
      assert(samples.length > 1);
      assert(samples.at(-1).move.x === 0 && !samples.at(-1).action);
      await key('keyUp', 'KeyD', 'd');
      await evaluate('document.querySelector("#gameCanvas").focus()');
      await key('keyDown', 'KeyD', 'd');
    }
    pass('Tab and Enter operate the HUD, Escape restores opener focus, HUD focus/blur/hidden clear movement');
  }
  await tap('Escape', 'Escape');
  await until(() => evaluate('!!document.querySelector("dialog[open]")'), 'Escape menu');
  await screenshot('menu');
  const before = (await trace()).at(-1).sent.length;
  await tap('Digit2', '2');
  await tap('KeyE', 'e');
  await delay(220);
  const quiet = (await trace()).at(-1).sent.slice(before).filter(message => message.type === 'input');
  assert(quiet.length > 0);
  assert(quiet.every(message => message.move.x === 0 && message.move.y === 0 && !message.action));
  await click('Tiếp tục chơi');
  assert.equal(await evaluate('document.activeElement.id'), 'gameCanvas');
  const still = (await frame()).x;
  await evaluate(`document.querySelector('#gameCanvas').dispatchEvent(new KeyboardEvent('keydown', {
    code: 'KeyD', key: 'd', repeat: true, bubbles: true
  }))`);
  await delay(220);
  assert.equal((await frame()).x, still);
  await key('keyUp', 'KeyD', 'd');
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1000, y: 340 });
  await tap('Digit2', '2');
  await until(() => evaluate('worldProbe.volley'), 'authoritative projectile');
  if (acceptance) {
    await evaluate('worldProbe.frameTimes = []; worldProbe.longTasks = []');
    await delay(2000);
    result.performance = await evaluate(`(() => {
      const frameMs = worldProbe.frameTimes.slice(1).sort((a, b) => a - b);
      return { frameSampleCount: frameMs.length, frameP50Ms: frameMs[Math.floor(frameMs.length * .5)],
        frameP95Ms: frameMs[Math.floor(frameMs.length * .95)], longTasksMs: worldProbe.longTasks };
    })()`);
  }
  pass('Canvas movement and volley, menu neutral input, keyboard focus and no held action replay');

  await until(() => trace().then(items => items.at(-1).received.includes('auth_renew_result')), 'in-band renewal', 33_000);
  await send('Page.bringToFront');
  if (acceptance) {
    await evaluate('worldProbe.attackSeen = false');
    const previous = (await trace()).at(-1).sent.length;
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 1000, y: 340, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 1000, y: 340, button: 'left', clickCount: 1 });
    await until(() => trace().then(items => items.at(-1).sent.slice(previous).some(message => message.action === 'ATTACK')),
      'left mouse button sends attack');
    await until(() => evaluate('worldProbe.attackSeen && worldProbe.frame && !worldProbe.frame.attack'),
      'authoritative melee and lunge completed before sampling position');
    pass('Canvas mouse click sends attack input and the server simulates melee before the transport-drop fixture');
  }
  await evaluate('worldProbe.frame = undefined');
  const beforeDisconnect = await until(frame, 'current authoritative frame before disconnect');
  assert.equal(beforeDisconnect.id, initial.id);
  await tap('Escape', 'Escape');
  await close();
  await screen('RECONNECTING');
  if (acceptance) await ax('RECONNECTING', 'dialog', 'Mất kết nối');
  assert.match(await evaluate('document.querySelector(".world-retention").textContent'), /sát thương/);
  await screenshot('reconnecting');
  await screen('IN_WORLD');
  await send('Page.bringToFront');
  let resumed;
  try {
    resumed = await until(frame, 'resumed authoritative frame');
  } catch (error) {
    result.resumeDiagnostics = { resources: await state(), document: await evaluate(`({
      visibility: document.visibilityState, hasFocus: document.hasFocus(),
      vitals: document.querySelector('.world-vitals')?.textContent
    })`), transport: (await trace()).slice(-2).map(socket => ({
      entries: socket.entries, received: socket.received, inputCount: socket.sent.filter(message => message.type === 'input').length,
    })) };
    throw error;
  }
  assert.equal(resumed.id, initial.id);
  assert.deepEqual([resumed.x, resumed.hp], [beforeDisconnect.x, beforeDisconnect.hp]);
  assert.equal((await trace()).at(-1).entries[0].admission, 'resumed');
  assert.deepEqual(await state(), active);
  await screenshot('resumed');
  pass('Real renewal and reconnect preserve runtime UUID and resume through a new ACK');

  await tap('Escape', 'Escape');
  await leave();
  await screenshot('returned-roster');
  await select(names[1]);
  await enter();
  await status(/tài khoản đang có nhân vật/i);
  await screenshot('admission-conflict');
  await click('Hủy vào thế giới');
  await screen('CHARACTER_SELECT');
  assert.deepEqual(await state(), empty);
  await select(names[0]);
  await enter();
  await screen('IN_WORLD');
  assert.equal((await trace()).at(-1).entries[0].admission, 'resumed');
  await tap('Escape', 'Escape');
  await leave();
  if (acceptance) {
    // An autosave can already match the latest position while the entity is still retained.
    await delay(15_250);
    const committed = await until(async () => {
      const { rows: [row] } = await fixture.query('SELECT saved_x, saved_y, version FROM characters WHERE id = $1', [people[0].id]);
      return row.version > 0 && Math.abs(Number(row.saved_x) - resumed.x) < 1 && Math.abs(Number(row.saved_y) - resumed.y) < 1
        ? row : undefined;
    }, 'final committed position', 32_000);
    result.committedPosition = committed;
  } else await delay(7400);
  await select(names[0]);
  await enter();
  await screen('IN_WORLD');
  const fresh = (await trace()).at(-1).entries[0];
  assert.equal(fresh.admission, 'fresh');
  assert.notEqual(fresh.id, initial.id);
  pass('Voluntary leave and same-character reentry, retained account conflict for another character, and fresh after expiry');

  if (process.argv.includes('--stress')) {
    await tap('Escape', 'Escape');
    await leave();
    result.lifecycle = [];
    for (let cycle = 1; cycle <= 50; cycle++) {
      await select(names[0]);
      await enter();
      await screen('IN_WORLD');
      assert.deepEqual(await state(), active);
      const admission = (await trace()).at(-1).entries[0].admission;
      await tap('Escape', 'Escape');
      await leave();
      result.lifecycle.push({ cycle, admission, resourcesAfterExit: await state() });
    }
    await select(names[0]);
    await enter();
    await screen('IN_WORLD');
    pass('50 consecutive admission and roster cycles with one active runtime and zero probed resources after every exit');
  }
  const sizes = acceptance
    ? [[1920, 1080], [1600, 900], [1440, 900], [1366, 768], [1280, 720], [1024, 768], [640, 360]]
    : [[1600, 900], [1366, 768], [1280, 720], [640, 360]];
  for (const [width, height] of sizes) {
    await size(width, height);
    await until(() => evaluate(`document.querySelector('#gameCanvas').width === innerWidth &&
      document.querySelector('#gameCanvas').height === innerHeight`), 'canvas matches resized viewport');
    await tap('Escape', 'Escape');
    assert(await evaluate(`(() => {
      const d = document.querySelector('dialog[open]');
      const bounds = d.getBoundingClientRect();
      return bounds.top >= 0 && bounds.left >= 0 && bounds.bottom <= innerHeight && bounds.right <= innerWidth;
    })()`));
    await click('Tiếp tục chơi');
    result.viewports.push({ width, height });
  }
  await size(1280, 720);
  const { targetId } = await send('Target.createTarget', { url: 'chrome://settings/appearance', background: true });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const zoom = async factor => {
    await until(async () => (await send('Runtime.evaluate', { expression: 'typeof chrome.settingsPrivate?.setDefaultZoom === "function"',
      returnByValue: true }, sessionId)).result.value, 'Chrome zoom controls');
    const applied = await send('Runtime.evaluate', { expression: `chrome.settingsPrivate.setDefaultZoom(${factor})`,
      awaitPromise: true }, sessionId);
    assert.equal(applied.exceptionDetails, undefined);
    await until(() => evaluate(`devicePixelRatio === ${factor}`), 'game page zoom');
  };
  for (const factor of acceptance ? [1, 1.25, 1.5, 2] : [2]) {
    await zoom(factor);
    if (acceptance) {
      await tap('Escape', 'Escape');
      assert(await evaluate('document.querySelector("dialog[open]").scrollWidth <= document.querySelector("dialog[open]").clientWidth'));
      await click('Tiếp tục chơi');
      (result.zoomLevels ??= []).push(factor);
    }
  }
  await tap('Escape', 'Escape');
  assert.deepEqual(await evaluate('[innerWidth, innerHeight]'), [640, 360]);
  assert(await evaluate(`(() => {
    const d = document.querySelector('dialog[open]');
    const b = d.getBoundingClientRect();
    const button = d.querySelector('button:last-of-type');
    button.scrollIntoView({ block: 'end' });
    return b.top >= 0 && b.bottom <= innerHeight && d.scrollWidth <= d.clientWidth;
  })()`));
  await screenshot('menu-zoom');
  await click('Tiếp tục chơi');
  await zoom(1);
  await send('Target.closeTarget', { targetId });
  result.browserZoom = 2;
  const sessions = async () => (await fixture.query(`SELECT s.revoked_at FROM auth_sessions s JOIN accounts a ON a.id = s.account_id
    WHERE a.username = $1 ORDER BY s.created_at DESC LIMIT 1`, [username])).rows[0];
  await tap('Escape', 'Escape');
  await click('Đăng xuất');
  await screen('WELCOME');
  assert((await sessions()).revoked_at);
  assert.deepEqual(await state(), empty);
  if (acceptance) {
    await navigate(appOrigin);
    await screen('WELCOME');
    assert((await evaluate('phase36.requests')).includes('/api/auth/refresh'));
  }
  pass('In-world logout revokes the browser session in PostgreSQL, with zero live Canvas, RAF, input listeners or sockets');

  await click('Đăng nhập');
  await login(username, password);
  await screen('CHARACTER_SELECT');
  await select(names[0]);
  await enter();
  await screen('IN_WORLD');
  await close();
  await screen('RECONNECTING');
  if (acceptance) {
    const socketCount = (await trace()).length;
    await leave();
    await delay(2600);
    assert.equal((await trace()).length, socketCount);
    assert.deepEqual(await state(), empty);
    await select(names[0]);
    await enter();
    await screen('IN_WORLD');
    await close();
    await screen('RECONNECTING');
    pass('Voluntary departure during reconnect cancels the scheduled retry and returns to the roster');
  }
  await click('Đăng xuất');
  await screen('WELCOME');
  assert((await sessions()).revoked_at);
  assert.deepEqual(await state(), empty);

  await click('Đăng nhập');
  await login(username, password);
  await screen('CHARACTER_SELECT');
  await select(names[0]);
  await enter();
  await screen('IN_WORLD');
  const revoked = await fixture.query(`UPDATE auth_sessions SET revoked_at = NOW() WHERE id =
    (SELECT s.id FROM auth_sessions s JOIN accounts a ON a.id = s.account_id
    WHERE a.username = $1 ORDER BY s.created_at DESC LIMIT 1)`, [username]);
  assert.equal(revoked.rowCount, 1);
  await screen('SESSION_EXPIRED');
  if (acceptance) await ax('SESSION_EXPIRED', 'heading', 'Phiên đã hết hạn');
  assert.deepEqual(await state(), empty);
  await screenshot('session-expired');
  pass('Logout during reconnect and database-triggered terminal revocation do not reopen gameplay');

  await click('Đăng nhập');
  await login(username, password);
  await screen('CHARACTER_SELECT');
  await select(names[0]);
  const invalidated = await fixture.query(`UPDATE auth_sessions SET revoked_at = NOW() WHERE id =
    (SELECT s.id FROM auth_sessions s JOIN accounts a ON a.id = s.account_id
    WHERE a.username = $1 ORDER BY s.created_at DESC LIMIT 1)`, [username]);
  assert.equal(invalidated.rowCount, 1);
  await enter();
  await screen('SESSION_EXPIRED');
  assert.deepEqual(await state(), empty);
  assert(!(await trace()).at(-1).sent.some(message => message.type === 'join'));
  pass('Revocation before AUTH completes prevents JOIN and Canvas initialization');

  await click('Đăng nhập');
  await login(username, password);
  await screen('CHARACTER_SELECT');
  await select(names[0]);
  await stopBackend();
  expectSocketFailures(true);
  await evaluate('worldProbe.shortenRetries = true');
  const beforeOutage = (await trace()).length;
  const requestCount = await evaluate('phase36.requests.length');
  await enter();
  await screen('WORLD_FAILED');
  const failedSockets = (await trace()).slice(beforeOutage);
  assert.equal(failedSockets.length, 7);
  assert(failedSockets.every(socket => !socket.received.length && !socket.sent.length));
  assert.equal(await evaluate('phase36.requests.length'), requestCount);
  assert.deepEqual(await state(), empty);
  await screenshot('retry-exhausted');
  result.outageAttempts = failedSockets.length;
  result.isolatedSocketOutage = true;
  expectSocketFailures(false);
  await restartBackend();
  await leave();
  await select(names[0]);
  await stopBackend();
  await click('Luyện tập offline', 'a');
  await until(() => evaluate('location.search === "?mode=offline" && phase36.draws > 15'), 'offline after backend stop');
  assert.deepEqual(await evaluate('[phase36.requests, phase36.sockets]'), [[], []]);
  await screenshot('offline');
  pass('Real backend outage, six retries with shortened fixture delays, terminal cleanup, restored roster and offline independence');
  result.finalResources = empty;
}, options);
