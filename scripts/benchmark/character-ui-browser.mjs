import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { runUiBrowser } from './ui-browser-fixture.mjs';

await runUiBrowser(process.argv[2] ?? 'benchmarks/results/phase36b/browser', async browser => {
  const { result, fixture, appOrigin, until, pass, send, evaluate, screen, click, navigate,
    size, screenshot, fill, key, login, checkQuiet, stopBackend, restartBackend } = browser;
  const suffix = randomUUID().replaceAll('-', '').slice(0, 12);
  const first = 'roster_a_' + suffix;
  const second = 'roster_b_' + suffix;
  const password = randomUUID() + ' Nhân vật ';
  const error = pattern => until(() => evaluate('document.querySelector(".character-error")?.textContent')
    .then(value => pattern.test(value ?? '')), 'character feedback ' + pattern);

  async function fixturePost(path, body, token) {
    return fetch(appOrigin + path, {
      method: 'POST', headers: { Origin: appOrigin, 'Content-Type': 'application/json',
        ...(token && { Authorization: 'Bearer ' + token }) },
      body: JSON.stringify(body), signal: AbortSignal.timeout(5000),
    });
  }
  async function register(username) {
    const response = await fixturePost('/api/auth/register', {
      username, email: username + '@example.test', password, confirmPassword: password,
    });
    assert.equal(response.status, 201);
  }
  async function fixtureToken(identifier) {
    const response = await fixturePost('/api/auth/login', { identifier, password });
    assert.equal(response.status, 200);
    return (await response.json()).accessToken;
  }
  async function classChoice(name) {
    await evaluate(`[...document.querySelectorAll('.class-choice')].find(button =>
      button.querySelector('strong').textContent === ${JSON.stringify(name)}).click()`);
  }
  async function select(name) {
    await evaluate(`[...document.querySelectorAll('.character-choice')].find(button =>
      button.querySelector('strong').textContent === ${JSON.stringify(name)}).click()`);
    await until(() => evaluate('document.querySelector(".character-name")?.textContent')
      .then(value => value === name), 'detail for ' + name);
  }
  async function enterCreate() {
    await click('Tạo nhân vật');
    await screen('CHARACTER_CREATE');
  }
  async function create(name) {
    await classChoice('Kiếm Tu');
    await fill('characterName', name);
    await click('Xác nhận tạo nhân vật');
  }
  const submitDisabled = () => evaluate('document.querySelector(".character-creation [type=submit]").matches(":disabled")');
  const rosterCount = () => evaluate('document.querySelector(".character-roster h2")?.textContent');

  await register(first);
  await register(second);
  await navigate(appOrigin);
  await screen('WELCOME');
  assert.deepEqual(await checkQuiet(), { sockets: 0, gameplayListeners: 0, draws: 0, canvas: false, characterRequests: 0 });
  await screenshot('welcome');
  await click('Đăng nhập');
  await login(first, password);
  await screen('CHARACTER_SELECT');
  assert.equal(await rosterCount(), 'Nhân vật · 0/3');
  assert.equal(await evaluate('document.querySelector(".character-account").textContent'), 'Tài khoản · ' + first);
  const initialRequests = await evaluate('phase36.requests.filter(path => path.startsWith("/api/characters")).sort()');
  assert.deepEqual(initialRequests, ['/api/characters', '/api/characters/classes', '/api/characters/realms']);
  await screenshot('empty-roster');
  pass('Authenticated empty roster and authoritative quota with one read per endpoint');

  await enterCreate();
  assert.equal(await evaluate('document.querySelectorAll(".class-choice").length'), 3);
  for (const [name, shot] of [['Pháp Tu', 'spell'], ['Trận Sư', 'formation'], ['Kiếm Tu', 'sword']]) {
    await classChoice(name);
    assert.equal(await submitDisabled(), name !== 'Kiếm Tu');
    const text = await evaluate('document.querySelector(".class-description").textContent');
    assert.match(text, /Luyện Khí, Trúc Cơ, Kim Đan/);
    assert.match(text, name === 'Kiếm Tu' ? /Có thể tạo/ : /chưa mở tạo/);
    await screenshot('preview-' + shot);
  }
  await screenshot('creation');
  const beforeValidation = await evaluate('phase36.requests.length');
  await fill('characterName', '<b>Gió</b>');
  await click('Xác nhận tạo nhân vật');
  assert.equal(await evaluate('document.querySelector("#character-name").getAttribute("aria-invalid")'), 'true');
  assert.equal(await evaluate('document.activeElement.id'), 'character-name');
  assert.equal(await evaluate('phase36.requests.length'), beforeValidation);
  await screenshot('validation');
  const name = 'Kiếm Vân';
  await fill('characterName', name.normalize('NFD'));
  assert.equal(await evaluate('document.querySelector("#character-name-count").textContent'), '8 / 32 ký tự');
  await evaluate(`const field = document.querySelector('#character-name');
    field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    field.form.requestSubmit();`);
  await key('keyDown', 'Enter', 'Enter');
  await key('keyUp', 'Enter', 'Enter');
  assert.equal(await evaluate('phase36.requests.length'), beforeValidation);
  await evaluate(`document.querySelector('#character-name').dispatchEvent(
    new CompositionEvent('compositionend', { bubbles: true }))`);
  await click('Xác nhận tạo nhân vật');
  await screen('CHARACTER_SELECT');
  await until(() => evaluate('document.querySelector(".character-name")?.textContent === "Kiếm Vân"'), 'newly selected Vietnamese name');
  assert.equal(await rosterCount(), 'Nhân vật · 1/3');
  const { rows: [stats] } = await fixture.query(
    'SELECT c.id, c.account_id, c.name, c.level, c.experience, c.realm_stage, s.* FROM characters c JOIN character_stats s ON s.character_id = c.id WHERE c.name = $1', [name]);
  assert(stats?.id);
  const literals = [stats.level, stats.experience, stats.base_hp, stats.base_mp, stats.base_attack, stats.base_defense,
    stats.critical_rate, '×' + stats.critical_damage, stats.move_speed].map(String);
  assert.deepEqual(await evaluate('[...document.querySelectorAll(".character-stats dd")].map(cell => cell.textContent)'), literals);
  await screenshot('selected-details');
  pass('Real catalog, three SVG previews, invalid markup, IME guard, NFC creation, owned selection and base stats match PostgreSQL');

  await enterCreate();
  await create(name);
  await error(/Tên nhân vật đã được sử dụng/);
  await screenshot('name-conflict');
  await evaluate(`const send = window.fetch;
    window.fetch = async (path, options) => {
      const response = await send(path, options);
      if (String(path) === '/api/characters' && options.method === 'POST' && response.status === 201) {
        window.fetch = send;
        throw new TypeError('fixture transport interruption');
      }
      return response;
    };`);
  await create('Thanh Lam');
  await error(/Chưa xác nhận được kết quả/);
  assert(await submitDisabled());
  assert.equal((await fixture.query("SELECT count(*)::int AS total FROM characters WHERE name = 'Thanh Lam'")).rows[0].total, 1);
  await screenshot('uncertain-creation');
  await click('Tải lại danh sách');
  await screen('CHARACTER_SELECT');
  assert.equal(await rosterCount(), 'Nhân vật · 2/3');

  await enterCreate();
  const external = await fixtureToken(first);
  const classId = (await fixture.query("SELECT id FROM character_classes WHERE code = 'SWORD_CULTIVATOR'")).rows[0].id;
  assert.equal((await fixturePost('/api/characters', { name: '<b>Gió</b>', classId }, external)).status, 400);
  assert.equal((await fixturePost('/api/characters', { name: 'Sương Trắng', classId }, external)).status, 201);
  await create('Bạch Vân');
  await screen('CHARACTER_SELECT');
  assert.equal(await rosterCount(), 'Nhân vật · 3/3');
  assert.equal(await evaluate('[...document.querySelectorAll("button")].find(b => b.textContent === "Tạo nhân vật").disabled'), true);
  assert.equal((await fixture.query('SELECT count(*)::int AS total FROM characters WHERE account_id = $1', [stats.account_id])).rows[0].total, 3);
  await screenshot('full-quota');
  pass('Duplicate name, real commit with simulated lost response, explicit reconciliation and stale cross-session quota');

  const markup = '<b>Kiếm Vân</b>';
  await fixture.query('UPDATE characters SET name = $1, experience = $2 WHERE id = $3', [markup, '9007199254740993', stats.id]);
  await click('Tải lại danh sách');
  await screen('CHARACTER_SELECT');
  await select(markup);
  assert.equal(await evaluate('document.querySelector(".character-name b")'), null);
  assert.equal(await evaluate('document.querySelectorAll(".character-stats dd")[1].textContent'), '9007199254740993');
  await select('Thanh Lam');
  assert.match(await evaluate('document.querySelector("[aria-pressed=true] .selection-label").textContent'), /Đang chọn/);
  await screenshot('roster');
  pass('Literal markup display, exact BIGINT and selection keyed to owned Character ID');

  for (const [width, height] of [[1920, 1080], [1600, 900], [1366, 768], [1280, 720], [390, 640], [640, 360]]) {
    await size(width, height);
    const geometry = await evaluate(`(() => {
      const target = document.querySelector('.screen-footer button');
      target.scrollIntoView({ block: 'end' });
      const bounds = target.getBoundingClientRect();
      return { width: innerWidth, height: innerHeight, overflow: document.documentElement.scrollWidth >
        document.documentElement.clientWidth, reachable: bounds.top >= -1 && bounds.bottom <= innerHeight + 1 };
    })()`);
    assert.deepEqual(geometry, { width, height, overflow: false, reachable: true });
    result.viewports.push(geometry);
  }

  await size(1280, 720);
  await navigate('chrome://settings/appearance');
  await until(() => evaluate('typeof chrome.settingsPrivate?.setDefaultZoom === "function"'), 'Chrome zoom settings');
  await evaluate('chrome.settingsPrivate.setDefaultZoom(2)');
  await navigate(appOrigin);
  await screen('CHARACTER_SELECT');
  assert.equal(await rosterCount(), 'Nhân vật · 3/3');
  assert.deepEqual(await evaluate('[devicePixelRatio, innerWidth, innerHeight]'), [2, 640, 360]);
  await click('Đăng xuất');
  await screen('WELCOME');
  assert.equal(await evaluate('document.querySelectorAll(".character-choice").length'), 0);
  await click('Đăng nhập');
  await login(second, password);
  await screen('CHARACTER_SELECT');
  assert.equal(await rosterCount(), 'Nhân vật · 0/3');
  assert.equal(await evaluate('document.querySelector(".character-account").textContent'), 'Tài khoản · ' + second);
  await enterCreate();
  await classChoice('Kiếm Tu');
  await fill('characterName', 'Thanh Phong');
  const formAtZoom = await evaluate(`(() => {
    const submit = document.querySelector('.character-creation [type=submit]');
    submit.scrollIntoView({ block: 'end' });
    return { overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      bottom: Math.ceil(submit.getBoundingClientRect().bottom), height: innerHeight };
  })()`);
  assert(!formAtZoom.overflow && formAtZoom.bottom <= formAtZoom.height + 1);
  result.browserZoom = 2;
  await screenshot('creation-zoom');
  await click('Về danh sách nhân vật');
  await screen('CHARACTER_SELECT');
  assert.equal(await evaluate('phase36.requests.filter(path => path === "/api/characters/classes").length'), 2);
  const other = await fixtureToken(second);
  const foreign = await fetch(appOrigin + '/api/characters/' + stats.id, { headers: { Authorization: 'Bearer ' + other } });
  assert.equal(foreign.status, 404);
  const { value: eventCounts } = await send('Runtime.evaluate', {
    expression: 'JSON.stringify(phase36.requests)', returnByValue: true,
  }).then(response => response.result);
  result.accountSwitchRequests = JSON.parse(eventCounts);
  const quiet = await checkQuiet();
  assert.deepEqual({ ...quiet, characterRequests: 0 },
    { sockets: 0, gameplayListeners: 0, draws: 0, canvas: false, characterRequests: 0 });
  result.characterScreenResources = quiet;
  pass('Reload restores only owned roster, logout/account switch clears prior rows, 404 ownership and six sizes plus 200% zoom');

  await stopBackend();
  await click('Tải lại danh sách');
  await screen('CHARACTER_LOADING');
  await error(/Không thể tải|xác thực/);
  assert.equal(await evaluate('document.querySelector(".character-roster")'), null);
  await screenshot('api-failure');
  await restartBackend();
  await click('Thử tải lại');
  await screen('CHARACTER_SELECT');
  assert.equal(await rosterCount(), 'Nhân vật · 0/3');
  assert.equal(await evaluate('localStorage.length + sessionStorage.length'), 0);
  await stopBackend();
  await click('Luyện tập offline', 'a');
  await until(() => evaluate('location.search === "?mode=offline" && phase36.draws > 15'), 'offline renders with backend stopped');
  assert.deepEqual(await evaluate('[phase36.requests, phase36.sockets]'), [[], []]);
  await screenshot('offline');
  pass('Actual backend outage, explicit roster retry after restart, and offline rendering with zero network requests');
});
