import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { runUiBrowser } from './ui-browser-fixture.mjs';

function installProbe() {
  const Native = window.WebSocket;
  const p = window.bagProbe = { welcomes: [], inventoryFrames: 0, sent: [], inputs: [] };
  window.WebSocket = class extends Native {
    constructor(...args) {
      super(...args);
      if (new URL(args[0]).pathname !== '/play') return;
      p.socket = this;
      this.addEventListener('message', event => {
        const pkt = JSON.parse(event.data);
        if (pkt.type === 'welcome') p.welcomes.push(pkt);
        if (pkt.type === 'inventory_state') { p.inventory = pkt.inventory; p.inventoryFrames++; }
        if (pkt.type === 'shop_result') {
          p.shopResult = pkt;
          if (p.dropShopResult && pkt.status === 'committed') {
            p.dropShopResult = false;
            event.stopImmediatePropagation();
            this.close(4002, 'Shop fixture lost response');
          }
        }
        if (pkt.type === 'character_progress') p.progress = pkt.progress;
        if (pkt.t !== 's1' || !pkt.e) return;
        const index = pkt.p.findIndex(row => row[0] === p.welcomes.at(-1)?.playerId);
        if (index < 0) return;
        const row = pkt.p[index];
        const vitals = pkt.b?.find(entry => entry[0] === index);
        p.player = { x: row[1], y: row[2], hp: row[8], mp: vitals?.[2], maxMp: vitals?.[3], enemies: pkt.e };
      });
    }
    send(data) {
      if (p.socket === this) {
        const pkt = JSON.parse(data);
        if (pkt.type === 'inventory_action') p.sent.push(pkt);
        if (pkt.type.startsWith('shop_')) p.sent.push(pkt);
        if (pkt.type === 'input') p.inputs.push({ move: pkt.move, action: pkt.action });
      }
      super.send(data);
    }
  };
}

