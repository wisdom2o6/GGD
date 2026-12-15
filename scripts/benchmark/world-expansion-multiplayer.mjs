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
import { createQuestRepository } from '../../src/server/db/quests.ts';
import { ServerMetrics } from '../../src/server/metrics/ServerMetrics.ts';
import { CLASS_PROFILES } from '../../src/shared/classCombat.ts';
import { MAX_ACTIVE_PROJECTILES, MAX_PLAYERS } from '../../src/shared/config.ts';
import { JADE_FOREST, PORTALS, REGIONS } from '../../src/shared/worldMap.ts';
import { LoadClient, createMeasurements } from './LoadClient.mjs';

const count = Number(process.argv[2]);
const duration = Number(process.argv[3]);
assert([3, 8, 64].includes(count) && Number.isInteger(duration) && duration >= 10);
const output = resolve(process.argv[4] ?? 'benchmarks/results/world-expansion/' + count + '-' + Date.now());
await mkdir(output, { recursive: true });
const report = { count, duration, assertions: [], highWater: {}, regions: {}, travels: 0, isolatedFrames: 0 };
const config = readDatabaseConfig(process.env, true);
const schema = 'ggd_regions_' + randomUUID().replaceAll('-', '');
const admin = createDatabase(config);
const db = createDatabase(config, schema);
const origin = 'http://127.0.0.1:5173';
const authConfig = readAuthConfig({
  AUTH_ENABLED: 'true', JWT_SECRET: randomBytes(32).toString('base64url'), JWT_ISSUER: 'regions-fixture',
  JWT_AUDIENCE: 'regions-load', AUTH_ALLOWED_ORIGIN: origin, AUTH_COOKIE_SECURE: 'false',
}, '127.0.0.1');
const schools = Object.keys(CLASS_PROFILES);
const entries = [];
const clients = [];
const stats = createMeasurements();
const metrics = new ServerMetrics();
let server;
let pulse;
let created = false;
let failure;

async function until(read, label, timeout = 8000) {
  const start = performance.now();
  while (performance.now() - start < timeout) {
    if (read()) return;
    await delay(25);
  }
  assert.fail('Timed out: ' + label);
}

const own = client => client.snapshot?.players.find(player => player.id === client.id);
const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
function move(client, from, to, stopAt = 27, aimAt = to, action) {
  const d = gap(from, to);
  const map = REGIONS[client.map];
  client.input(d > stopAt ? { x: (to.x - from.x) / d, y: (to.y - from.y) / d } : { x: 0, y: 0 },
    { x: aimAt.x / map.width, y: aimAt.y / map.height }, action);
}
function highWater(target, current) {
  for (const [key, value] of Object.entries(current)) if (typeof value === 'number' && key !== 'tick') {
    target[key] = Math.max(target[key] ?? 0, value);
  }
}

