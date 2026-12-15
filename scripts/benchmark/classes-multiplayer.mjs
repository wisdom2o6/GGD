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
import { JADE_FOREST } from '../../src/shared/worldMap.ts';
import { LoadClient, createMeasurements } from './LoadClient.mjs';

const count = Number(process.argv[2]);
const duration = Number(process.argv[3]);
const swordOnly = process.argv.includes('--sword-only');
assert([3, 8, 64].includes(count) && Number.isInteger(duration) && duration >= 10 && duration <= 180);
const destination = resolve('benchmarks/results/classes/multiplayer');
await mkdir(destination, { recursive: true });
const report = { clients: count, duration, swordOnly, assertions: [] };
const config = readDatabaseConfig(process.env, true);
const schema = 'ggd_classload_' + randomUUID().replaceAll('-', '');
const admin = createDatabase(config);
const db = createDatabase(config, schema);
const origin = 'http://127.0.0.1:5173';
const authConfig = readAuthConfig({
  AUTH_ENABLED: 'true', JWT_SECRET: randomBytes(32).toString('base64url'), JWT_ISSUER: 'classes-fixture',
  JWT_AUDIENCE: 'classes-load', AUTH_ALLOWED_ORIGIN: origin, AUTH_COOKIE_SECURE: 'false',
}, '127.0.0.1');
const clients = [];
const entries = [];
const stats = createMeasurements();
const metrics = new ServerMetrics();
const invalidSnapshots = [];
stats.onInvalidSnapshot = (frame, compact) => {
  if (invalidSnapshots.length < 3 && !invalidSnapshots.some(item => item.frame.k === frame.k)) invalidSnapshots.push({ frame, compact });
};
const schools = ['SWORD_CULTIVATOR', 'SPELL_CULTIVATOR', 'FORMATION_MASTER'];
let server;
let pulse;
let created = false;