const shopMode = process.argv.includes('--shop');
await runUiBrowser(process.argv[2] ?? 'benchmarks/results/inventory/browser', async browser => {
  const { result, fixture, appOrigin, until, pass, send, evaluate, screen, click, navigate, size, screenshot, login, key, stopBackend, restartBackend } = browser;
  const started = performance.now();
  const username = 'bag_' + randomUUID().replaceAll('-', '').slice(0, 16);
  const password = randomUUID() + ' RPG';
  const name = 'Kiếm Lâm';
  const post = (path, body, token) => fetch(appOrigin + path, {
    method: 'POST', headers: { Origin: appOrigin, 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
    body: JSON.stringify(body), signal: AbortSignal.timeout(5000),
  });
  assert.equal((await post('/api/auth/register', { username, email: username + '@example.test', password, confirmPassword: password })).status, 201);
  const logged = await post('/api/auth/login', { identifier: username, password });
  const { accessToken } = await logged.json();
  const created = await post('/api/characters', { name, classId: 1 }, accessToken);
  assert.equal(created.status, 201);
  const { id } = await created.json();
  const readCharacter = async () => (await fixture.query(`SELECT level, experience, map_id, version, saved_x, saved_y
    FROM characters WHERE id = $1`, [id])).rows[0];
  const initial = await readCharacter();

  await send('Page.addScriptToEvaluateOnNewDocument', { source: '(' + installProbe.toString() + ')()' });
  await size(1120, 780);
  await navigate(appOrigin);
  await screen('WELCOME');
  await click('Đăng nhập');
  await screen('LOGIN');
  await login(username, password);
  const ready = (expression, label) => until(() => evaluate(expression), label);
  const tap = async (code, value) => { await key('keyDown', code, value); await key('keyUp', code, value); };
  const walk = async (code, value, expression, label) => {
    if (await evaluate(expression)) return;
    await key('keyDown', code, value);
    try { await ready(expression, label); }
    finally { await key('keyUp', code, value); }
    await delay(135);
  };
  const enter = async () => {
    const before = await evaluate('bagProbe.inventoryFrames');
    await screen('CHARACTER_SELECT');
    await evaluate(`Array.from(document.querySelectorAll('.character-choice')).find(choice =>
      choice.querySelector('strong').textContent === ${JSON.stringify(name)}).click()`);
    await ready("Array.from(document.querySelectorAll('button')).some(b => b.textContent === 'Vào Bích Lâm' && !b.disabled)", 'verified character');
    await click('Vào Bích Lâm');
    await screen('IN_WORLD');
    await ready('bagProbe.inventoryFrames > ' + before, 'committed inventory synchronization');
    await evaluate("document.querySelector('#gameCanvas').focus()");
  };
  const leave = async () => {
    await tap('Escape', 'Escape');
    await click('Về danh sách nhân vật');
    await screen('CHARACTER_SELECT');
  };
  const point = async (enemy = true) => evaluate(`(() => {
    const { x, y, enemies } = bagProbe.player;
    const p = ${enemy ? 'enemies[0]' : '{x: x - 200, y}'};
    return { x: p.x - Math.max(0, Math.min(2400 - innerWidth, x - innerWidth / 2)),
      y: p.y - Math.max(0, Math.min(2400 - innerHeight, y - innerHeight / 2)) };
  })()`);
  const aim = async (enemy = true) => {
    const cursor = await point(enemy);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...cursor });
    return cursor;
  };

  await enter();
  assert(['ggd-auth-character-v1-compact-inventory-1', 'ggd-auth-character-v1-compact-classes-1', 'ggd-auth-character-v1-compact-world-1'].includes(await evaluate('bagProbe.socket.protocol')));
  await walk('KeyD', 'd', 'bagProbe.player.x > 575', 'approach beast');
  for (let attempt = 0; attempt < 48 && !await evaluate('bagProbe.inventory.drops.length'); attempt++) {
    const p = await aim();
    if (attempt % 9 === 0) await tap('Digit2', '2');
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...p });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...p });
    await delay(165);
  }
  await ready("bagProbe.inventory.drops.some(d => d.code === 'LINH_THACH') && bagProbe.inventory.drops.some(d => d.code === 'LINH_THAO')",
    'durable drop outcome');
  await walk('KeyD', 'd', 'bagProbe.inventory.drops[0].x - bagProbe.player.x < 73', 'move into pickup range');
  await ready("document.querySelector('.loot-prompt:not([hidden])')?.textContent.includes('Linh Thạch')", 'visible loot pickup prompt');
  await screenshot('ground-loot');
  await tap('KeyG', 'g');
  await ready("bagProbe.inventory.balance === '5'", 'wallet committed');
  await ready("document.querySelector('.loot-prompt:not([hidden])')", 'pickable materials');
  for (let i = 0; i < 4 && !await evaluate("bagProbe.inventory.items.some(r => r.code === 'LINH_THAO')"); i++) {
    const before = await evaluate('bagProbe.inventoryFrames');
    await tap('KeyG', 'g');
    await ready('bagProbe.inventoryFrames > ' + before, 'picked next private drop');
  }
  await ready("bagProbe.inventory.items.some(r => r.code === 'LINH_THAO')", 'material in inventory');
  const visitedId = await evaluate('bagProbe.welcomes.at(-1).playerId');
  const syncBefore = await evaluate('bagProbe.inventoryFrames');
  await evaluate("bagProbe.socket.close(4002, 'Inventory fixture reconnect')");
  await screen('RECONNECTING');
  await screen('IN_WORLD');
  await ready('bagProbe.inventoryFrames > ' + syncBefore, 'resume inventory');
  assert.equal(await evaluate('bagProbe.welcomes.at(-1).playerId'), visitedId);
  assert.equal(await evaluate('bagProbe.inventory.balance'), '5');
  pass('Chrome defeated a Linh Thú, rendered private ground loot, picked up money and material, and resumed inventory');

  await walk('KeyA', 'a', 'bagProbe.player.x < 369', 'return to Mộc Linh');
  await walk('KeyW', 'w', 'bagProbe.player.y < 413', 'reach Mộc Linh');
  await tap('KeyB', 'b');
  assert.equal(await evaluate("document.querySelectorAll('.inventory-cell').length"), 30);
  const mark = await evaluate('bagProbe.inputs.length');
  await tap('KeyD', 'd');
  await tap('Digit2', '2');
  await delay(250);
  assert(await evaluate(`bagProbe.inputs.slice(${mark}).every(i => !i.action && i.move.x === 0 && i.move.y === 0)`));
  await ready("!!document.querySelector('.inventory-panel button[data-inventory-focus=starter]:not([disabled])')", 'guide starter supplies');
  await click('Nhận hành trang từ Mộc Linh');
  await ready("bagProbe.inventory.starterClaimed && bagProbe.inventory.items.some(r => r.code === 'THANH_PHONG_KIEM')", 'starter supplies committed');
  await screenshot('inventory-30-slots');
  if (shopMode) {
    await tap('Escape', 'Escape');
    const openShop = async () => {
      await tap('KeyF', 'f');
      await ready("document.querySelector('.quest-panel[open] .quest-list button')?.textContent === 'Cửa hàng Mộc Linh'",
        'Mộc Linh dialogue with shop option');
      await click('Cửa hàng Mộc Linh');
      await ready("document.querySelectorAll('.shop-product').length === 6", 'catalog over WebSocket');
    };
    await openShop();
    const moveMark = await evaluate('bagProbe.inputs.length');
    await tap('KeyD', 'd');
    await tap('Digit2', '2');
    await delay(200);
    assert(await evaluate(`bagProbe.inputs.slice(${moveMark}).every(i => !i.action && i.move.x === 0 && i.move.y === 0)`));
    const before = await evaluate("bagProbe.inventory.items.find(item => item.code === 'HOI_LINH_DAN').quantity");
    await click('Hồi Linh Đan', '.shop-product button');
    await click('Xem lại đơn mua');
    await screenshot('shop-confirmation');
    const admissionCount = await evaluate('bagProbe.welcomes.length');
    await evaluate('bagProbe.dropShopResult = true');
    await click('Xác nhận mua');
    await ready('bagProbe.welcomes.length > ' + admissionCount, 'reconnect after lost purchase result');
    await screen('IN_WORLD');
    await ready(`bagProbe.inventory.balance === '0' && bagProbe.inventory.items.find(item => item.code === 'HOI_LINH_DAN').quantity === ${before + 1}`,
      'exact debit and merged consumable after reconnect');
    await openShop();
    await ready("document.querySelector('.shop-panel .quest-feedback').textContent.includes('Đã mua')", 'same transaction confirmed by receipt');
    const requests = await evaluate("bagProbe.sent.filter(p => p.type === 'shop_buy' || p.type === 'shop_status')");
    assert.deepEqual(requests.map(p => p.type), ['shop_buy', 'shop_status']);
    assert.equal(requests[0].requestId, requests[1].requestId);
    await screenshot('shop-recovered-purchase');
    const settled = await evaluate('bagProbe.inventory.items');
    await click('Thanh Mộc Y', '.shop-product button');
    await click('Xem lại đơn mua');
    await click('Xác nhận mua');
    await ready("document.querySelector('.shop-panel .quest-feedback').textContent.includes('Không đủ Linh Thạch')", 'authoritative insufficient funds');
    assert.equal(await evaluate('bagProbe.inventory.balance'), '0');
    assert.deepEqual(await evaluate('bagProbe.inventory.items'), settled);
    await screenshot('shop-insufficient-funds');
    await tap('Escape', 'Escape');
    assert(await evaluate("document.activeElement.id === 'gameCanvas' && !document.querySelector('dialog[open]')"));
    await tap('KeyB', 'b');
    pass('Chrome confirmed a five-stone purchase after a lost response, merged the consumable, rejected unaffordable equipment and restored focus');
  }
  await evaluate("document.querySelector('[data-item=THANH_PHONG_KIEM]').click()");
  await click('Trang bị', '[data-inventory-focus=equip]');
  await ready("bagProbe.progress.effective.attack === 17 && bagProbe.inventory.items.some(r => r.equipped === 'WEAPON')", 'effective attack 17');
  await tap('KeyC', 'c');
  await screenshot('equipped-sword');
  await evaluate("document.querySelector('[data-equipped=WEAPON]').click()");
  await click('Tháo');
  await ready("bagProbe.progress.effective.attack === 12 && !bagProbe.inventory.items.some(r => r.equipped)", 'unequip & effective attack 12');
  await tap('KeyB', 'b');
  await evaluate("document.querySelector('[data-item=THANH_PHONG_KIEM]').click()");
  await click('Trang bị', '[data-inventory-focus=equip]');
  await ready("bagProbe.progress.effective.attack === 17 && bagProbe.inventory.items.some(r => r.equipped === 'WEAPON')", 'reequip');
  await tap('Escape', 'Escape');
  await aim(false);
  await tap('Digit2', '2');
  await ready('bagProbe.player.mp < 91', 'confirmed MP spent before using a pill');
  const beforeUse = await evaluate('bagProbe.player.mp');
  const bottles = await evaluate("bagProbe.inventory.items.find(r => r.code === 'HOI_LINH_DAN').quantity");
  await tap('KeyB', 'b');
  await evaluate("document.querySelector('[data-item=HOI_LINH_DAN]').click()");
  await click('Dùng');
  await ready(`(bagProbe.inventory.items.find(r => r.code === 'HOI_LINH_DAN')?.quantity ?? 0) === ${bottles - 1}
    && bagProbe.player.mp >= ${Math.min(103, beforeUse + 18)}`, 'one pill consumed and authoritative MP restored');
  await screenshot('consumable-committed');
  await evaluate("bagProbe.socket.send(JSON.stringify(bagProbe.sent.findLast(a => a.operation === 'use')))");
  await tap('Escape', 'Escape');
  pass('30-slot DOM isolation, one-time supplies, real attack 12→17, unequip/reequip and one MP potion settled');

  await leave();
  await enter();
  const expectedBalance = shopMode ? '0' : '5';
  await ready(`bagProbe.inventory.balance === '${expectedBalance}' && bagProbe.progress.effective.attack === 17`, 'fresh admission');
  await leave();
  await stopBackend();
  await restartBackend();
  await enter();
  await ready(`bagProbe.inventory.balance === '${expectedBalance}' && bagProbe.progress.effective.attack === 17 && bagProbe.inventory.items.some(r => r.equipped === 'WEAPON')`,
    'restart restored wallet, inventory and equipment');
  await tap('KeyC', 'c');
  await screenshot('equipment-restored');

  const { rows: [wallet] } = await fixture.query('SELECT linh_thach,starter_claimed FROM character_wallets WHERE character_id = $1', [id]);
  assert.deepEqual(wallet, { linh_thach: expectedBalance, starter_claimed: true });
  const { rows: items } = await fixture.query('SELECT item_code, quantity, equipped_slot FROM inventory_items WHERE character_id = $1 ORDER BY item_code', [id]);
  assert(items.some(item => item.item_code === 'LINH_THAO' && item.quantity === 1));
  assert(items.some(item => item.item_code === 'THANH_PHONG_KIEM' && item.equipped_slot === 'WEAPON'));
  assert.equal(items.filter(row => row.item_code === 'HOI_LINH_DAN').reduce((s, r) => s + r.quantity, 0), bottles - 1);
  const { rows: [effects] } = await fixture.query('SELECT count(*)::int AS count FROM character_inventory_operations WHERE character_id = $1 AND effect IS NOT NULL', [id]);
  assert.equal(effects.count, 1);
  if (shopMode) {
    const { rows: receipts } = await fixture.query(`SELECT request_id, fingerprint FROM character_inventory_operations
      WHERE character_id = $1 AND fingerprint LIKE 'purchase:%'`, [id]);
    const requestId = await evaluate("bagProbe.sent.find(p => p.type === 'shop_buy').requestId");
    assert.deepEqual(receipts, [{ request_id: requestId, fingerprint: 'purchase:moc-linh-supplies:HOI_LINH_DAN:1:5' }]);
    result.shop = { receipts, restoredBalance: wallet.linh_thach, purchased: 'HOI_LINH_DAN', added: 1 };
  }
  assert.deepEqual(await readCharacter(), { ...initial, level: 2, experience: '5' });
  result.inventory = { seconds: (performance.now() - started) / 1000, wallet, items, effectReceipts: effects.count };
  pass('Fresh admission and backend restart restored weapon, materials and wallet, independent PostgreSQL check passed');
}, { backend: { CHARACTER_GRACE_MS: '6500', CHARACTER_COMBAT_LIMIT_MS: '10000', CHARACTER_COMBAT_QUIET_MS: '1500' } });
