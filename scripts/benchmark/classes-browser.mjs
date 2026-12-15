import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { CLASS_PROFILES } from '../../src/shared/classCombat.ts';
import { runUiBrowser } from './ui-browser-fixture.mjs';

const code = process.argv[2];
assert(Object.hasOwn(CLASS_PROFILES, code), 'Supply a supported class code');
const profile = CLASS_PROFILES[code];
const weapon = {
  SWORD_CULTIVATOR: 'THANH_PHONG_KIEM', SPELL_CULTIVATOR: 'THANH_LINH_TRUONG', FORMATION_MASTER: 'HUYEN_TRAN_BAN',
}[code];

function installProbe() {
  const Native = window.WebSocket;
  const p = window.classProbe = { welcomes: [], hits: [], attacks: [], shots: 0, bolts: 0, blasts: 0 };
  window.WebSocket = class extends Native {
    constructor(...args) {
      super(...args);
      if (new URL(args[0]).pathname !== '/play') return;
      p.socket = this;
      this.addEventListener('message', ({ data }) => {
        const frame = JSON.parse(data);
        if (frame.type === 'welcome') p.welcomes.push(frame);
        if (frame.type === 'inventory_state') p.inventory = frame.inventory;
        if (frame.type === 'character_progress') p.progress = frame.progress;
        if (frame.type === 'quest_state') p.journal = frame.journal;
        if (frame.type === 'shop_catalog') p.catalog = frame.products;
        if (frame.type === 'cultivation_state') p.cultivation = frame.view;
        if (frame.t !== 's1' || !frame.e) return;
        const id = p.welcomes.at(-1)?.playerId;
        const index = frame.p.findIndex(row => row[0] === id);
        if (index < 0) return;
        const own = frame.p[index];
        p.player = { x: own[1], y: own[2], hp: own[8], mp: frame.b.find(row => row[0] === index)?.[2] };
        p.enemies = frame.e;
        p.skill = frame.a?.players?.find(player => player.ownerId === id);
        p.fields = frame.a?.fields ?? [];
        p.shots += frame.q?.filter(shot => shot[1] === id).length ?? 0;
        p.bolts += frame.a?.bolts?.filter(shot => shot.kind === 'bolt').length ?? 0;
        p.blasts += frame.a?.flashes?.filter(flash => flash.kind === 'explosion').length ?? 0;
        p.hits.push(...(frame.c ?? []).filter(row => row[3] === id).map(row => ({ damage: row[6], shielded: p.skill?.shielded })));
        p.attacks.push(...(frame.h ?? []).filter(row => row[2] === id).map(row => row[6]),
          ...(frame.i ?? []).filter(row => row[2] === id).map(row => row[6]));
      });
    }
  };
}

