import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { runUiBrowser } from './ui-browser-fixture.mjs';

function installProbe() {
  const Native = window.WebSocket;
  const q = window.questProbe = { welcomes: [], inputs: [], rewards: [], actions: [], journals: 0 };
  window.WebSocket = class extends Native {
    constructor(...args) {
      super(...args);
      if (new URL(args[0]).pathname !== '/play') return;
      q.socket = this;
      this.addEventListener('message', event => {
        const pkt = JSON.parse(event.data);
        if (pkt.type === 'welcome') q.welcomes.push(pkt);
        if (pkt.type === 'quest_state') { q.journal = pkt.journal; q.journals++; }
        if (pkt.type === 'inventory_state') q.inventory = pkt.inventory;
        if (pkt.type === 'cultivation_state') q.cultivation = pkt.view;
        if (pkt.type === 'cultivation_result' && pkt.status === 'committed' && q.dropResult) {
          q.dropResult = false;
          event.stopImmediatePropagation();
          this.close(4002, 'Cultivation fixture lost response');
        }
        if (pkt.type === 'character_progress') {
          q.progress = pkt.progress;
          if (pkt.gained) q.rewards.push(pkt.gained);
        }
        if (pkt.t !== 's1' || !pkt.e) return;
        const index = pkt.p.findIndex(row => row[0] === q.welcomes.at(-1)?.playerId);
        const row = pkt.p[index];
        if (row) q.p = { x: row[1], y: row[2], hp: row[8], maxHp: row[9],
          maxMp: pkt.b?.find(entry => entry[0] === index)?.[3], enemies: pkt.e };
      });
    }
    send(data) {
      if (q.socket === this) {
        const pkt = JSON.parse(data);
        if (pkt.type === 'input') q.inputs.push({ move: pkt.move, action: pkt.action });
        if (pkt.type === 'quest_action' || pkt.type.startsWith('cultivation_')) q.actions.push(pkt);
      }
      super.send(data);
    }
  };
}

