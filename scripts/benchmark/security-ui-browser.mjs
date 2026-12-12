import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { runUiBrowser } from './ui-browser-fixture.mjs';

// Only the world lifecycle event source is substituted. HTTP, auth and the roster use the test backend.
await runUiBrowser(process.argv[2] ?? 'benchmarks/results/phase37a/ui-fixture', async browser => {
  const { result, fixture, appOrigin, navigate, screen, click, fill, login, evaluate, until, screenshot, pass } = browser;
  result.scope = 'WorldFlow UI events are synthetic. Account and character HTTP use isolated PostgreSQL.';
  const username = 'sec_ui_' + randomUUID().replaceAll('-', '').slice(0, 20);
  const password = randomUUID() + ' Fixture';
  await navigate(appOrigin);
  await screen('WELCOME');
  await click('Đăng ký');
  await screen('REGISTER');
  await fill('username', username);
  await fill('email', username + '@example.test');
  await fill('password', password);
  await fill('confirmPassword', password);
  await click('Tạo tài khoản');
  await screen('LOGIN');
  await login(username, password);
  await screen('CHARACTER_SELECT');
  await click('Tạo nhân vật');
  await screen('CHARACTER_CREATE');
  await evaluate(`[...document.querySelectorAll('.class-choice')]
    .find(choice => choice.querySelector('strong').textContent === 'Kiếm Tu').click()`);
  await fill('characterName', 'Kiếm Vân');
  await click('Xác nhận tạo nhân vật');
  await screen('CHARACTER_SELECT');

  await evaluate(`import('/src/client/ui/WorldFlow.ts').then(({ WorldFlow }) => {
    const enter = WorldFlow.prototype.enter;
    WorldFlow.prototype.enter = function (entry) {
      const originalLaunch = this.launch;
      this.launch = (_entry, signal, observe) => {
        signal.throwIfAborted();
        window.reportFixtureWorld = observe;
        return Promise.resolve({ stop() {}, setMenu() {} });
      };
      try { return enter.call(this, entry); }
      finally { this.launch = originalLaunch; }
    };
  })`);

  async function enter() {
    await evaluate('document.querySelector(".character-choice").click()');
    await until(() => evaluate(`[...document.querySelectorAll('button')]
      .some(button => button.textContent === 'Vào thế giới' && !button.disabled)`), 'verified owned character');
    await click('Vào thế giới');
    await screen('WORLD_LOADING');
  }

  for (const [reason, text] of [
    ['SERVER_FULL', 'Máy chủ đang đầy.'],
    ['CHARACTER_SAVE_PENDING', 'Máy chủ đang xử lý lượt lưu trước của tài khoản.'],
  ]) {
    await enter();
    await evaluate(`reportFixtureWorld({ phase: 'retrying', reason: ${JSON.stringify(reason)}, delayMs: 3000 })`);
    const retry = await evaluate('document.querySelector(".world-status").textContent');
    assert(retry.includes(text));
    assert(retry.includes('3 giây'));
    await screenshot(reason.toLowerCase() + '-retry');
    await evaluate(`reportFixtureWorld({ phase: 'failed', reason: ${JSON.stringify(reason)}, exhausted: true })`);
    await screen('WORLD_FAILED');
    assert((await evaluate('document.querySelector("[role=alert].world-status").textContent')).includes('Đã hết lượt'));
    await screenshot(reason.toLowerCase() + '-failed');
    await click('Về danh sách nhân vật');
    await screen('CHARACTER_SELECT');
    assert.deepEqual(await evaluate('[phase36.sockets.length, document.querySelectorAll("canvas").length]'), [0, 0]);
    pass(reason + ' localized retry, terminal feedback and roster recovery (synthetic UI events)');
  }

  const expired = await fixture.query(`UPDATE auth_sessions SET expires_at = NOW() WHERE id =
    (SELECT s.id FROM auth_sessions s JOIN accounts a ON a.id = s.account_id
     WHERE a.username = $1 ORDER BY s.created_at DESC LIMIT 1)`, [username]);
  assert.equal(expired.rowCount, 1);
  await navigate(appOrigin);
  await screen('WELCOME');
  await click('Đăng nhập');
  await screen('LOGIN');
  await login(username, password);
  await screen('CHARACTER_SELECT');
  assert.equal(await evaluate('document.querySelectorAll(".character-choice").length'), 1);
  pass('Real expired PostgreSQL session cannot restore on reload; new login restores the owned roster');
});
