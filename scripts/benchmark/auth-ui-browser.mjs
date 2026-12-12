import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { runUiBrowser } from './ui-browser-fixture.mjs';

const https = process.argv.includes('--https');

await runUiBrowser(process.argv[2] ?? 'benchmarks/results/phase36b/auth-regression', async browser => {
  const { result, fixture, appOrigin, until, pass, send, evaluate, screen, alert, click, navigate, size, screenshot, fill, key, login, checkQuiet, stopBackend } = browser;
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
  await alert(/không thể tạo tài khoản với thông tin đã nhập/i);
  await screenshot('account-conflict');
  await click('Đã có tài khoản? Đăng nhập');
  await login(username, 'wrong-password-long-enough');
  await alert(/mật khẩu không đúng/);
  await screenshot('invalid-login');
  pass('Real registration, generic conflict, password visibility and incorrect credentials');

  await login(email.toUpperCase(), password);
  await screen('CHARACTER_SELECT');
  assert.equal(await evaluate('document.querySelector(".character-account").textContent'), 'Tài khoản · ' + username);
  await screenshot('lobby');
  const cookies = (await send('Network.getCookies', { urls: [appOrigin + '/api/auth/refresh'] })).cookies;
  const refresh = cookies.find(cookie => cookie.name === 'ggd_refresh');
  assert(refresh?.httpOnly);
  assert.equal(refresh.sameSite, 'Strict');
  assert.equal(refresh.path, '/api/auth');
  assert.equal(refresh.secure, https);
  result.cookie = { httpOnly: refresh.httpOnly, sameSite: refresh.sameSite, path: refresh.path, secure: refresh.secure };
  assert.deepEqual(await evaluate('[localStorage.length, sessionStorage.length, document.cookie]'), [0, 0, '']);
  assert.deepEqual(await checkQuiet(), { sockets: 0, gameplayListeners: 0, draws: 0, canvas: false, characterRequests: 3 });

  await send('Page.reload');
  await screen('CHARACTER_SELECT');
  assert.deepEqual((await evaluate('phase36.requests')).slice(0, 3), ['/api/auth/refresh', '/api/auth/session', '/api/characters']);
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

  const requestsBeforeNavigation = (await checkQuiet()).characterRequests;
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
  assert.deepEqual(await checkQuiet(), {
    sockets: 0, gameplayListeners: 0, draws: 0, canvas: false, characterRequests: requestsBeforeNavigation,
  });
  await login(username, password);
  await screen('CHARACTER_SELECT');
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
  await screen('CHARACTER_SELECT');
  pass('Responsive registration at four desktop sizes and two narrower layouts, plus 200% Chrome browser zoom');

  await stopBackend();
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
}, { https });
