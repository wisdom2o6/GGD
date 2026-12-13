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
import { ServerMetrics } from '../../src/server/metrics/ServerMetrics.ts';
import { JADE_FOREST } from '../../src/shared/worldMap.ts';
import { LoadClient, createMeasurements } from './LoadClient.mjs';

const count = Number(process.argv[2]);
assert([8, 64].includes(count));
const out = resolve(process.argv[3] ?? 'benchmarks/results/rpg-world/multiplayer');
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
const report = { clients: count, forest: count === 8 ? 5 : 64, durationSeconds: 15, assertions: [] };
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
    const { character } = await repo.create({ accountId: account.id, classId: 1, realmId: 1, name: 'Kiếm thử ' + index,
      mapId: native ? JADE_FOREST.id : arena.id, x: 355, y: 440,
      stats: { base_hp: 100, base_mp: 100, base_attack: index === 0 ? 38 : 10, base_defense: 5, move_speed: 350 } });
    const { accessToken: token } = await tokens.issue(account.id, session.id, expiresAt);
    entries.push({ origin, token, characterId: character.id, destination: forest ? JADE_FOREST.code : undefined,
      native, accountId: account.id });
  }
  server = await startGameServer({ port: 0, combatMode: 'PVP', authenticated: {
    origin, service: http.authorization, selectCharacter: http.selectCharacter, verifyResume: http.verifyResume,
    retention: { graceMs: 6500, hardLimitMs: 10000, quietMs: 1500 },
  }, metrics, grantExperience: repo.grantExperience, persistence: {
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
  stats.active = true;
  stats.started = performance.now();
  let step = 0;
  let snapshotsWithOwnInput = 0;
  const becameActive = new Set();
  const known = new Set(clients.filter(client => client.map).map(client => client.id));
  const arenaClients = new Set(clients.filter(client => !client.map).map(client => client.id));
  let crossMapFrames = 0;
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
      const enemy = client.snapshot.enemies?.[0];
      if (index === 0 && enemy?.hp && !client.rewardNotices) {
        const gap = Math.hypot(enemy.x - own.x, enemy.y - own.y);
        client.input(gap > 82 ? { x: 1, y: 0 } : { x: 0, y: 0 },
          { x: enemy.x / 2400, y: enemy.y / 2400 }, gap < 150 && step % 12 === 0 ? 'SKILL_2' :
            gap < 77 && step % 5 === 0 ? 'ATTACK' : undefined);
      } else {
        const sign = Math.floor(step / 15) % 2 ? -1 : 1;
        client.input({ x: 0, y: sign }, { x: .7, y: .4 }, step % 210 === 0 ? 'JUMP' : undefined);
      }
      if (step % 24 === 0) client.ping();
    }
  }, 1000 / 30);
  await delay(8000);
  assert.equal(clients[0].rewardNotices, 1);
  const firstId = clients[0].id;
  const beforeReconnect = await repo.findByOwner(entries[0].characterId, entries[0].accountId);
  await clients[0].close();
  clients[0] = connect(0);
  await clients[0].joined;
  assert.equal(clients[0].admission, 'resumed');
  assert.equal(clients[0].id, firstId);
  clients[0].rewardNotices = 1; // Keep the resumed client from initiating a second deliberate kill.
  await delay(7000);
  assert.equal(crossMapFrames, 0);
  assert.equal(becameActive.size, count);
  assert.equal(stats.failures, 0);
  assert.equal(stats.unexpectedCloses, 0);
  assert(stats.snapshotCount >= 200 * count);
  assert(clients.every(client => client.snapshot.players.length === (client.map ? report.forest : count - report.forest)));
  assert.deepEqual([beforeReconnect.level, beforeReconnect.experience, beforeReconnect.version], [2, '5', 0]);
  const ledger = await db.query('SELECT experience_awarded FROM character_experience_rewards');
  assert.deepEqual(ledger.rows, [{ experience_awarded: '45' }]);
  const checkpoints = await db.query('SELECT count(*)::int AS count FROM characters WHERE map_id = $1 AND version > 0', [JADE_FOREST.id]);
  assert.equal(checkpoints.rows[0].count, entries.filter(entry => entry.native).length);
  report.assertions.push('AUTH/JOIN/ACK, isolated map snapshots, normal input on every socket, one durable defeat reward, same-entity resume, native map autosaves');
  report.observations = { crossMapFrames, inputObservations: snapshotsWithOwnInput, checkpoints: checkpoints.rows[0].count,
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
