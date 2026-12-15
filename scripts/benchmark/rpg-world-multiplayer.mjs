import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { startGameServer } from '../../src/server/GameServer.ts';
import { createAuthHttp } from '../../src/server/auth/http.ts';
import { readAuthConfig } from '../../src/server/auth/config.ts';
import { createAccessTokens } from '../../src/server/auth/tokens.ts';
import { readDatabaseConfig } from '../../src/server/db/config.ts';
import { createDatabase, schemaIdentifier } from '../../src/server/db/database.ts';
import { migrate } from '../../src/server/db/migrations.ts';
import { createAccountRepository, createAuthSessionRepository, createCatalogRepository, createCharacterRepository } from '../../src/server/db/repositories.ts';
import { createInventoryRepository } from '../../src/server/db/inventory.ts';
import { createCultivationRepository } from '../../src/server/db/cultivation.ts';
import { MOC_LINH_SHOP as shop } from '../../src/shared/shopProtocol.ts';
import { createQuestRepository } from '../../src/server/db/quests.ts';
import { ServerMetrics } from '../../src/server/metrics/ServerMetrics.ts';
import { JADE_FOREST } from '../../src/shared/worldMap.ts';
import { LoadClient, createMeasurements } from './LoadClient.mjs';

const count = Number(process.argv[2]);
const questMode = process.argv.includes('--quests');
const cultivationMode = process.argv.includes('--cultivation');
const inventoryMode = process.argv.includes('--inventory') || cultivationMode;
const shopMode = process.argv.includes('--shop');
assert(!shopMode || inventoryMode);
assert(!cultivationMode || !shopMode);
const twoLoot = inventoryMode && count === 2 && !cultivationMode;
assert(!(questMode && inventoryMode));
assert((questMode || inventoryMode ? [2, 8, 64] : [8, 64]).includes(count));
const out = resolve(process.argv.slice(3).find(arg => !arg.startsWith('--')) ??
  (inventoryMode ? 'benchmarks/results/inventory/multiplayer' :
    questMode ? 'benchmarks/results/quest-world/multiplayer' : 'benchmarks/results/rpg-world/multiplayer'));
await mkdir(out, { recursive: true });
const schema = 'ggd_rpgload_' + randomUUID().replaceAll('-', '');
const dbConfig = readDatabaseConfig(process.env, true);
const admin = createDatabase(dbConfig);
const db = createDatabase(dbConfig, schema);
const origin = 'http://127.0.0.1:5173';
const config = readAuthConfig({
  AUTH_ENABLED: 'true', JWT_SECRET: randomBytes(32).toString('base64url'), JWT_ISSUER: 'forest-fixture',
  JWT_AUDIENCE: 'forest-load', AUTH_ALLOWED_ORIGIN: origin, AUTH_COOKIE_SECURE: 'false',
}, '127.0.0.1');
const clients = [];
const stats = createMeasurements();
const metrics = new ServerMetrics();
const report = { clients: count, forest: count === 8 ? 5 : count, questMode, inventoryMode, cultivationMode,
  durationSeconds: cultivationMode ? 30 : 15, assertions: [] };
