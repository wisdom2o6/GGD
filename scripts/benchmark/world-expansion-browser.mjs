import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { runUiBrowser } from './ui-browser-fixture.mjs';

function installProbe() {
  const Native = window.WebSocket;
  const p = window.regionProbe = { frames: 0 };
  window.WebSocket = class extends Native {
    constructor(...args) {
      super(...args);
      if (new URL(args[0]).pathname !== '/play') return;
      p.socket = this;
      this.addEventListener('message', ({ data }) => {
        const f = JSON.parse(data);
        if (f.type === 'error') p.serverError = f.code;
        if (f.type === 'welcome') { p.id = f.playerId; p.admission = f.admission; p.welcomeMap = f.map; }
        if (f.type === 'map_ready') p.transfer = f.generation;
        if (f.type === 'travel_rejected') p.travelError = f.reason;
        if (f.type === 'inventory_state') p.inventory = f.inventory;
        if (f.type === 'quest_state') p.journal = f.journal;
        if (f.type === 'character_progress') p.progress = f.progress;
        if (f.t !== 's1' || !f.e) return;
        p.frames++;
        p.map = f.w;
        const index = f.p.findIndex(row => row[0] === p.id);
        const row = f.p[index];
        if (row) p.own = { x: row[1], y: row[2], hp: row[8] };
        p.enemies = f.e;
      });
    }
  };
}