await runUiBrowser(process.argv[3] ?? 'benchmarks/results/classes/browser/' + code, async browser => {
  const { result, fixture, appOrigin, send, evaluate, screen, until, click, navigate, size, screenshot, fill, key, login, pass } = browser;
  const username = 'school_' + randomUUID().replaceAll('-', '').slice(0, 15);
  const password = randomUUID() + ' RPG';
  const character = profile.name + ' Lâm';
  const registered = await fetch(appOrigin + '/api/auth/register', { method: 'POST',
    headers: { Origin: appOrigin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, email: username + '@example.test', password, confirmPassword: password }),
  });
  assert.equal(registered.status, 201);
  const ready = (expression, label, timeout) => until(() => evaluate(expression), label, timeout);
  const tap = async (scan, value) => { await key('keyDown', scan, value); await key('keyUp', scan, value); };
  const walk = async (scan, value, target, label) => {
    if (await evaluate(target)) return;
    await key('keyDown', scan, value);
    try { await ready(target, label); }
    finally { await key('keyUp', scan, value); }
    await delay(130);
  };
  const talk = async name => {
    await ready(`document.querySelector('.quest-prompt:not([hidden])')?.textContent.includes(${JSON.stringify(name)})`, name);
    await tap('KeyF', 'f');
    await ready(`document.querySelector('.quest-panel[open] h2')?.textContent === ${JSON.stringify(name)}`, 'verified NPC dialogue');
  };
  const aim = async (target = true) => {
    const point = await evaluate(`(() => {
      const p = classProbe.player;
      const t = ${target ? 'classProbe.enemies[0]' : '{x:p.x - 150,y:p.y - 200}'};
      return { x: t.x - Math.max(0, Math.min(2400 - innerWidth, p.x - innerWidth / 2)),
        y: t.y - Math.max(0, Math.min(2400 - innerHeight, p.y - innerHeight / 2)) };
    })()`);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
    return point;
  };

  await send('Page.addScriptToEvaluateOnNewDocument', { source: '(' + installProbe.toString() + ')()' });
  await size(1120, 780);
  await navigate(appOrigin);
  await screen('WELCOME');
  await click('Đăng nhập');
  await login(username, password);
  await screen('CHARACTER_SELECT');
  await click('Tạo nhân vật');
  await screen('CHARACTER_CREATE');
  await evaluate(`[...document.querySelectorAll('.class-choice')].find(el => el.querySelector('strong').textContent === ${JSON.stringify(profile.name)}).click()`);
  await fill('characterName', character);
  await ready(`document.querySelector('.class-description').textContent.includes(${JSON.stringify(profile.signature)})`, 'signature preview');
  await screenshot('class-creation');
  await click('Xác nhận tạo nhân vật');
  await screen('CHARACTER_SELECT');
  await ready(`document.querySelector('.character-name')?.textContent === ${JSON.stringify(character)}`, 'verified roster details');
  const { rows: [created] } = await fixture.query(`SELECT c.id, cl.code, s.base_hp, s.base_mp, s.base_attack, s.base_defense, s.move_speed
    FROM characters c JOIN character_classes cl ON cl.id = c.class_id JOIN character_stats s ON s.character_id = c.id WHERE c.name = $1`, [character]);
  assert.deepEqual(created, { id: created.id, code, ...profile.stats });
  if (code !== 'SWORD_CULTIVATOR') {
    assert(await evaluate("[...document.querySelectorAll('button')].find(el => el.textContent === 'Vào thế giới').disabled"));
  }
  // Earlier quests are a labeled fixture. This run earns level and resources by fighting.
  for (const [quest, count] of [['Q001', 1], ['Q002', 3], ['Q003', 1]]) {
    const uuid = randomUUID();
    await fixture.query(`INSERT INTO character_quests(character_id,quest_id,objective_counts,completion_event_id,completed_at)
      VALUES($1,$2,$3,$4,now())`, [created.id, quest, JSON.stringify([count]), uuid.slice(0, 14) + '8' + uuid.slice(15)]);
  }
  await click('Vào Bích Lâm');
  await screen('IN_WORLD');
  await ready(`classProbe.skill?.classCode === '${code}' && classProbe.inventory && classProbe.journal?.filter(q => q.id <= 'Q003').length === 3`, 'class, bag and quest synchronization');
  assert.equal(await evaluate('classProbe.socket.protocol'), 'ggd-auth-character-v1-compact-world-1');
  await evaluate("document.querySelector('#gameCanvas').focus()");
  await walk('KeyD', 'd', 'classProbe.player.x > 575', 'approach living Linh Thú');
  await aim(code !== 'SWORD_CULTIVATOR');
  await tap('Digit2', '2');
  const cost = code === 'SPELL_CULTIVATOR' ? 20 : code === 'FORMATION_MASTER' ? 25 : 24;
  await ready(`classProbe.player.mp <= ${profile.stats.base_mp - cost + 2} && classProbe.skill.skillMs > 0`, 'committed signature MP and cooldown');
  if (code === 'SPELL_CULTIVATOR') {
    await ready('classProbe.blasts > 0 && classProbe.enemies[0].slowMs > 0 && classProbe.attacks.includes(30)', 'blast damage and slow on Linh Thú');
  } else if (code === 'FORMATION_MASTER') {
    await ready('classProbe.fields.length === 1 && classProbe.skill.shielded', 'visible active ward');
    await ready('classProbe.hits.some(hit => hit.shielded && hit.damage === 3)', 'actual mitigated melee hit');
  } else {
    await ready('classProbe.shots > 0', 'Tam Kiếm Trận projectiles');
  }
  await screenshot('signature-skill');
  const priorHits = await evaluate('classProbe.attacks.length');
  for (let i = 0; i < 65 && !await evaluate("classProbe.inventory.drops.some(drop => drop.code === 'LINH_THACH')"); i++) {
    const distance = await evaluate('classProbe.enemies[0].x - classProbe.player.x');
    if (distance > 125 && code !== 'SPELL_CULTIVATOR') {
      await walk('KeyD', 'd', 'classProbe.enemies[0].x - classProbe.player.x < 100', 'approach primary range');
    }
    const cursor = await aim();
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...cursor });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...cursor });
    await delay(180);
  }
  await ready(`classProbe.attacks.length > ${priorHits} && classProbe.progress.experience === '5' && classProbe.progress.level === 2`,
    'primary hit and durable EXP');
  await ready("classProbe.inventory.drops.some(drop => drop.code === 'LINH_THACH')", 'durable owner loot');
  await walk('KeyD', 'd', 'classProbe.inventory.drops[0].x - classProbe.player.x < 65', 'pickup range');
  for (let i = 0; i < 4 && !await evaluate("classProbe.inventory.balance === '5' && classProbe.inventory.items.some(i => i.code === 'LINH_THAO')"); i++) {
    const remaining = await evaluate('classProbe.inventory.drops.length');
    await ready("document.querySelector('.loot-prompt:not([hidden])')", 'pickup prompt');
    await tap('KeyG', 'g');
    await ready('classProbe.inventory.drops.length < ' + remaining, 'accepted owner pickup');
  }
  assert(await evaluate("classProbe.inventory.balance === '5' && classProbe.inventory.items.some(i => i.code === 'LINH_THAO')"));
  await walk('KeyA', 'a', 'classProbe.player.x < 367', 'return to guide');
  await walk('KeyW', 'w', 'classProbe.player.y < 411', 'Mộc Linh range');
  await tap('KeyB', 'b');
  await ready("document.querySelector('[data-inventory-focus=starter]:not([disabled])')", 'one-time starter action');
  await click('Nhận hành trang từ Mộc Linh');
  await ready(`classProbe.inventory.items.some(i => i.code === '${weapon}')`, 'class-specific starter equipment');
  await evaluate(`document.querySelector('[data-item=${weapon}]').click()`);
  await click('Trang bị', '[data-inventory-focus=equip]');
  await ready(`classProbe.inventory.items.some(i => i.code === '${weapon}' && i.equipped === 'WEAPON') &&
    classProbe.progress.effective.attack === ${profile.stats.base_attack + 7}`, 'weapon attack applied on server');
  await screenshot('equipped-class-weapon');
  await tap('Escape', 'Escape');
  await talk('Mộc Linh');
  await click('Cửa hàng Mộc Linh');
  await ready("document.querySelectorAll('.shop-product').length === 6 && classProbe.catalog.length === 6", 'shop catalog');
  await tap('Escape', 'Escape');
  await walk('KeyS', 's', 'classProbe.player.y > 446', 'east trail latitude');
  await walk('KeyD', 'd', 'classProbe.player.x > 1233', 'east trail to altar');
  await walk('KeyS', 's', 'classProbe.player.y > 553', 'cultivation range');
  await talk('Linh Đài');
  await click('Tu luyện tại Linh Đài');
  await ready("document.querySelector('.cultivation-panel[open] button.primary:not([hidden])')", 'cultivation panel');
  await click('Tu luyện', '.cultivation-panel button.primary');
  await ready("classProbe.progress.realmStage === 2 && classProbe.inventory.balance === '0'", 'committed cultivation');
  await screenshot('class-cultivation');
  await tap('Escape', 'Escape');
  const admissions = await evaluate('classProbe.welcomes.length');
  const playerId = await evaluate('classProbe.welcomes.at(-1).playerId');
  await evaluate("classProbe.socket.close(4002, 'Class fixture reconnect')");
  await ready('classProbe.welcomes.length > ' + admissions, 'reconnect welcome');
  await screen('IN_WORLD');
  assert.equal(await evaluate('classProbe.welcomes.at(-1).playerId'), playerId);
  await ready("classProbe.cultivation.current.stage === 2 && classProbe.progress.experience === '5'", 'committed progression retained');
  const { rows: [persisted] } = await fixture.query(`SELECT c.realm_stage,c.level,c.experience,w.linh_thach,i.item_code
    FROM characters c JOIN character_wallets w ON w.character_id = c.id JOIN inventory_items i
    ON i.character_id = c.id AND i.equipped_slot = 'WEAPON' WHERE c.id = $1`, [created.id]);
  assert.deepEqual(persisted, { realm_stage: 2, level: 2, experience: '5', linh_thach: '0', item_code: weapon });
  result.classCombat = { code, questFixture: 'Q001–Q003 already completed', cost, persisted,
    hits: await evaluate('classProbe.attacks'), incoming: await evaluate('classProbe.hits') };
  pass(profile.name + ' created, signature and primary confirmed, one kill, loot, starter equipment, shop, quests, cultivation and reconnect');
}, { backend: { CHARACTER_GRACE_MS: '6500', CHARACTER_COMBAT_LIMIT_MS: '10000', CHARACTER_COMBAT_QUIET_MS: '1500' } });