let created = false;
let server;
let pulse;
try {
  await admin.query('CREATE SCHEMA ' + schemaIdentifier(schema));
  created = true;
  await migrate(db);
  const http = await createAuthHttp(db, config);
  const accounts = createAccountRepository(db);
  const sessions = createAuthSessionRepository(db);
  const repo = createCharacterRepository(db);
  const arena = await createCatalogRepository(db).findMapByCode('COMBAT_ARENA');
  const tokens = createAccessTokens(config);
  const entries = [];
  for (let index = 0; index < count; index++) {
    const username = 'load_forest_' + index;
    const account = await accounts.create({ username, email: username + '@example.test', passwordHash: 'isolated-load-fixture' });
    const expiresAt = new Date(Date.now() + 300_000);
    const session = await sessions.create({ accountId: account.id, refreshTokenHash: randomUUID(), expiresAt });
    const forest = index < report.forest;
    const native = forest && index % 2 === 1;
    const altarFixture = cultivationMode && index === 1;
    const { character } = await repo.create({ accountId: account.id, classId: 1, realmId: 1, name: 'Kiếm thử ' + index,
      mapId: native ? JADE_FOREST.id : arena.id, x: altarFixture ? 1250 : twoLoot && index === 1 ? 1660 : 355, y: altarFixture ? 585 : 440,
      stats: { base_hp: 100, base_mp: 100, base_attack: index === 0 || (twoLoot && index === 1) ? 38 : 10, base_defense: 5, move_speed: 350 } });
    if (altarFixture) {
      const uuid = randomUUID();
      await db.query('UPDATE characters SET level = 2 WHERE id = $1', [character.id]);
      await db.query(`INSERT INTO character_quests(character_id,quest_id,objective_counts,completion_event_id,completed_at)
        VALUES($1,'Q003','[1]',$2,now())`, [character.id, uuid.slice(0, 14) + '8' + uuid.slice(15)]);
      await db.query('INSERT INTO character_wallets(character_id,linh_thach) VALUES($1,20)', [character.id]);
      await db.query(`INSERT INTO inventory_items(id,character_id,item_code,max_stack,quantity,inventory_slot)
        VALUES($1,$2,'LINH_THAO',99,2,0)`, [randomUUID(), character.id]);
    }
    const { accessToken: token } = await tokens.issue(account.id, session.id, expiresAt);
    entries.push({ origin, token, characterId: character.id, destination: forest ? JADE_FOREST.code : undefined,
      native, accountId: account.id, quests: questMode && forest && (index < 2 || index % 4 === 0),
      inventory: inventoryMode && forest && (index < 2 || index % 8 === 0) });
  }
  server = await startGameServer({ port: 0, combatMode: 'PVP', authenticated: {
    origin, service: http.authorization, selectCharacter: http.selectCharacter, verifyResume: http.verifyResume,
    retention: { graceMs: 6500, hardLimitMs: 10000, quietMs: 1500 },
  }, metrics, grantExperience: repo.grantExperience, questRepository: questMode || inventoryMode ? createQuestRepository(db) : undefined,
    inventoryRepository: inventoryMode ? createInventoryRepository(db) : undefined,
    cultivationRepository: cultivationMode ? createCultivationRepository(db) : undefined, persistence: {
    write: repo.savePosition, recover: repo.recoverPosition, canWrite: db.canStartBackground, intervalMs: 400,
  }, log() {} });
  const connect = index => new LoadClient(server.port, entries[index].destination ? 'PVE' : 'PVP', stats,
    { format: index % 4 === 1 ? 'legacy' : 'compact', auth: entries[index] });
  for (let index = 0; index < count; index += 2) {
    const group = entries.slice(index, index + 2).map((_, offset) => connect(index + offset));
    clients.push(...group);
    await Promise.all(group.map(client => client.joined));
  }
  assert.equal(server.readResources().forestPlayers, report.forest);
  assert.equal(new Set(clients.map(client => client.id)).size, count);
  async function until(predicate, label) {
    const deadline = performance.now() + 5000;
    while (performance.now() < deadline) {
      if (predicate()) return;
      await delay(25);
    }
    assert.fail('Timed out: ' + label);
  }
  const questState = (index, id) => clients[index].journal?.find(entry => entry.id === id);
  async function verifyCultivation() {
    const [distant, cultivator] = clients;
    const send = (client, type, fields = {}) => client.send({ version: 1, type, ...fields });
    await until(() => cultivator.cultivation?.current.stage === 1 && distant.cultivation?.current.stage === 1, 'cultivation states after ACK');
    send(distant, 'cultivation_open');
    send(cultivator, 'cultivation_open');
    await until(() => distant.altarOpen === false && cultivator.altarOpen === true, 'only nearby controller opens altar');
    const order = { requestId: randomUUID(), config: 1, source: { realm: 'QI_REFINING', stage: 1 } };
    send(cultivator, 'cultivation_advance', order);
    send(cultivator, 'cultivation_advance', order);
    const competing = { ...order, requestId: randomUUID() };
    send(cultivator, 'cultivation_advance', competing);
    send(distant, 'cultivation_status', order);
    await until(() => cultivator.cultivationReplies?.length === 3 && distant.cultivationReplies?.length === 1,
      'duplicate, competing source and separate owner replies');
    assert.deepEqual(cultivator.cultivationReplies.map(frame => frame.reason ?? frame.status), ['committed', 'committed', 'STALE']);
    assert.equal(distant.cultivationReplies[0].reason, 'NO_RECEIPT');
    assert.equal(cultivator.inventory.balance, '15');
    assert.equal(cultivator.inventory.items.find(item => item.code === 'LINH_THAO').quantity, 1);
    assert.equal(cultivator.progress.effective.maxHp, 109);
    assert.equal(cultivator.progress.effective.maxMp, 106);
    assert.equal(distant.cultivation.current.stage, 1);
    report.assertions.push('Seeded level/Q003/resources for client 2: range denies distant client; duplicate receipt and competing source debit once; other owner cannot read receipt');
  }
  const shopSend = (client, type, order = {}) => client.send({ version: 1, type, shop, ...order });
  let walkToShop = false;
  let cultivationDone = false;
  if (shopMode) {
    shopSend(clients[0], 'shop_open');
    await until(() => clients[0].shopAccess?.type === 'shop_catalog', 'NPC catalog for nearby controller');
    assert.equal(clients[0].shopAccess.products.length, 6);
    const order = { item: 'HOI_LINH_DAN', quantity: 1, requestId: randomUUID() };
    shopSend(clients[0], 'shop_buy', order);
    await until(() => clients[0].shopReplies?.some(reply => reply.requestId === order.requestId && reply.reason === 'FUNDS'),
      'authoritative empty-wallet validation');
    if (count === 2) {
      shopSend(clients[1], 'shop_open');
      await until(() => clients[1].shopAccess?.type === 'shop_closed', 'distant controller denied catalog');
    }
    report.assertions.push('Nearby inventory controller receives six products, empty wallet is rejected');
  }
  if (questMode) {
    const request = (client, requestId, operation, quest, target = 'moc-linh') => {
      client.send({ version: 1, type: 'quest_action', operation, quest, target, requestId });
      return until(() => client.questReply?.requestId === requestId, operation + ' ' + quest);
    };
    await until(() => [0, 1].every(index => questState(index, 'Q001')?.state === 'AVAILABLE'), 'independent journal sync');
    await Promise.all(clients.slice(0, 2).map(client => request(client, 1, 'accept', 'Q001')));
    assert([0, 1].every(index => questState(index, 'Q001').state === 'ACTIVE'));
    await request(clients[0], 2, 'interact', undefined, 'guide-station');
    assert.equal(questState(0, 'Q001').state, 'READY');
    assert.equal(questState(1, 'Q001').state, 'ACTIVE');
    await Promise.all(clients.slice(0, 2).map(client => request(client, 3, 'turn_in', 'Q001')));
    assert.equal(clients[1].questReply.type, 'quest_rejected');
    assert.equal(questState(0, 'Q001').state, 'COMPLETED');
    await request(clients[0], 4, 'turn_in', 'Q001');
    await request(clients[0], 5, 'accept', 'Q002');
    await until(() => clients[0].rewardNotices === 1 && questState(0, 'Q002')?.state === 'ACTIVE', 'Q002 active and one reward');
    clients[0].rewardNotices = 0;
    report.assertions.push('Two independent Q001 accepts, one checkpoint and turn-in, duplicate turn-in inert, other character blocked');
  }
  stats.active = true;
  stats.started = performance.now();
  let step = 0;
  let snapshotsWithOwnInput = 0;
  const becameActive = new Set();
  const known = new Set(clients.filter(client => client.map).map(client => client.id));
  const arenaClients = new Set(clients.filter(client => !client.map).map(client => client.id));
  let crossMapFrames = 0;
  let peakDrops = 0;
  pulse = setInterval(() => {
    step++;
    for (const [index, client] of clients.entries()) {
      if (!client.snapshot) continue;
      const privateGroup = client.map ? known : arenaClients;
      const own = client.snapshot.players.find(player => player.id === client.id);
      if (!own) continue;
      if (client.snapshot.players.some(player => !privateGroup.has(player.id))) crossMapFrames++;
      if (own.lastProcessedSeq >= 0) becameActive.add(index);
      snapshotsWithOwnInput += Number(own.lastProcessedSeq >= 0);
      peakDrops = Math.max(peakDrops, client.inventory?.drops.length ?? 0);
      const hunting = index === 0 || (twoLoot && index === 1);
      const enemy = client.snapshot.enemies?.[index === 1 ? 2 : 0];
      const coin = client.inventory?.drops.find(drop => drop.code === 'LINH_THACH');
      if (index === 1 && cultivationMode && !cultivationDone) {
        client.input({ x: 0, y: 0 }, { x: .5, y: .5 });
      } else if (index === 0 && walkToShop) {
        const x = 340 - own.x;
        const y = 385 - own.y;
        const gap = Math.hypot(x, y);
        client.input(gap > 55 ? { x: x / gap, y: y / gap } : { x: 0, y: 0 }, { x: 340 / 2400, y: 385 / 2400 });
      } else if (hunting && twoLoot && coin && client.rewardNotices && client.inventory.balance === '0') {
        const x = coin.x - own.x;
        const y = coin.y - own.y;
        const gap = Math.hypot(x, y);
        client.input(gap > 65 ? { x: x / gap, y: y / gap } : { x: 0, y: 0 }, { x: coin.x / 2400, y: coin.y / 2400 });
      } else if (hunting && enemy?.hp && !client.rewardNotices) {
        const gap = Math.hypot(enemy.x - own.x, enemy.y - own.y);
        client.input(gap > 82 ? { x: (enemy.x - own.x) / gap, y: (enemy.y - own.y) / gap } : { x: 0, y: 0 },
          { x: enemy.x / 2400, y: enemy.y / 2400 }, gap < 150 && step % 12 === 0 ? 'SKILL_2' :
            gap < 77 && step % 5 === 0 ? 'ATTACK' : undefined);
      } else {
        const sign = Math.floor(step / 15) % 2 ? -1 : 1;
        client.input({ x: 0, y: sign }, { x: .7, y: .4 }, step % 210 === 0 ? 'JUMP' : undefined);
      }
      if (step % 24 === 0) client.ping();
    }
  }, 1000 / 30);
  const firstPhase = delay(8000);
  if (cultivationMode) {
    await verifyCultivation();
    cultivationDone = true;
  }
  if (twoLoot) {
    const coins = () => clients.map(client => client.inventory?.drops.find(drop => drop.code === 'LINH_THACH'));
    await until(() => coins().every(Boolean), 'both players earned an exclusive drop');
    const [a, b] = coins();
    assert.notEqual(a.id, b.id);
    assert(!clients[1].inventory.drops.some(drop => drop.id === a.id));
    await until(() => clients.every((client, index) => {
      const own = client.snapshot.players.find(player => player.id === client.id);
      const coin = index ? b : a;
      return Math.hypot(own.x - coin.x, own.y - coin.y) < 77;
    }), 'both controllers in range of their drops');
    const pickup = (client, dropId) => {
      const requestId = randomUUID();
      client.send({ version: 1, type: 'inventory_action', operation: 'pickup', requestId, dropId });
      return until(() => client.inventoryReplies?.has(requestId), 'pickup response').then(() => client.inventoryReplies.get(requestId));
    };
    const outcomes = await Promise.all([pickup(clients[0], a.id), pickup(clients[0], a.id),
      pickup(clients[1], a.id), pickup(clients[1], b.id)]);
    assert.deepEqual(outcomes.slice(0, 2).sort(), ['inventory_rejected', 'inventory_state']);
    assert.deepEqual(outcomes.slice(2), ['inventory_rejected', 'inventory_state']);
    assert(clients.every(client => client.inventory.balance === '5'));
    report.assertions.push('Two private ground drops, denied cross-owner claim, two simultaneous same-owner requests grant currency once');
    if (shopMode) {
      await until(() => clients[0].shopAccess?.type === 'shop_closed', 'walking out invalidates the opened shop');
      walkToShop = true;
      await until(() => {
        const own = clients[0].snapshot.players.find(player => player.id === clients[0].id);
        return Math.hypot(own.x - 340, own.y - 385) < 70;
      }, 'owner returned to NPC');
      shopSend(clients[0], 'shop_open');
      await until(() => clients[0].shopAccess.type === 'shop_catalog', 'owner reopened shop');
      const order = { item: 'HOI_LINH_DAN', quantity: 1, requestId: randomUUID() };
      shopSend(clients[0], 'shop_buy', order);
      shopSend(clients[0], 'shop_buy', order);
      shopSend(clients[1], 'shop_buy', order);
      await until(() => clients[0].shopReplies?.filter(reply => reply.requestId === order.requestId).length === 2 &&
        clients[1].shopReplies?.some(reply => reply.requestId === order.requestId && reply.reason === 'DENIED'), 'concurrent purchase replies');
      assert(clients[0].shopReplies.filter(reply => reply.requestId === order.requestId).every(reply => reply.status === 'committed'));
      assert.deepEqual(clients.map(client => client.inventory.balance), ['0', '5']);
      assert.deepEqual(clients[0].inventory.items.filter(item => item.code === order.item).map(item => item.quantity), [1]);
      assert(!clients[1].inventory.items.some(item => item.code === order.item));
      shopSend(clients[1], 'shop_status', order);
      await until(() => clients[1].shopReplies.some(reply => reply.requestId === order.requestId && reply.reason === 'NO_RECEIPT'),
        'receipt isolated to buying character');
      report.assertions.push('Range exit invalidates shop; concurrent duplicate debits once; distant controller cannot buy or read another receipt');
    }
  }
  await firstPhase;
  assert.equal(clients[0].rewardNotices, 1);
  const firstId = clients[0].id;
  const beforeReconnect = await repo.findByOwner(entries[0].characterId, entries[0].accountId);
  await clients[0].close();
  clients[0] = connect(0);
  await clients[0].joined;
  assert.equal(clients[0].admission, 'resumed');
  assert.equal(clients[0].id, firstId);
  if (questMode) await until(() => questState(0, 'Q002')?.counts[0] === 1, 'reattached Q002 journal');
  if (inventoryMode) await until(() => clients[0].inventory?.balance === (twoLoot && !shopMode ? '5' : '0'), 'reattached inventory');
  clients[0].rewardNotices = 1; // Keep the resumed client from initiating a second deliberate kill.
  await delay(cultivationMode ? 22000 : 7000);
  report.measuredSeconds = (performance.now() - stats.started) / 1000;
  assert.equal(crossMapFrames, 0);
  assert.equal(becameActive.size, count);
  assert.equal(stats.failures, 0);
  assert.equal(stats.unexpectedCloses, 0);
  assert(stats.snapshotCount >= 200 * count);
  assert(clients.every(client => client.snapshot.players.length === (client.map ? report.forest : count - report.forest)));
  assert.deepEqual([beforeReconnect.level, beforeReconnect.experience, beforeReconnect.version], [2, questMode ? '25' : '5', 0]);
  const ledger = await db.query('SELECT experience_awarded FROM character_experience_rewards ORDER BY experience_awarded');
  assert.deepEqual(ledger.rows.map(row => row.experience_awarded), questMode ? ['20', '45'] : twoLoot ? ['45', '45'] : ['45']);
  if (questMode) {
    assert.equal(questState(1, 'Q001')?.counts[0], 0);
    assert.equal(questState(1, 'Q002'), undefined);
    assert.equal(questState(0, 'Q002')?.counts[0], 1);
  }
  const checkpoints = await db.query('SELECT count(*)::int AS count FROM characters WHERE map_id = $1 AND version > 0', [JADE_FOREST.id]);
  assert.equal(checkpoints.rows[0].count, entries.filter(entry => entry.native).length);
  report.assertions.push('AUTH/JOIN/ACK, isolated map snapshots, normal input on every socket, one durable defeat reward, same-entity resume, native map autosaves');
  if (inventoryMode) {
    const { rows: [loot] } = await db.query(`SELECT count(*)::int AS drops,
      count(*) FILTER (WHERE claimed_at IS NOT NULL)::int AS claims FROM character_loot_drops`);
    assert(loot.drops >= (twoLoot ? 4 : 2));
    assert.equal(loot.claims, twoLoot ? 2 : 0);
    report.loot = loot;
    if (shopMode) {
      report.economy = server.readEconomy();
      assert.equal(report.economy.lootCurrency, count === 2 ? '10' : '0');
      assert.equal(report.economy.spentCurrency, count === 2 ? '5' : '0');
      assert.equal(report.economy.duplicates, count === 2 ? 1 : 0);
    }
  }
  if (cultivationMode) {
    const id = entries[1].characterId;
    const { rows: [record] } = await db.query(`SELECT c.realm_stage,w.linh_thach,
      (SELECT count(*)::int FROM character_inventory_operations WHERE character_id = c.id AND fingerprint LIKE 'cultivation:%') AS receipts
      FROM characters c JOIN character_wallets w ON w.character_id = c.id WHERE c.id = $1`, [id]);
    assert.deepEqual(record, { realm_stage: 2, linh_thach: '15', receipts: 1 });
    report.cultivation = record;
  }
  report.observations = { crossMapFrames, peakDrops, inputObservations: snapshotsWithOwnInput, checkpoints: checkpoints.rows[0].count,
    ledger: ledger.rows.length, transport: stats.report(), resources: server.readResources() };
} catch (error) {
  report.failure = error.message;
  report.observations ??= { transport: stats.report(), resources: server?.readResources() };
  process.exitCode = 1;
} finally {
  clearInterval(pulse);
  await Promise.allSettled(clients.map(client => client.close()));
  await server?.close();
  await db.close();
  if (created) await admin.query('DROP SCHEMA ' + schemaIdentifier(schema) + ' CASCADE');
  await admin.close();
  const file = join(out, count + '-clients-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json');
  await writeFile(file, JSON.stringify(report, null, 2));
  console.log(file);
  if (report.failure) console.error(report.failure);
}