await runUiBrowser(process.argv[2] ?? 'benchmarks/results/world-expansion/browser-' + Date.now(), async browser => {
  const { fixture, appOrigin, send, evaluate, screen, until, click, navigate, size, screenshot, fill, key, login, pass } = browser;
  const username = 'regions_' + randomUUID().replaceAll('-', '').slice(0, 14);
  const password = randomUUID() + ' test fixture';
  const character = 'Linh Cơ Thử';
  const registered = await fetch(appOrigin + '/api/auth/register', { method: 'POST',
    headers: { Origin: appOrigin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, email: username + '@example.test', password, confirmPassword: password }),
  });
  assert.equal(registered.status, 201);
  const ready = (expression, label, timeout) => until(() => evaluate(expression), label, timeout);
  const tap = async (scan, value) => { await key('keyDown', scan, value); await key('keyUp', scan, value); };
  const focus = () => evaluate("document.querySelector('#gameCanvas').focus()");
  const move = async (axis, goal, tolerance = 32) => {
    const coordinate = () => evaluate('regionProbe.own.' + axis);
    const start = await coordinate();
    if (Math.abs(start - goal) <= tolerance) return;
    const positive = start < goal;
    const char = axis === 'x' ? (positive ? 'd' : 'a') : (positive ? 's' : 'w');
    const code = 'Key' + char.toUpperCase();
    await key('keyDown', code, char);
    try { await until(async () => positive ? (await coordinate()) >= goal - tolerance : (await coordinate()) <= goal + tolerance, 'walk ' + axis + ' to ' + goal); }
    catch (error) {
      browser.result.walkDiagnostic = { axis, goal, start, current: await evaluate('regionProbe.own'),
        openPanels: await evaluate("[...document.querySelectorAll('dialog[open]')].map(el=>el.className)") };
      throw error;
    } finally { await key('keyUp', code, char); }
    await delay(120);
  };
  const travel = async (map, name) => {
    browser.result.lastPortal = { destination: map, own: await evaluate('regionProbe.own') };
    await ready("!document.querySelector('.region-tools button:nth-of-type(2)').hidden", 'portal in range');
    for (let attempt = 0; attempt < 10; attempt++) {
      if (await evaluate(`regionProbe.map === '${map}' && document.querySelector('.region-tools strong').textContent.includes(${JSON.stringify(name)})`)) return;
      await tap('KeyF', 'f');
      await delay(650);
    }
    assert.fail('Portal failed: ' + JSON.stringify(await evaluate('({map:regionProbe.map, error:regionProbe.travelError, own:regionProbe.own})')));
  };
  const talk = async name => {
    browser.result.lastNpc = { name, own: await evaluate('regionProbe.own'), prompt: await evaluate("document.querySelector('.quest-prompt')?.textContent") };
    await ready(`document.querySelector('.quest-prompt:not([hidden])')?.textContent.includes(${JSON.stringify(name)})`, name + ' prompt');
    await tap('KeyF', 'f');
    await ready(`document.querySelector('.quest-panel[open] h2')?.textContent === ${JSON.stringify(name)}`, name + ' dialogue');
  };
  const questButton = async (id, label) => {
    const clicked = await evaluate(`(() => {
      const b = [...(document.querySelector('[data-quest="${id}"]')?.querySelectorAll('button') ?? [])].find(el => el.textContent.includes(${JSON.stringify(label)}));
      if (!b) return false;
      b.click();
      return true;
    })()`);
    assert(clicked, id + ' ' + label);
  };
  const attack = async (id, limit = 0) => {
    for (let i = 0; i < 50; i++) {
      const state = await evaluate(`(() => {
        const e = regionProbe.enemies.find(enemy => enemy.id === '${id}');
        const p = regionProbe.own;
        if (!e || e.hp <= ${limit}) return { done: true };
        return { hp: p.hp, distance: Math.hypot(e.x - p.x,e.y - p.y),
          x:e.x-Math.max(0,Math.min(3200-innerWidth,p.x-innerWidth/2)),
          y:e.y-Math.max(0,Math.min(3200-innerHeight,p.y-innerHeight/2)) };
      })()`);
      if (state.done) return;
      assert(state.hp > 0, 'browser character is alive');
      assert(state.distance < 470, 'target within spell range: ' + JSON.stringify(state));
      const { x, y } = state;
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, x, y });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, x, y });
      await delay(330);
    }
    assert.fail('Enemy remained alive');
  };
  const enemyAt = (x, y) => evaluate(`regionProbe.enemies.reduce((best, e) =>
    Math.hypot(e.x-${x}, e.y-${y}) < Math.hypot(best.x-${x}, best.y-${y}) ? e : best).id`);
  await send('Page.addScriptToEvaluateOnNewDocument', { source: '(' + installProbe.toString() + ')()' });
  await size(1280, 850);
  await navigate(appOrigin);
  await screen('WELCOME');
  await click('Đăng nhập');
  await login(username, password);
  await screen('CHARACTER_SELECT');
  await click('Tạo nhân vật');
  await screen('CHARACTER_CREATE');
  await evaluate("[...document.querySelectorAll('.class-choice')].find(el => el.querySelector('strong').textContent === 'Pháp Tu').click()");
  await fill('characterName', character);
  await click('Xác nhận tạo nhân vật');
  await screen('CHARACTER_SELECT');
  const { rows: [created] } = await fixture.query('SELECT id,map_id FROM characters WHERE name=$1', [character]);
  assert(created);
  // Clearly labeled test-only eligibility and combat tuning.
  await fixture.query('UPDATE characters SET level=5, realm_stage=2 WHERE id=$1', [created.id]);
  await fixture.query('UPDATE character_stats SET base_hp=420,base_attack=120,base_defense=24 WHERE character_id=$1', [created.id]);
  await fixture.query('INSERT INTO character_wallets(character_id,linh_thach) VALUES($1,20)', [created.id]);
  for (const [id, count] of [['Q001', 1], ['Q002', 3], ['Q003', 1]]) {
    const uuid = randomUUID();
    await fixture.query(`INSERT INTO character_quests(character_id,quest_id,objective_counts,completion_event_id,completed_at)
      VALUES($1,$2,$3,$4,now())`, [created.id, id, JSON.stringify([count]), uuid.slice(0, 14) + '8' + uuid.slice(15)]);
  }
  await click('Vào Bích Lâm');
  try { await screen('IN_WORLD'); }
  catch (error) {
    browser.result.admissionDiagnostic = await evaluate(`({ body: document.body.innerText,
      protocol: regionProbe.socket?.protocol, socket: regionProbe.socket?.readyState,
      map: regionProbe.map, frames: regionProbe.frames, serverError: regionProbe.serverError })`);
    await screenshot('admission-error');
    throw error;
  }
  await ready("regionProbe.map === 'JADE_FOREST' && regionProbe.progress?.level === 5 && regionProbe.journal?.some(q=>q.id==='Q005')", 'initial forest and fixture progression');
  assert.equal(await evaluate('regionProbe.socket.protocol'), 'ggd-auth-character-v1-compact-world-1');
  await focus();
  await move('y', 397, 10);
  await talk('Mộc Linh');
  await questButton('Q005', 'Nhận');
  await ready("regionProbe.journal.some(q=>q.id==='Q005'&&q.state==='ACTIVE')", 'accepted city quest');
  await tap('Escape', 'Escape');
  await move('y', 465, 12);
  await move('x', 210, 16);
  await travel('THIEN_CO_CITY', 'Thiên Cơ Thành');
  await screenshot('01-thien-co-thanh');
  await tap('KeyM', 'm');
  await ready("document.querySelector('#region-panel-title')?.parentElement.open", 'world map dialog');
  await screenshot('02-world-map');
  await tap('Escape', 'Escape');
  await move('x', 1208, 16);
  await talk('Tư Nam');
  await ready("regionProbe.journal.some(q=>q.id==='Q005'&&q.state==='READY')", 'city discovery objective');
  await questButton('Q005', 'Trả');
  await ready("regionProbe.journal.some(q=>q.id==='Q005'&&q.state==='COMPLETED')", 'completed city quest');
  await questButton('Q006', 'Nhận');
  await ready("regionProbe.journal.some(q=>q.id==='Q006'&&q.state==='ACTIVE')", 'accepted ruin quest');
  await tap('Escape', 'Escape');
  await move('y', 1260, 15);
  await move('x', 1150, 17);
  await talk('Thương nhân Thiên Cơ');
  await click('Cửa hàng Thiên Cơ');
  await ready("document.querySelector('.shop-panel[open]')", 'city transactional shop');
  await click('Hồi Linh Đan', '.shop-product button');
  await click('Xem lại đơn mua');
  await click('Xác nhận mua');
  await ready("regionProbe.inventory.balance === '15' && regionProbe.inventory.items.some(item=>item.code==='HOI_LINH_DAN')",
    'committed city merchant purchase');
  await screenshot('03-city-merchant');
  await tap('Escape', 'Escape');
  if (await evaluate("!!document.querySelector('.quest-panel[open]')")) await tap('Escape', 'Escape');
  await focus();
  await move('y', 1200, 15);
  await move('x', 1390);
  await travel('JADE_FOREST', 'Bích Lâm');
  await move('y', 430, 12);
  await move('x', 1930);
  await move('y', 467, 12);
  await move('x', 2220, 18);
  await travel('HUYEN_CO_RUINS', 'Huyền Cơ Di Tích');
  await screenshot('04-ruins-entry');
  await move('x', 730);
  await attack(await enemyAt(850, 1530));
  await move('x', 1050);
  await move('y', 1375);
  await attack(await enemyAt(1100, 1240));
  await move('y', 1600, 15);
  await move('x', 1560, 22);
  const elite = await evaluate("regionProbe.enemies.find(e=>e.definition==='RUIN_ELITE').id");
  await attack(elite);
  await ready("regionProbe.journal.some(q=>q.id==='Q006'&&q.state==='READY')", 'three eligible ruin final blows');
  await move('y', 1600, 15);
  await move('x', 430, 18);
  await travel('JADE_FOREST', 'Bích Lâm');
  await move('y', 430, 12);
  await move('x', 370);
  await move('y', 465, 15);
  await move('x', 220);
  await travel('THIEN_CO_CITY', 'Thiên Cơ Thành');
  await move('x', 1208, 16);
  await talk('Tư Nam');
  await questButton('Q006', 'Trả');
  await ready("regionProbe.journal.some(q=>q.id==='Q006'&&q.state==='COMPLETED')", 'completed ruin quest');
  await questButton('Q007', 'Nhận');
  await ready("regionProbe.journal.some(q=>q.id==='Q007'&&q.state==='ACTIVE')", 'boss quest accepted');
  await tap('Escape', 'Escape');
  await move('y', 1200, 15);
  await move('x', 1390);
  await travel('JADE_FOREST', 'Bích Lâm');
  await move('y', 430, 12);
  await move('x', 1960);
  await move('y', 467, 12);
  await move('x', 2220, 18);
  await travel('HUYEN_CO_RUINS', 'Huyền Cơ Di Tích');
  await move('y', 1600, 15);
  await move('x', 2310, 18);
  const boss = await evaluate("regionProbe.enemies.find(e=>e.definition==='RUIN_BOSS').id");
  await attack(boss, 1000);
  await ready("document.querySelector('.region-boss strong')?.textContent.includes('Sóng xung kích')", 'authoritative shockwave warning', 10000);
  await screenshot('05-boss-shockwave');
  await attack(boss);
  await ready("regionProbe.inventory.drops.some(d=>d.quantity===30)", 'boss durable loot');
  await screenshot('06-boss-defeated');
  const drop = await evaluate('regionProbe.inventory.drops.find(d=>d.quantity===30)');
  await move('x', drop.x, 20);
  await move('y', drop.y, 20);
  for (let attempt = 0; attempt < 3; attempt++) {
    if (await evaluate("regionProbe.inventory.balance === '45' && regionProbe.inventory.items.some(i=>i.code==='LINH_THU_HACH' && i.quantity===3)")) break;
    await tap('KeyG', 'g');
    await delay(420);
  }
  await ready("regionProbe.inventory.balance === '45' && regionProbe.inventory.items.some(i=>i.code==='LINH_THU_HACH' && i.quantity===3)", 'claimed boss stones and cores');
  await move('y', 1600, 15);
  await move('x', 430, 18);
  await travel('JADE_FOREST', 'Bích Lâm');
  await move('y', 430, 12);
  await move('x', 370);
  await move('y', 465, 15);
  await move('x', 220);
  await travel('THIEN_CO_CITY', 'Thiên Cơ Thành');
  await move('x', 1208, 16);
  await talk('Tư Nam');
  await questButton('Q007', 'Trả');
  await ready("regionProbe.journal.some(q=>q.id==='Q007'&&q.state==='COMPLETED')", 'boss quest completed');
  await evaluate('regionProbe.socket.close(4009, "Test reconnect")');
  await ready("regionProbe.admission==='resumed' && regionProbe.welcomeMap==='THIEN_CO_CITY' && regionProbe.inventory.balance==='45'", 'reconnected in city', 12000);
  await screen('IN_WORLD');
  await focus();
  await tap('Escape', 'Escape');
  await click('Về danh sách nhân vật');
  await screen('CHARACTER_SELECT');
  pass('Q005–Q007, shared merchant purchase, boss defeat, loot claims, return and same-entity city resume');
  await browser.stopBackend();
  await browser.restartBackend();
  await click('Vào Bích Lâm');
  try { await screen('IN_WORLD'); }
  catch (error) {
    browser.result.restartDiagnostic = await evaluate(`({body:document.body.innerText, error:regionProbe.serverError,
      welcomeMap:regionProbe.welcomeMap, protocol:regionProbe.socket?.protocol})`);
    throw error;
  }
  await ready("regionProbe.admission==='fresh' && regionProbe.welcomeMap==='JADE_FOREST' && regionProbe.inventory.balance==='45' && regionProbe.journal.some(q=>q.id==='Q007'&&q.state==='COMPLETED')",
    'fresh admission and durable progression after backend restart');
  const { rows: [durable] } = await fixture.query(`SELECT c.map_id,
    (SELECT count(*)::int FROM character_experience_rewards WHERE character_id=c.id AND experience_awarded=350) AS bosses,
    (SELECT count(*)::int FROM character_loot_drops WHERE character_id=c.id AND quantity IN (30,3) AND claimed_at IS NOT NULL) AS claims
    FROM characters c WHERE c.id=$1`, [created.id]);
  assert.deepEqual(durable, { map_id: created.map_id, bosses: 1, claims: 2 });
  pass('Brownfield browser workflow on seeded eligibility and combat stats, both portals, merchant, ruin enemies, boss, rewards, reconnect and restart');
});