async function until(read, label, maxMs = 5000) {
  const deadline = performance.now() + maxMs;
  while (performance.now() < deadline) {
    if (read()) return;
    await delay(25);
  }
  assert.fail('Timed out: ' + label);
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
    const classCode = swordOnly ? schools[0] : schools[index % 3];
    const username = 'class_load_' + index;
    const account = await accounts.create({ username, email: username + '@example.test', passwordHash: 'isolated-load-fixture' });
    const expiresAt = new Date(Date.now() + 300_000);
    const session = await sessions.create({ accountId: account.id, refreshTokenHash: randomUUID(), expiresAt });
    const home = JADE_FOREST.enemies[index % JADE_FOREST.enemies.length];
    const safeCast = count === 8 && !swordOnly && (index === 1 || index === 2);
    const { x, y } = count === 3 && !swordOnly ?
      [{ x: 704, y: 498 }, { x: 570, y: 460 }, { x: 686, y: 457 }][index] :
      safeCast ? { x: 1230 + index * 30, y: 440 } :
      { x: home.x - 125 - (index % 5) * 13, y: home.y + (index % 7 - 3) * 13 };
    const { character } = await chars.create({ accountId: account.id, classId: catalogs.find(row => row.code === classCode).id,
      realmId: 1, mapId: JADE_FOREST.id, name: 'Kiếm thử ' + index, x, y, stats: CLASS_PROFILES[classCode].stats });
    if (count === 3 && !swordOnly) {
      for (const [quest, completed] of [['Q001', true], ['Q002', false]]) {
        const uuid = randomUUID();
        await db.query(`INSERT INTO character_quests(character_id,quest_id,objective_counts,completion_event_id,completed_at)
          VALUES($1,$2,$3,$4,CASE WHEN $5::boolean THEN now() ELSE NULL END)`,
        [character.id, quest, completed ? '[1]' : '[0]', uuid.slice(0, 14) + '8' + uuid.slice(15), completed]);
      }
    }
    const { accessToken } = await tokens.issue(account.id, session.id, expiresAt);
    entries.push({ origin, token: accessToken, characterId: character.id, destination: JADE_FOREST.code,
      inventory: true, classes: true, classCode, safeCast });
  }
  server = await startGameServer({ port: 0, authenticated: { origin, service: http.authorization,
    selectCharacter: http.selectCharacter, verifyResume: http.verifyResume,
    retention: { graceMs: 6500, hardLimitMs: 10000, quietMs: 1500 } }, grantExperience: chars.grantExperience,
    inventoryRepository: createInventoryRepository(db), questRepository: createQuestRepository(db),
    persistence: { write: chars.savePosition, recover: chars.recoverPosition, canWrite: db.canStartBackground, intervalMs: 400 }, metrics, log() {} });
  const connect = index => new LoadClient(server.port, 'PVE', stats, { format: 'compact', auth: entries[index] });
  report.admissionRetries = 0;
  for (let index = 0; index < entries.length; index++) {
    for (let attempt = 0; ; attempt++) {
      const client = connect(index);
      try {
        await client.joined;
        clients.push(client);
        break;
      } catch (error) {
        await client.close();
        if (attempt === 3 || !['DB_BUSY', 'AUTH_BUSY', 'UPGRADE_BUSY'].includes(error.code)) throw error;
        report.admissionRetries++;
        await delay(150 * (attempt + 1));
      }
    }
  }
  assert.equal(server.readResources().forestPlayers, count);
  await until(() => clients.every((client, index) => client.snapshot?.classCombat?.players.find(state => state.ownerId === client.id)?.classCode === entries[index].classCode),
    'class states on all controllers');

  if (count === 3 && !swordOnly) {
    const [sword, spell, formation] = clients;
    const enemy = () => spell.snapshot.enemies[0];
    await until(() => clients.every(client => client.journal?.some(quest => quest.id === 'Q002' && quest.state === 'ACTIVE')),
      'seeded active Q002 across the three characters');
    const stamp = enemy().generation;
    const hit = (client, action) => client.input({ x: 0, y: 0 }, { x: enemy().x / 2400, y: enemy().y / 2400 }, action);
    hit(formation, 'SKILL_2');
    await until(() => spell.snapshot.classCombat.fields.some(field => field.ownerId === formation.id), 'ward visible to another client');
    hit(spell, 'ATTACK');
    await until(() => enemy().hp === 33, 'Pháp Tu primary causes 15 damage');
    hit(sword, 'ATTACK');
    await until(() => enemy().hp < 33 && enemy().hp > 17, 'Kiếm Tu hit same enemy');
    hit(formation, 'ATTACK');
    await until(() => enemy().hp > 0 && enemy().hp < 15, 'Trận Sư hit same enemy');
    hit(spell, 'SKILL_2');
    await until(() => enemy().hp === 0 && spell.inventory?.drops.some(drop => drop.code === 'LINH_THACH'), 'ranked final hit grants loot');
    const { rows: ledger } = await db.query('SELECT character_id,experience_awarded FROM character_experience_rewards WHERE event_id = $1', [stamp]);
    assert.deepEqual(ledger, [{ character_id: entries[1].characterId, experience_awarded: '45' }]);
    assert(!sword.inventory.drops.length && !formation.inventory.drops.length);
    assert.equal(spell.rewardNotices, 1);
    const { rows: questCredit } = await db.query(`SELECT character_id,objective_counts FROM character_quests
      WHERE quest_id = 'Q002' AND objective_counts <> '[0]'::jsonb`);
    assert.deepEqual(questCredit, [{ character_id: entries[1].characterId, objective_counts: [1] }]);
    const id = formation.id;
    await formation.close();
    clients[2] = connect(2);
    await clients[2].joined;
    assert.equal(clients[2].id, id);
    await until(() => {
      const state = clients[2].snapshot?.classCombat?.players.find(item => item.ownerId === id);
      return state?.skillMs > 0 && !clients[2].snapshot.classCombat.fields.some(field => field.ownerId === id);
    }, 'same-entity resume keeps cooldown, discards field');
    report.assertions.push('Three classes hit a shared enemy, exactly one 45 EXP reward, one Q002 increment and private drop; field visible to peers; reconnect fences ward and keeps cooldown');
  }

  const admissionIds = new Set(clients.map(client => client.id));
  const active = new Set();
  const peaks = { projectiles: 0, fields: 0, players: 0, queuedActions: 0, rewards: 0 };
  let steps = 0;
  let skillShots = 0;
  let shieldSamples = 0;
  metrics.reset();
  stats.active = true;
  stats.started = performance.now();
  pulse = setInterval(() => {
    steps++;
    for (const [index, client] of clients.entries()) {
      const snapshot = client.snapshot;
      const own = snapshot?.players.find(p => p.id === client.id);
      if (!own) continue;
      if (own.lastProcessedSeq >= 0) active.add(index);
      const target = snapshot.enemies[count === 3 ? 0 : index % 4];
      const x = target.x - own.x;
      const y = target.y - own.y;
      const gap = Math.hypot(x, y);
      const { classCode, safeCast } = entries[index];
      if (safeCast && steps <= 14) {
        client.input({ x: 0, y: 0 }, { x: target.x / 2400, y: target.y / 2400 }, steps === 1 ? 'SKILL_2' : undefined);
        continue;
      }
      const desired = classCode === 'SPELL_CULTIVATOR' ? 205 : 72;
      const move = target.hp > 0 && gap > desired ? { x: x / gap, y: y / gap } : { x: 0, y: 0 };
      const canCast = gap <= (classCode === 'FORMATION_MASTER' ? 215 : desired + 42);
      const action = own.hp > 0 && target.hp > 0 ?
        (canCast && (steps === 1 || (steps + index) % 39 === 0) ? 'SKILL_2' :
          gap <= desired + 42 && (steps + index) % 8 === 0 ? 'ATTACK' : undefined) : undefined;
      client.input(move, { x: target.x / 2400, y: target.y / 2400 }, action);
    }
    const view = clients[0].snapshot;
    skillShots += view?.classCombat?.bolts.length ?? 0;
    shieldSamples += view?.classCombat?.fields.length ?? 0;
    const state = server.readResources();
    peaks.players = Math.max(peaks.players, state.players);
    peaks.projectiles = Math.max(peaks.projectiles, state.projectiles);
    peaks.fields = Math.max(peaks.fields, state.formations);
    peaks.queuedActions = Math.max(peaks.queuedActions, state.pendingActions);
    peaks.rewards = Math.max(peaks.rewards, state.pendingRewards);
  }, 1000 / 30);
  await delay(duration * 1000);
  clearInterval(pulse);
  assert.equal(active.size, count);
  assert.equal(stats.failures, 0);
  assert.equal(stats.unexpectedCloses, 0);
  assert(clients.every(client => client.snapshot.players.length === count && client.snapshot.players.every(player => admissionIds.has(player.id))));
  assert(stats.snapshotCount >= count * duration * 15);
  if (swordOnly) assert.equal(skillShots + shieldSamples, 0);
  else if (count > 3) assert(skillShots > 0 && shieldSamples > 0);
  const { rows: [credit] } = await db.query(`SELECT count(*)::int AS count, count(DISTINCT event_id)::int AS distinct_count
    FROM character_experience_rewards`);
  assert(credit.count > 0 && credit.count === credit.distinct_count);
  const measured = metrics.report();
  report.observations = {
    seconds: (performance.now() - stats.started) / 1000, measured, transport: stats.report(), peaks, skillShots, shieldSamples, credit,
  };
  report.assertions.push('All controllers processed input; negotiated compact frames, unique durable kill rewards, bounded effects');
} catch (error) {
  report.failure = error.message;
  if (invalidSnapshots.length) report.invalidSnapshots = invalidSnapshots;
  report.observations ??= { transport: stats.report(), measured: metrics.report(), resources: server?.readResources() };
  process.exitCode = 1;
} finally {
  clearInterval(pulse);
  metrics.stop();
  await Promise.allSettled(clients.map(client => client.close()));
  await server?.close();
  await db.close();
  if (created) await admin.query('DROP SCHEMA ' + schemaIdentifier(schema) + ' CASCADE');
  await admin.close();
  const output = join(destination, (swordOnly ? 'sword-' : 'mixed-') + count + '-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json');
  await writeFile(output, JSON.stringify(report, null, 2));
  console.log(output);
  if (report.failure) console.error(report.failure);
}