try {
  await admin.query('CREATE SCHEMA ' + schemaIdentifier(schema));
  created = true;
  await migrate(db);
  const http = await createAuthHttp(db, authConfig);
  const accounts = createAccountRepository(db);
  const sessions = createAuthSessionRepository(db);
  const chars = createCharacterRepository(db);
  const catalogs = await createCatalogRepository(db).listClasses();
  const tokens = createAccessTokens(authConfig);
  for (let index = 0; index < count; index++) {
    const classCode = schools[index % 3];
    const username = 'region_load_' + index;
    const account = await accounts.create({ username, email: username + '@example.test', passwordHash: 'isolated-load-fixture' });
    const expiresAt = new Date(Date.now() + 420_000);
    const session = await sessions.create({ accountId: account.id, refreshTokenHash: randomUUID(), expiresAt });
    const assignment = index < 3 ? 'boss' : ['loop', 'ruins', 'forest'][index % 3];
    const spawn = assignment === 'loop' ? PORTALS['forest-city'] : assignment === 'forest' ? { x: 610, y: 460 } : PORTALS['forest-ruins'];
    const combatFixture = assignment === 'boss';
    const { character } = await chars.create({ accountId: account.id, classId: catalogs.find(row => row.code === classCode).id,
      realmId: 1, mapId: JADE_FOREST.id, name: 'Di tích ' + index, x: spawn.x, y: spawn.y + (index % 7) * 5,
      stats: combatFixture ? { ...CLASS_PROFILES[classCode].stats, baseHp: 500, baseAttack: 62, baseDefense: 19 } : CLASS_PROFILES[classCode].stats });
    await db.query('UPDATE characters SET level=5, realm_stage=2 WHERE id=$1', [character.id]);
    if (assignment !== 'forest') for (const [quest, count] of [['Q001', 1], ['Q002', 3], ['Q003', 1]]) {
      const uuid = randomUUID();
      await db.query(`INSERT INTO character_quests(character_id,quest_id,objective_counts,completion_event_id,completed_at)
        VALUES($1,$2,$3,$4,now())`, [character.id, quest, JSON.stringify([count]), uuid.slice(0, 14) + '8' + uuid.slice(15)]);
    }
    const { accessToken } = await tokens.issue(account.id, session.id, expiresAt);
    entries.push({ origin, token: accessToken, characterId: character.id, destination: JADE_FOREST.code,
      inventory: true, expandedWorld: true, classCode, assignment });
  }
  server = await startGameServer({ port: 0, authenticated: { origin, service: http.authorization,
    selectCharacter: http.selectCharacter, verifyResume: http.verifyResume,
    retention: { graceMs: 6500, hardLimitMs: 10000, quietMs: 1500 } }, grantExperience: chars.grantExperience,
    inventoryRepository: createInventoryRepository(db), questRepository: createQuestRepository(db),
    persistence: { write: chars.savePosition, recover: chars.recoverPosition, canWrite: db.canStartBackground, intervalMs: 800 },
    metrics, log() {} });
  const connect = index => new LoadClient(server.port, 'PVE', stats, { format: 'compact', auth: entries[index] });
  for (let index = 0; index < count; index++) {
    for (let attempt = 0; ; attempt++) {
      const client = connect(index);
      try { await client.joined; clients.push(client); break; }
      catch (error) {
        await client.close();
        if (attempt >= 3 || !['DB_BUSY', 'AUTH_BUSY', 'UPGRADE_BUSY'].includes(error.code)) throw error;
        await delay(125 * (attempt + 1));
      }
    }
  }
  await until(() => clients.every(client => client.progress && client.journal && own(client)), 'initial committed state');
  const first = clients[0];
  first.travel('forest-city');
  await until(() => first.travelRejection === 'POSITION_OR_COMBAT', 'wrong portal range');
  first.holdTravelAck = true;
  first.travel('forest-ruins');
  await until(() => first.travelChallenge, 'destination synchronization challenge');
  const oldId = first.id;
  const arrival = own(first);
  first.send({ version: 1, type: 'sync_ack', tick: first.travelChallenge.tick, syncId: randomUUID() });
  first.send({ version: 1, type: 'input', seq: 999999, generation: 0, move: { x: 1, y: 0 }, aim: { x: .5, y: .5 } });
  first.send({ version: 1, type: 'map_travel', generation: 0, portal: 'forest-ruins' });
  await until(() => first.travelRejection === 'DENIED', 'duplicate map request rejected');
  assert.deepEqual([own(first).x, own(first).y], [arrival.x, arrival.y]);
  await until(() => clients.slice(1).every(peer => peer.snapshot?.players.every(player => player.id !== oldId)),
    'source no longer sees transferred character');
  assert.deepEqual(first.snapshot.players.map(player => player.id), [oldId]);
  await first.close();
  clients[0] = connect(0);
  await clients[0].joined;
  assert.equal(clients[0].id, oldId);
  assert.equal(clients[0].map, 'HUYEN_CO_RUINS');
  report.assertions.push('Out-of-range and duplicate travel rejected. Invalid ACK and stale input did not move the character. Disconnect during travel resumed the same entity at destination.');
  assert.deepEqual(stats.errors, ['INVALID_SYNC']);
  report.expectedPreflightRejections = [...stats.errors];
  stats.failures = 0;
  stats.errors.length = 0;

  const bossIds = new Set();
  const bossHits = new Set();
  const bossSurvivors = new Set();
  const phases = new Set();
  const warnings = new Set();
  const nextAction = new Map();
  const lastAttempt = new Map();
  const lastFrame = new Map();
  const picked = new Set();
  let hitCount = 0;
  for (const client of clients) {
    const receive = client.receiveSnapshot.bind(client);
    client.receiveSnapshot = (snapshot, bytes) => {
      receive(snapshot, bytes);
      const target = snapshot.enemies?.find(enemy => enemy.definition === 'RUIN_BOSS');
      if (target) {
        bossIds.add(target.id);
        phases.add(target.phase);
        if (target.warning) warnings.add(target.warning.kind);
        for (const event of [...(snapshot.combatEvents ?? []), ...(snapshot.projectileEvents ?? [])]) {
          if (event.attackerId === client.id && event.targetId === target.id) bossHits.add(client.id);
        }
        if (snapshot.counterattackEvents?.some(event => event.attackerId === target.id && event.targetId === client.id) &&
            snapshot.players.some(player => player.id === client.id && player.hp > 0)) bossSurvivors.add(client.id);
      }
    };
  }

  metrics.reset();
  stats.started = performance.now();
  stats.active = true;
  pulse = setInterval(() => {
    if (failure) return;
    try {
      const now = performance.now();
      const resource = server.readResources();
      highWater(report.highWater, resource);
      for (const [map, counters] of Object.entries(resource.regions)) highWater(report.regions[map] ??= {}, counters);
      assert(resource.players <= MAX_PLAYERS && resource.projectiles <= MAX_ACTIVE_PROJECTILES && resource.formations <= MAX_PLAYERS);
      const peerRegions = new Map(clients.map(client => [client.id, client.pendingMap ?? client.map]));
      clients.forEach((client, index) => {
        const position = own(client);
        if (!position || client.pendingMap) return;
        const { assignment, classCode } = entries[index];
        if (client.snapshot.tick !== lastFrame.get(client)) {
          lastFrame.set(client, client.snapshot.tick);
          const peers = client.snapshot.players;
          // Expected regions can be one frame ahead while peers acknowledge a transfer.
          assert(peers.every(peer => peerRegions.get(peer.id) === client.map ||
            clients.some(candidate => candidate.id === peer.id && now - (lastAttempt.get(candidate) ?? 0) < 300)));
          report.isolatedFrames++;
        }
        const route = assignment === 'loop'
          ? (client.map === 'THIEN_CO_CITY' ? 'city-forest' : 'forest-city')
          : (assignment !== 'forest' && client.map === 'JADE_FOREST' ? 'forest-ruins' : undefined);
        if (route) {
          const portal = PORTALS[route];
          move(client, position, portal, 40);
          if (gap(position, portal) < 70 && now - (lastAttempt.get(client) ?? 0) > 1300) {
            lastAttempt.set(client, now);
            if (assignment !== 'loop' || now - stats.started > 1000) client.travel(route);
          }
          return;
        }
        if (!position.hp) return;
        const drop = client.inventory?.drops.find(item => !picked.has(item.id) && item.expiresAt > Date.now() && gap(position, item) < 175);
        if (drop) {
          move(client, position, drop, 34);
          if (gap(position, drop) < 50) {
            picked.add(drop.id);
            client.send({ version: 1, type: 'inventory_action', operation: 'pickup', requestId: randomUUID(), dropId: drop.id });
          }
          return;
        }
        const boss = client.snapshot.enemies?.find(enemy => enemy.definition === 'RUIN_BOSS');
        const alive = client.snapshot.enemies?.filter(enemy => enemy.hp && enemy.definition !== 'RUIN_BOSS') ?? [];
        const enemy = assignment === 'boss' && boss?.hp && position.x >= 1950 ? boss :
          assignment === 'boss' ? undefined : alive.reduce((best, next) => !best || gap(position, next) < gap(position, best) ? next : best, undefined);
        const destination = enemy ?? (assignment === 'boss' && position.x < 1950 ? { x: 2070, y: 1600 } : position);
        const cooldownReady = (nextAction.get(client) ?? 0) <= now;
        let action;
        if (enemy && gap(position, enemy) < (classCode === 'SPELL_CULTIVATOR' ? 225 : 83) && cooldownReady) {
          action = hitCount++ % 5 === 0 ? 'SKILL_2' : 'ATTACK';
          nextAction.set(client, now + 400);
        }
        move(client, position, destination, classCode === 'SPELL_CULTIVATOR' && enemy ? 150 : 53, enemy, action);
      });
    } catch (error) { failure = error; }
  }, 50);
  await delay(duration * 1000);
  clearInterval(pulse);
  stats.active = false;
  report.actualSeconds = (performance.now() - stats.started) / 1000;
  report.client = stats.report();
  report.metrics = metrics.report();
  report.travels = clients.reduce((sum, client) => sum + (client.travels ?? 0), 0);
  report.boss = { instances: bossIds.size, phases: [...phases], warnings: [...warnings],
    classesDamaging: clients.flatMap((client, i) => bossHits.has(client.id) ? [entries[i].classCode] : []),
    classesSurvivingHits: clients.flatMap((client, i) => bossSurvivors.has(client.id) ? [entries[i].classCode] : []) };
  report.durable = (await db.query(`SELECT
    (SELECT count(*)::int FROM character_experience_rewards) AS rewards,
    (SELECT count(*)::int FROM character_loot_drops WHERE claimed_at IS NOT NULL) AS claims,
    (SELECT count(*)::int FROM character_experience_rewards WHERE experience_awarded=350) AS bosses,
    (SELECT count(*)::int FROM characters WHERE version > 0) AS checkpoints`)).rows[0];
  if (failure) throw failure;
  assert.equal(stats.failures, 0, JSON.stringify(stats.errors));
  assert.equal(stats.unexpectedCloses, 0);
  assert.equal(bossIds.size, 1);
  assert(stats.snapshotCount > count * duration * 14);
  if (count === 3) {
    assert.equal(bossHits.size, 3);
    assert.equal(bossSurvivors.size, 3);
    assert(warnings.has('shockwave') && report.durable.bosses >= 1);
  } else {
    assert(report.regions.THIEN_CO_CITY.players > 0 && report.regions.JADE_FOREST.players > 0 && report.regions.HUYEN_CO_RUINS.players > 0);
    assert(report.durable.rewards > 0 && report.durable.claims > 0 && report.durable.checkpoints > 0);
  }
  report.status = 'PASS';
} catch (error) {
  report.status = 'FAIL';
  report.error = error.stack;
  process.exitCode = 1;
} finally {
  clearInterval(pulse);
  await Promise.all(clients.map(client => client.close()));
  await server?.close();
  await db.close();
  if (created) await admin.query('DROP SCHEMA ' + schemaIdentifier(schema) + ' CASCADE');
  await admin.close();
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ output, status: report.status, error: report.error, boss: report.boss, durable: report.durable }));
}