const cultivate = process.argv.includes('--cultivation');
await runUiBrowser(process.argv[2] ?? 'benchmarks/results/quest-world/browser', async browser => {
  const { result, fixture, appOrigin, until, pass, send, evaluate, screen, click, navigate, size, screenshot, login, key, stopBackend, restartBackend } = browser;
  const started = performance.now();
  const username = 'quest_' + randomUUID().replaceAll('-', '').slice(0, 16);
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
  const read = async () => (await fixture.query(`SELECT level, experience, map_id, version, saved_x, saved_y
    FROM characters WHERE id = $1`, [id])).rows[0];
  const original = await read();
  await send('Page.addScriptToEvaluateOnNewDocument', { source: '(' + installProbe.toString() + ')()' });
  await size(960, 720);
  await navigate(appOrigin);
  await screen('WELCOME');
  await click('Đăng nhập');
  await screen('LOGIN');
  await login(username, password);
  const enter = async () => {
    await screen('CHARACTER_SELECT');
    await evaluate(`Array.from(document.querySelectorAll('.character-choice')).find(choice =>
      choice.querySelector('strong').textContent === ${JSON.stringify(name)}).click()`);
    await until(() => evaluate("Array.from(document.querySelectorAll('button')).some(b => b.textContent === 'Vào Bích Lâm' && !b.disabled)"), 'eligible character');
    await click('Vào Bích Lâm');
    await screen('IN_WORLD');
  };
  const tap = async (code, value) => { await key('keyDown', code, value); await key('keyUp', code, value); };
  const walk = async (code, value, predicate, label) => {
    if (await evaluate(predicate)) return;
    await key('keyDown', code, value);
    try { await until(() => evaluate(predicate), label); }
    finally { await key('keyUp', code, value); }
    await delay(130);
  };
  const quest = (questId, state, count) => until(() => evaluate(`questProbe.journal?.some(q =>
    q.id === '${questId}' && q.state === '${state}' && q.counts[0] === ${count})`), questId + ' ' + state + ' ' + count);
  const dialogTitle = () => evaluate("document.querySelector('.quest-panel[open] h2')?.textContent");
  const talk = async target => {
    await until(() => evaluate(`document.querySelector('.quest-prompt:not([hidden])')?.textContent.includes(${JSON.stringify(target)})`), 'near ' + target);
    await tap('KeyF', 'f');
    await until(async () => await dialogTitle() === target, 'dialogue ' + target);
  };
  const choose = (questId, text) => click(text, '[data-quest="' + questId + '"] button');
  const town = async () => {
    await walk('KeyW', 'w', 'questProbe.p.y < 448', 'return to the east trail');
    await walk('KeyA', 'a', 'questProbe.p.x < 375', 'return west to the station');
    await walk('KeyW', 'w', 'questProbe.p.y < 409', 'move toward Mộc Linh');
    await talk('Mộc Linh');
  };

  await enter();
  await quest('Q001', 'AVAILABLE', 0);
  assert(['ggd-auth-character-v1-compact-quests-1', 'ggd-auth-character-v1-compact-inventory-1',
    'ggd-auth-character-v1-compact-classes-1', 'ggd-auth-character-v1-compact-world-1'].includes(await evaluate('questProbe.socket.protocol')));
  await evaluate("document.querySelector('#gameCanvas').focus()");
  await town();
  const beforeInput = await evaluate('questProbe.inputs.length');
  await key('keyDown', 'KeyD', 'd');
  await tap('Digit2', '2');
  await delay(300);
  await key('keyUp', 'KeyD', 'd');
  assert(await evaluate(`questProbe.inputs.slice(${beforeInput}).every(i => !i.action && i.move.x === 0 && i.move.y === 0)`));
  await choose('Q001', 'Nhận nhiệm vụ');
  await quest('Q001', 'ACTIVE', 0);
  await screenshot('moc-linh-dialogue');
  await tap('Escape', 'Escape');
  assert.equal(await evaluate('document.activeElement.id'), 'gameCanvas');
  await walk('KeyS', 's', 'questProbe.p.y > 446', 'reach station');
  await talk('Trạm dẫn đường');
  await quest('Q001', 'READY', 1);
  await screenshot('station-checkpoint');
  await tap('Escape', 'Escape');
  await town();
  await choose('Q001', 'Trả nhiệm vụ');
  await quest('Q001', 'COMPLETED', 1);
  await quest('Q002', 'AVAILABLE', 0);
  // Repeat the last valid turn-in at the transport edge to probe database idempotence.
  await evaluate("questProbe.socket.send(JSON.stringify(questProbe.actions.findLast(a => a.operation === 'turn_in')))");
  await choose('Q002', 'Nhận nhiệm vụ');
  await quest('Q002', 'ACTIVE', 0);
  await tap('Escape', 'Escape');
  pass('Login, selected existing character, dialogue input isolation, checkpoint, Q001 reward and Q002 acceptance');

  await walk('KeyD', 'd', 'questProbe.p.x > 560', 'reach the first beast');
  const aimEnemy = async () => {
    const point = await evaluate(`(() => {
      const { x, y, enemies } = questProbe.p;
      const enemy = enemies[0];
      return { x: enemy.x - Math.max(0, Math.min(2400 - innerWidth, x - innerWidth / 2)),
        y: enemy.y - Math.max(0, Math.min(2400 - innerHeight, y - innerHeight / 2)) };
    })()`);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
    return point;
  };
  for (let count = 1; count <= 3; count++) {
    await until(() => evaluate('questProbe.p.enemies[0].hp > 0'), 'beast generation ' + count, 19000);
    const targetCount = count;
    for (let attempt = 0; attempt < 48; attempt++) {
      if (await evaluate(`questProbe.journal.find(q => q.id === 'Q002').counts[0] >= ${targetCount}`)) break;
      const positions = await evaluate('({ player: questProbe.p.x, enemy: questProbe.p.enemies[0].x })');
      if (positions.enemy - positions.player > 125) {
        await walk('KeyD', 'd', 'questProbe.p.enemies[0].x - questProbe.p.x < 104', 'approach beast');
      }
      const point = await aimEnemy();
      if (attempt % 9 === 0) await tap('Digit2', '2');
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point });
      await delay(155);
    }
    await quest('Q002', count === 3 ? 'READY' : 'ACTIVE', count);
    if (count === 1) {
      if (cultivate) {
        await until(() => evaluate("questProbe.inventory?.drops.some(d => d.code === 'LINH_THACH')"), 'private coin drop');
        await walk('KeyD', 'd', 'questProbe.inventory.drops[0].x - questProbe.p.x < 70', 'move into pickup range');
        await until(() => evaluate("document.querySelector('.loot-prompt:not([hidden])')"), 'visible loot prompt');
        for (let i = 0; i < 4 && !await evaluate("questProbe.inventory.balance === '5' && questProbe.inventory.items.some(item => item.code === 'LINH_THAO')"); i++) {
          const remaining = await evaluate('questProbe.inventory.drops.length');
          await tap('KeyG', 'g');
          await until(() => evaluate('questProbe.inventory.drops.length < ' + remaining), 'committed drop pickup');
        }
        assert(await evaluate("questProbe.inventory.balance === '5' && questProbe.inventory.items.some(item => item.code === 'LINH_THAO' && item.quantity === 1)"));
      }
      await screenshot('forest-quest-tracker');
      const playerId = await evaluate('questProbe.welcomes.at(-1).playerId');
      const beforeResume = await evaluate('questProbe.journals');
      await evaluate("questProbe.socket.close(4002, 'Quest fixture reconnect')");
      await screen('RECONNECTING');
      await screen('IN_WORLD');
      assert.equal(await evaluate('questProbe.welcomes.at(-1).playerId'), playerId);
      await until(() => evaluate('questProbe.journals > ' + beforeResume), 'journal resynchronized after transport loss');
      await quest('Q002', 'ACTIVE', 1);
    }
  }
  await tap('KeyJ', 'j');
  await until(async () => await dialogTitle() === 'Nhật ký nhiệm vụ', 'open journal');
  await screenshot('journal-ready');
  await tap('Escape', 'Escape');
  await town();
  await choose('Q002', 'Trả nhiệm vụ');
  await quest('Q002', 'COMPLETED', 3);
  await choose('Q003', 'Nhận nhiệm vụ');
  await quest('Q003', 'ACTIVE', 0);
  await tap('Escape', 'Escape');
  pass('Three server-attributed lives, same-entity resume at 1/3, journal, Q002 turn-in');
  await walk('KeyD', 'd', 'questProbe.p.x > 1233', 'cross the east trail');
  await walk('KeyS', 's', 'questProbe.p.y > 553', 'approach Linh Đài');
  await talk('Linh Đài');
  await quest('Q003', 'READY', 1);
  await screenshot('linh-dai');
  await tap('Escape', 'Escape');
  await town();
  await choose('Q003', 'Trả nhiệm vụ');
  await quest('Q003', 'COMPLETED', 1);
  await until(() => evaluate('questProbe.progress.level === 5 && questProbe.progress.experience === "75"'), 'all EXP committed');
  assert.deepEqual(await read(), { ...original, level: 5, experience: '75' });
  await tap('Escape', 'Escape');
  if (cultivate) {
    await walk('KeyD', 'd', 'questProbe.p.x > 1233', 'return to the altar trail');
    await walk('KeyS', 's', 'questProbe.p.y > 553', 'approach Linh Đài for cultivation');
    const openCultivation = async () => {
      await evaluate("document.querySelector('#gameCanvas').focus()");
      await talk('Linh Đài');
      await click('Tu luyện tại Linh Đài');
      await until(() => evaluate(`document.querySelector('.cultivation-panel[open] button.primary:not([hidden])') ||
        document.querySelector('.cultivation-panel[open] .quest-feedback')?.textContent.includes('Đã tu luyện')`), 'cultivation panel confirmed');
    };
    const before = await evaluate('questProbe.progress.effective');
    await openCultivation();
    await screenshot('cultivation-requirements');
    const frameIndex = await evaluate('questProbe.inputs.length');
    await tap('KeyD', 'd');
    await tap('Digit2', '2');
    await delay(200);
    assert(await evaluate(`questProbe.inputs.slice(${frameIndex}).every(i => !i.action && i.move.x === 0 && i.move.y === 0)`));
    const generation = await evaluate('questProbe.welcomes.length');
    await evaluate('questProbe.dropResult = true');
    await click('Tu luyện', '.cultivation-panel button.primary');
    await until(() => evaluate('questProbe.welcomes.length > ' + generation), 'reconnect after lost cultivation result');
    await screen('IN_WORLD');
    await until(() => evaluate(`questProbe.progress.realmStage === 2 && questProbe.p.maxHp === ${before.maxHp + 3} &&
      questProbe.p.maxMp === ${before.maxMp + 2} && questProbe.inventory.balance === '0' &&
      !questProbe.inventory.items.some(i => i.code === 'LINH_THAO')`), 'committed resources and actual simulation maxima');
    await openCultivation();
    const operations = await evaluate("questProbe.actions.filter(a => a.type === 'cultivation_advance' || a.type === 'cultivation_status')");
    assert.deepEqual(operations.map(a => a.type), ['cultivation_advance', 'cultivation_status']);
    assert.equal(operations[0].requestId, operations[1].requestId);
    await screenshot('cultivation-receipt-recovered');
    await click('Tu luyện', '.cultivation-panel button.primary');
    await until(() => evaluate("document.querySelector('.cultivation-panel .quest-feedback').textContent.includes('Không đủ Linh Thạch')"), 'insufficient funds feedback');
    assert(await evaluate("questProbe.progress.realmStage === 2 && questProbe.inventory.balance === '0'"));
    await screenshot('cultivation-insufficient-funds');
    await tap('Escape', 'Escape');
    assert.equal(await evaluate('document.activeElement.id'), 'gameCanvas');
    pass('Actual Q001–Q003, monster pickup, cultivation from stage one, server HP/MP maxima, response loss and exact deductions');
  }
  await tap('Escape', 'Escape');
  await click('Về danh sách nhân vật');
  await screen('CHARACTER_SELECT');
  const priorPlayer = await evaluate('questProbe.welcomes.at(-1).playerId');
  const beforeRestart = await evaluate('questProbe.journals');
  if (cultivate) {
    await enter();
    await until(() => evaluate("questProbe.welcomes.at(-1).playerId !== " + JSON.stringify(priorPlayer) +
      " && questProbe.progress.realmStage === 2"), 'roster re-entry restores cultivation');
    await tap('Escape', 'Escape');
    await click('Về danh sách nhân vật');
    await screen('CHARACTER_SELECT');
    await evaluate("questProbe.cultivation = undefined");
  }
  await stopBackend();
  await restartBackend();
  await enter();
  await until(() => evaluate('questProbe.journals > ' + beforeRestart), 'journal received from restarted process');
  await until(() => evaluate("questProbe.welcomes.at(-1).admission === 'fresh' && questProbe.journal.filter(q => q.id <= 'Q003').every(q => q.state === 'COMPLETED')"), 'fresh persisted journal');
  assert.notEqual(await evaluate('questProbe.welcomes.at(-1).playerId'), priorPlayer);
  await tap('KeyJ', 'j');
  await until(async () => await dialogTitle() === 'Nhật ký nhiệm vụ', 'reopened journal');
  await screenshot('journal-persisted');
  const ledger = await fixture.query(`SELECT q.quest_id, (q.completed_at IS NOT NULL) AS completed,
    q.objective_counts AS counts, r.experience_awarded AS exp
    FROM character_quests q JOIN character_experience_rewards r ON r.event_id = q.completion_event_id
    AND r.character_id = q.character_id WHERE q.character_id = $1 ORDER BY q.quest_id`, [id]);
  assert.deepEqual(ledger.rows, [{ quest_id: 'Q001', completed: true, counts: [1], exp: '20' },
    { quest_id: 'Q002', completed: true, counts: [3], exp: '80' }, { quest_id: 'Q003', completed: true, counts: [1], exp: '120' }]);
  const kills = await fixture.query(`SELECT count(*)::int AS count FROM character_experience_rewards
    WHERE character_id = $1 AND substring(event_id::text, 15, 1) = '4'`, [id]);
  assert.equal(kills.rows[0].count, 3);
  if (cultivate) {
    await until(() => evaluate(`questProbe.cultivation?.current.stage === 2 && questProbe.progress.realmStage === 2 &&
      questProbe.inventory.balance === '0'`), 'cultivation state after backend restart');
    const { rows: [state] } = await fixture.query(`SELECT r.code, c.realm_stage, w.linh_thach,
      (SELECT count(*)::int FROM inventory_items WHERE character_id = c.id AND item_code = 'LINH_THAO') AS herbs
      FROM characters c JOIN realms r ON r.id = c.realm_id JOIN character_wallets w ON w.character_id = c.id WHERE c.id = $1`, [id]);
    const { rows: receipts } = await fixture.query(`SELECT request_id, fingerprint FROM character_inventory_operations
      WHERE character_id = $1 AND fingerprint LIKE 'cultivation:%'`, [id]);
    const requestId = await evaluate("questProbe.actions.find(a => a.type === 'cultivation_advance').requestId");
    assert.deepEqual(state, { code: 'QI_REFINING', realm_stage: 2, linh_thach: '0', herbs: 0 });
    assert.deepEqual(receipts, [{ request_id: requestId, fingerprint: 'cultivation:1:QI_REFINING:1' }]);
    result.cultivation = { ...state, receipts };
    pass('PostgreSQL independently confirmed stage, wallet, consumed herb and exactly one receipt after restart');
  }
  result.quests = { workflowSeconds: (performance.now() - started) / 1000, ledger: ledger.rows, kills: kills.rows[0].count, level: 5, exp: '75', arenaCheckpoint: [original.saved_x, original.saved_y] };
  pass('Linh Đài, Q003 turn-in, level 5, three quest rewards and three monster rewards restored after backend restart and fresh admission');
}, { backend: { CHARACTER_GRACE_MS: '6500', CHARACTER_COMBAT_LIMIT_MS: '10000', CHARACTER_COMBAT_QUIET_MS: '1500' } });
