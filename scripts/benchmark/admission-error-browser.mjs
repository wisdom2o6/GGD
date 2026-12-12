import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { createAccountRepository, createAuthSessionRepository, createCharacterRepository } from '../../src/server/db/repositories.ts';
import { MAX_PLAYERS, PLAYER_GROUND_MAX_SPEED } from '../../src/shared/config.ts';
import { createMeasurements, LoadClient } from './LoadClient.mjs';
import { runUiBrowser } from './ui-browser-fixture.mjs';

await runUiBrowser(process.argv[2] ?? 'benchmarks/results/phase37b/admission-browser', async browser => {
  const { result, fixture, appOrigin, fixtureBackendPort, issueFixtureAccess, navigate, screen,
    click, evaluate, send, fill, login, key, until, screenshot, pass } = browser;
  const username = 'admission_' + randomUUID().replaceAll('-', '').slice(0, 16);
  const tag = username.slice(-6);
  const password = randomUUID();
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `{
    const Socket = window.WebSocket;
    window.fixtureWebSocket = { failures: [], entries: [], live: 0 };
    window.WebSocket = class extends Socket {
      constructor(url, protocols) {
        super(url, protocols);
        if (new URL(url).pathname !== '/play') return;
        fixtureWebSocket.live++;
        this.addEventListener('close', () => fixtureWebSocket.live--, { once: true });
        this.addEventListener('message', event => {
          const packet = JSON.parse(event.data);
          if (packet.type === 'error') fixtureWebSocket.failures.push(packet.code);
          if (packet.type === 'welcome') fixtureWebSocket.entries.push({ id: packet.playerId, admission: packet.admission });
        });
      }
    };
  }` });
  await navigate(appOrigin);
  await screen('WELCOME');
  await click('Đăng ký');
  await screen('REGISTER');
  for (const [field, value] of Object.entries({ username, email: username + '@example.test', password, confirmPassword: password })) {
    await fill(field, value);
  }
  await click('Tạo tài khoản');
  await screen('LOGIN');
  await login(username, password);
  await screen('CHARACTER_SELECT');
  await click('Tạo nhân vật');
  await screen('CHARACTER_CREATE');
  await evaluate(`[...document.querySelectorAll('.class-choice')]
    .find(choice => choice.querySelector('strong').textContent === 'Kiếm Tu').click()`);
  await fill('characterName', 'Người Kiểm Thử ' + tag);
  await click('Xác nhận tạo nhân vật');
  await screen('CHARACTER_SELECT');
  const { rows: [owned] } = await fixture.query(`SELECT c.id, c.saved_x, c.saved_y, c.version
    FROM characters c JOIN accounts a ON a.id = c.account_id WHERE a.username = $1`, [username]);
  assert(owned);

  const prepareWorld = async () => {
    await evaluate('document.querySelector(".character-choice").click()');
    await until(() => evaluate(`[...document.querySelectorAll('button')]
      .some(button => button.textContent === 'Vào thế giới' && !button.disabled)`), 'verified character details');
  };
  const requestWorld = async () => {
    await prepareWorld();
    await click('Vào thế giới');
  };
  const wireFailure = (code, message) => until(() => evaluate(`fixtureWebSocket.failures.includes(${JSON.stringify(code)}) &&
    document.querySelector('.world-status')?.textContent.includes(${JSON.stringify(message)})`), code);
  const notPlaying = () => until(() => evaluate('fixtureWebSocket.live === 0 && document.querySelectorAll("canvas").length === 0'),
    'no active gameplay transport or Canvas');

  if (!process.argv.includes('--pending')) {
    const { rows: [catalog] } = await fixture.query(`SELECT c.id AS class_id, r.id AS realm_id, m.id AS map_id
      FROM character_classes c CROSS JOIN realms r CROSS JOIN maps m
      WHERE c.code = 'SWORD_CULTIVATOR' AND r.code = 'QI_REFINING' AND m.code = 'COMBAT_ARENA'`);
    const accounts = createAccountRepository(fixture);
    const sessions = createAuthSessionRepository(fixture);
    const characters = createCharacterRepository(fixture);
    const slots = [];
    try {
      // Normal authenticated clients with owned characters fill the documented capacity in the disposable backend.
      for (let i = 0; i < MAX_PLAYERS; i++) {
        const user = 'capacity_' + tag + '_' + i;
        const account = await accounts.create({ username: user, email: user + '@example.test', passwordHash: 'fixture-not-a-login-hash' });
        const expiry = new Date(Date.now() + 150_000);
        const session = await sessions.create({ accountId: account.id, expiresAt: expiry,
          refreshTokenHash: createHash('sha256').update(randomUUID()).digest('hex') });
        const { character } = await characters.create({ accountId: account.id, classId: catalog.class_id, realmId: catalog.realm_id,
          mapId: catalog.map_id, name: 'Kiếm ' + tag + ' ' + i, x: 320, y: 252,
          stats: { base_hp: 100, base_mp: 100, base_attack: 10, base_defense: 5, move_speed: PLAYER_GROUND_MAX_SPEED } });
        const { accessToken } = await issueFixtureAccess(account.id, session.id, expiry);
        const peer = new LoadClient(fixtureBackendPort, 'PVP', createMeasurements(), {
          format: 'compact', auth: { origin: appOrigin, token: accessToken, characterId: character.id },
          ...(appOrigin.startsWith('https:') && { endpoint: appOrigin.replace(/^https:/, 'wss:') }),
        });
        slots.push(peer);
        await peer.joined;
      }
      await requestWorld();
      await wireFailure('SERVER_FULL', 'Máy chủ đang đầy');
      assert.equal(await evaluate('document.querySelectorAll("canvas").length'), 0);
      await screenshot('server-full-backend');
      await click('Hủy vào thế giới');
      await screen('CHARACTER_SELECT');
      await notPlaying();
      result.capacity = slots.length;
      pass('SERVER_FULL came from the backend at the documented capacity and browser cancellation returned to the roster');
    } finally {
      await Promise.all(slots.map(peer => peer.close()));
    }
    return;
  }

  await requestWorld();
  await screen('IN_WORLD');
  await until(() => evaluate('phase36.draws > 15'), 'active rendering');
  await evaluate(`import('/src/client/Renderer.ts').then(({ Renderer }) => {
    const render = Renderer.prototype.renderOnline;
    Renderer.prototype.renderOnline = function (snapshot, id, ...args) {
      window.fixtureCharacter = snapshot.players.find(player => player.id === id);
      return render.call(this, snapshot, id, ...args);
    };
  })`);
  const initial = await until(() => evaluate('window.fixtureCharacter?.x'), 'initial authoritative X');
  await key('keyDown', 'KeyD', 'd');
  await until(() => evaluate(`window.fixtureCharacter?.x > ${initial + 12}`), 'server movement');
  await key('keyUp', 'KeyD', 'd');
  await delay(200);
  await key('keyDown', 'Escape', 'Escape');
  await key('keyUp', 'Escape', 'Escape');
  await click('Về danh sách nhân vật');
  await screen('CHARACTER_SELECT');
  await notPlaying();
  // Details use FOR SHARE. Verify ownership before taking the controlled row lock.
  await prepareWorld();

  let release;
  let locked;
  const latch = new Promise(resolve => { release = resolve; });
  const acquired = new Promise(resolve => { locked = resolve; });
  const writer = fixture.transaction(async sql => {
    await sql.query('SELECT id FROM characters WHERE id = $1 FOR UPDATE', [owned.id]);
    locked();
    await Promise.race([latch, delay(6500)]);
  });
  try {
    await Promise.race([acquired, writer]);
    await delay(2200);
    await click('Vào thế giới');
    await wireFailure('CHARACTER_SAVE_PENDING', 'Máy chủ đang xử lý lượt lưu trước');
    assert.equal(await evaluate('document.querySelectorAll("canvas").length'), 0);
    await screenshot('save-pending-backend');
    release();
    await writer;
    await screen('IN_WORLD');
    const { rows: [committed] } = await fixture.query('SELECT saved_x, saved_y, version FROM characters WHERE id = $1', [owned.id]);
    assert(committed.version > owned.version && committed.saved_x > initial + 12);
    const fresh = await evaluate('fixtureWebSocket.entries.at(-1)');
    assert.equal(fresh.admission, 'fresh');
    assert.notEqual(fresh.id, await evaluate('fixtureWebSocket.entries.at(-2).id'));
    await until(() => evaluate(`Math.abs(window.fixtureCharacter?.x - ${committed.saved_x}) < 0.02`), 'reload committed X');
    result.committed = committed;
    await key('keyDown', 'Escape', 'Escape');
    await key('keyUp', 'Escape', 'Escape');
    await click('Về danh sách nhân vật');
    await screen('CHARACTER_SELECT');
    await notPlaying();
    pass('Real final-save barrier rejected browser admission, released after the row lock, and loaded committed position once');
  } finally {
    release();
    await writer;
  }
}, { https: process.argv.includes('--https'), seedAdmission: true, backend: { CHARACTER_GRACE_MS: '2000', CHARACTER_COMBAT_LIMIT_MS: '2500',
  CHARACTER_COMBAT_QUIET_MS: '300' } });
