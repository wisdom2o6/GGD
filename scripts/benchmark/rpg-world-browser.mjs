import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { runUiBrowser } from './ui-browser-fixture.mjs';

function observeForest() {
  const Native = window.WebSocket;
  window.forestProbe = { welcomes: [], latest: undefined, progress: undefined, spent: false, wins: 0, moves: 0 };
  window.WebSocket = class extends Native {
    constructor(...args) {
      super(...args);
      if (new URL(args[0]).pathname !== '/play') return;
      const probe = window.forestProbe;
      probe.socket = this;
      this.addEventListener('message', event => {
        const packet = JSON.parse(event.data);
        if (packet.type === 'welcome') probe.welcomes.push(packet);
        if (packet.type === 'character_progress') {
          probe.progress = packet.progress;
          if (packet.gained) probe.wins++;
        }
        if (packet.t !== 's1' || !packet.e) return;
        const id = probe.welcomes.at(-1)?.playerId;
        const index = packet.p.findIndex(row => row[0] === id);
        if (index < 0) return;
        const [, x, y, , , sequence, , , hp, maxHp] = packet.p[index];
        const [, level, mp, maxMp] = packet.b.find(row => row[0] === index);
        probe.moves = sequence;
        if (mp < 90) probe.spent = true;
        probe.latest = { x, y, hp, maxHp, mp, maxMp, level, enemies: packet.e };
      });
    }
  };
}

