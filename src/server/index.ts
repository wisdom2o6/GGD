import { createCultivationRepository } from './db/cultivation.ts';
import { startGameServer } from './GameServer.ts';
import type { GameplayAuthOptions } from './auth/gameplay.ts';
import { readAuthConfig } from './auth/config.ts';
import { readDatabaseConfig } from './db/config.ts';
import { createDatabase, DatabaseError, type Database } from './db/database.ts';
import { createInventoryRepository } from './db/inventory.ts';
import { createQuestRepository } from './db/quests.ts';
import { migrate } from './db/migrations.ts';
import { requireRestrictedRuntime } from './db/runtimePrivileges.ts';
import { readCharacterProfile } from './characters/service.ts';
import { createCharacterRepository } from './db/repositories.ts';
import { SHUTDOWN_DRAIN_MS } from './characters/persistence.ts';
import { ServerMetrics } from './metrics/ServerMetrics.ts';
import { createSecurityEvents, createSecurityStderr } from './securityEvents.ts';

let database: Database | undefined;
let requestShutdown: (() => void) | undefined;
let shutdownRequested = false;
function onShutdown() {
  shutdownRequested = true;
  requestShutdown?.();
}
process.on('SIGINT', onShutdown);
process.on('SIGTERM', onShutdown);
process.on('disconnect', onShutdown);

try {
  const host = process.env.WQL_SERVER_HOST ?? '127.0.0.1';
  const port = process.env.WQL_SERVER_PORT === undefined ? undefined : Number(process.env.WQL_SERVER_PORT);
  if (port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65535)) {
    throw new Error('WQL_SERVER_PORT must be an integer from 1 to 65535');
  }
  const combatMode = (process.env.GAME_MODE ?? 'PVE').trim().toUpperCase();
  if (combatMode !== 'PVE' && combatMode !== 'PVP') {
    throw new Error('GAME_MODE must be pve or pvp');
  }
  const config = readAuthConfig(process.env, host);
  const security = config && createSecurityEvents(createSecurityStderr());
  let httpListener;
  let authenticated: GameplayAuthOptions | undefined;
  let revokeSession: ((sessionId: string) => void) | undefined;
  function retentionMs(key: string) {
    const value = process.env[key];
    if (value === undefined) return undefined;
    if (!/^\d+$/.test(value)) throw new Error(`${key} must be an integer in milliseconds`);
    return Number(value);
  }
  if (config) {
    const testSchema = process.argv.slice(2).find(value => value.startsWith('--test-schema='))?.slice('--test-schema='.length);
    if (testSchema !== undefined && !/^ggd_[a-z]+_[a-f0-9]{32}$/.test(testSchema)) {
      throw new Error('Expected a disposable test schema name');
    }
    database = createDatabase(readDatabaseConfig(process.env, testSchema !== undefined), testSchema);
    if ((await migrate(database, { statusOnly: true })).pending.length) throw new DatabaseError('MIGRATION_PENDING');
    const restricted = process.env.DB_REQUIRE_RESTRICTED_RUNTIME;
    if (restricted !== undefined && restricted !== 'true' && restricted !== 'false') {
      throw new Error('DB_REQUIRE_RESTRICTED_RUNTIME must be true or false');
    }
    if (restricted === 'true') await requireRestrictedRuntime(database);
    await database.query('SELECT id, password_hash, status FROM accounts LIMIT 0');
    await database.query('SELECT id, account_id, expires_at, revoked_at, refresh_token_hash FROM auth_sessions LIMIT 0');
    const { createAuthHttp } = await import('./auth/http.ts');
    const http = await createAuthHttp(database, config, {
      characterProfile: readCharacterProfile(process.env.CHARACTER_PROFILE),
      securityEvent: security?.report,
      onLogout: sessionId => revokeSession?.(sessionId),
    });
    httpListener = http.listener;
    authenticated = { origin: config.origin, trustedProxy: config.trustedProxy, service: http.authorization,
      selectCharacter: http.selectCharacter, verifyResume: http.verifyResume, retention: {
        graceMs: retentionMs('CHARACTER_GRACE_MS'),
        hardLimitMs: retentionMs('CHARACTER_COMBAT_LIMIT_MS'),
        quietMs: retentionMs('CHARACTER_COMBAT_QUIET_MS'),
      } };
  }
  const characters = database && createCharacterRepository(database);
  const persistence = characters && database && {
    write: characters.savePosition,
    recover: characters.recoverPosition,
    canWrite: database.canStartBackground,
    securityEvent: security?.report,
    onFinalFailure: (outcome: string) => security?.report('final_save_failed', outcome.toUpperCase()),
  };
  const persistenceMetrics = persistence ? new ServerMetrics() : undefined;
  persistenceMetrics?.reset();
  const server = await startGameServer({ host, port, combatMode, httpListener, authenticated, persistence, persistenceMetrics,
    grantExperience: characters?.grantExperience, questRepository: database ? createQuestRepository(database) : undefined,
    inventoryRepository: database ? createInventoryRepository(database) : undefined,
    cultivationRepository: database ? createCultivationRepository(database) : undefined, securityEvent: security?.report });
  revokeSession = server.revokeAuthSession;
  console.log(`Game server listening on ${host}:${server.port} (${combatMode})`);

  let stopping: Promise<void> | undefined;
  async function shutdown() {
    const started = performance.now();
    const deadline = started + SHUTDOWN_DRAIN_MS;
    try {
      try { await server.close(deadline); } finally {
        let timer: NodeJS.Timeout | undefined;
        try {
          await Promise.race([
            database?.close(),
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => reject(new Error('Database shutdown deadline')), Math.max(0, deadline - performance.now()));
            }),
          ]);
        } finally {
          clearTimeout(timer);
        }
      }
    } catch {
      security?.report('shutdown_incomplete', 'CLOSE_FAILED');
      process.exitCode = 1;
    } finally {
      const persistence = server.readShutdownPersistence();
      const db = database?.resources();
      if (persistence?.unresolved) {
        security?.report('shutdown_incomplete', 'UNRESOLVED_SAVES');
        process.exitCode = 1;
      }
      const metrics = persistenceMetrics?.report();
      persistenceMetrics?.stop();
      const counters = metrics && Object.fromEntries(Object.entries(metrics.counters).filter(([name]) => /^(save|finalSave)/.test(name)));
      const report = JSON.stringify({ event: 'game_server_shutdown', durationMs: performance.now() - started,
        persistence, counters, samples: metrics?.samples, database: db, resources: server.readResources(), economy: server.readEconomy() });
      if (db && (db.admitted || db.connections || db.waiting)) security?.report('shutdown_incomplete', 'DATABASE_STILL_ACTIVE');
      await security?.drain(deadline);
      if (process.connected) process.disconnect?.();
      // A foreground HTTP/DB operation can predate shutdown and still hold a
      // connection. The process must release it at the absolute deadline.
      if (db && (db.admitted || db.connections || db.waiting)) {
        setTimeout(() => process.exit(1), 100);
        process.stdout.write(report + '\n', () => process.exit(1));
      } else console.log(report);
    }
  }

  requestShutdown = () => { stopping ??= shutdown(); };
  if (shutdownRequested || process.connected === false) requestShutdown();
} catch (error) {
  await database?.close().catch(() => {});
  console.error('Unable to start game server:', error);
  process.exitCode = 1;
  if (process.connected) process.disconnect?.();
}