await runUiBrowser(process.argv[2] ?? 'benchmarks/results/rpg-world/browser', async browser => {
  const { result, fixture, appOrigin, until, pass, send, evaluate, screen, click, navigate, size, screenshot, login, key } = browser;
  const username = 'forest_' + randomUUID().replaceAll('-', '').slice(0, 16);
  const password = randomUUID() + ' RPG';
  const name = 'Kiếm Lâm';
  const post = (path, body, token) => fetch(appOrigin + path, {
    method: 'POST', headers: { Origin: appOrigin, 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
    body: JSON.stringify(body), signal: AbortSignal.timeout(5000),
  });
  assert.equal((await post('/api/auth/register', { username, email: username + '@example.test', password, confirmPassword: password })).status, 201);
  const signed = await post('/api/auth/login', { identifier: username, password });
  assert.equal(signed.status, 200);
  const { accessToken } = await signed.json();
  const created = await post('/api/characters', { name, classId: 1 }, accessToken);
  assert.equal(created.status, 201);
  const { id } = await created.json();
  const sample = async () => (await fixture.query(`SELECT level, experience, map_id, version, saved_x, saved_y
    FROM characters WHERE id = $1`, [id])).rows[0];
  const original = await sample();
  const select = () => evaluate(`Array.from(document.querySelectorAll('.character-choice')).find(choice =>
    choice.querySelector('strong').textContent === ${JSON.stringify(name)}).click()`);

  await send('Page.addScriptToEvaluateOnNewDocument', { source: '(' + observeForest.toString() + ')()' });
  await size(960, 720);
  await navigate(appOrigin);
  await screen('WELCOME');
  await click('Đăng nhập');
  await screen('LOGIN');
  await login(username, password);
  await screen('CHARACTER_SELECT');
  await select();
  await until(() => evaluate("Array.from(document.querySelectorAll('button')).some(b => b.textContent === 'Vào Bích Lâm' && !b.disabled)"),
    'verified character selection');
  await click('Vào Bích Lâm');
  await screen('IN_WORLD');
  await until(() => evaluate('forestProbe.latest?.hp === 100 && forestProbe.progress?.level === 1'), 'loaded Forest character');
  assert.equal(await evaluate('forestProbe.welcomes[0].map'), 'JADE_FOREST');
  await until(() => evaluate("document.querySelector('.rpg-hud').textContent.includes('0/40')"), 'authoritative HUD');
  await screenshot('forest-spawn');
  pass('Browser login, roster selection, Forest admission and server-driven vitals');

  await evaluate("document.querySelector('canvas').focus()");
  await key('keyDown', 'KeyD', 'd');
  await until(() => evaluate('forestProbe.latest.x > 565'), 'camera follows east beyond viewport center');
  await key('keyUp', 'KeyD', 'd');
  await until(() => evaluate("forestProbe.latest.enemies[0].state === 'CHASE' || forestProbe.latest.enemies[0].state === 'ATTACK'"),
    'enemy encounter');
  await size(940, 720);
  const aimEnemy = async () => {
    const point = await evaluate(`(() => {
      const { x, y, enemies } = forestProbe.latest;
      const maxX = 2400 - innerWidth;
      const maxY = 2400 - innerHeight;
      return { x: enemies[0].x - Math.max(0, Math.min(maxX, x - innerWidth / 2)),
        y: enemies[0].y - Math.max(0, Math.min(maxY, y - innerHeight / 2)) };
    })()`);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
    return point;
  };
  await aimEnemy();
  await key('keyDown', 'Digit2', '2');
  await key('keyUp', 'Digit2', '2');
  await until(() => evaluate('forestProbe.spent && forestProbe.latest.enemies[0].hp < 48'), 'volley MP debit and enemy hit');
  await screenshot('forest-combat');
  for (let i = 0; i < 32 && !await evaluate('forestProbe.wins'); i++) {
    const point = await aimEnemy();
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point });
    await delay(155);
  }
  await until(() => evaluate("forestProbe.wins === 1 && document.querySelector('.rpg-hud').textContent.includes('5/60')"),
    'committed EXP and level up');
  const advanced = await sample();
  assert.deepEqual(advanced, { ...original, experience: '5', level: 2 });
  await click('Chỉ số nhân vật', 'summary');
  assert.equal(await evaluate("document.querySelector('.rpg-hud details').open"), true);
  await screenshot('forest-level-up');
  pass('Movement across camera boundary, viewport resize, cursor-aimed volley and melee, +45 EXP committed once');

  const playerId = await evaluate('forestProbe.welcomes.at(-1).playerId');
  await evaluate("forestProbe.socket.close(4002, 'Loopback fixture')");
  await screen('RECONNECTING');
  await screen('IN_WORLD');
  await until(() => evaluate("forestProbe.welcomes.at(-1).admission === 'resumed' && forestProbe.latest.level === 2"),
    'same-entity Forest resume');
  assert.equal(await evaluate('forestProbe.welcomes.at(-1).playerId'), playerId);
  assert.equal(await evaluate('forestProbe.wins'), 1);
  pass('Reconnect resumes the same Forest entity and replenishes no reward');

  await key('keyDown', 'Escape', 'Escape');
  await key('keyUp', 'Escape', 'Escape');
  await click('Về danh sách nhân vật');
  await screen('CHARACTER_SELECT');
  await select();
  await until(() => evaluate("Array.from(document.querySelectorAll('button')).some(b => b.textContent === 'Vào Bích Lâm' && !b.disabled)"),
    'roster selection after leaving');
  await click('Vào Bích Lâm');
  await screen('IN_WORLD');
  await until(() => evaluate("forestProbe.welcomes.at(-1).admission === 'fresh' && forestProbe.latest.level === 2 && document.querySelector('.rpg-hud').textContent.includes('5/60')"),
    'fresh admission reloads persisted progress');
  assert.notEqual(await evaluate('forestProbe.welcomes.at(-1).playerId'), playerId);
  assert.deepEqual(await sample(), advanced);
  const ledger = await fixture.query('SELECT experience_awarded FROM character_experience_rewards WHERE character_id = $1', [id]);
  assert.deepEqual(ledger.rows, [{ experience_awarded: '45' }]);
  result.rpg = { savedArenaPosition: [advanced.saved_x, advanced.saved_y], level: advanced.level, exp: advanced.experience,
    wins: await evaluate('forestProbe.wins'), latest: await evaluate('forestProbe.latest') };
  await screenshot('forest-persisted');
  pass('Escape to roster and fresh re-entry reload EXP with the original arena checkpoint intact');
}, { backend: { CHARACTER_GRACE_MS: '6500', CHARACTER_COMBAT_LIMIT_MS: '10000', CHARACTER_COMBAT_QUIET_MS: '1500' } });
