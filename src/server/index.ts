import { startGameServer } from './GameServer.ts';
import type { GameplayAuthOptions } from './auth/gameplay.ts';
import { readAuthConfig } from './auth/config.ts';
import { readDatabaseConfig } from './db/config.ts';
import { createDatabase, type Database } from './db/database.ts';

let database: Database | undefined;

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
  let httpListener;
  let authenticated: GameplayAuthOptions | undefined;
  let revokeSession: ((sessionId: string) => void) | undefined;
  if (config) {
    database = createDatabase(readDatabaseConfig(process.env));
    await database.query('SELECT id, password_hash, status FROM accounts LIMIT 0');
    await database.query('SELECT id, account_id, expires_at, revoked_at, refresh_token_hash FROM auth_sessions LIMIT 0');
    const { createAuthHttp } = await import('./auth/http.ts');
    const http = await createAuthHttp(database, config, {
      log: event => console.error(JSON.stringify({ event: 'auth_http_error', ...event })),
      onLogout: sessionId => revokeSession?.(sessionId),
    });
    httpListener = http.listener;
    authenticated = { origin: config.origin, service: http.authorization };
  }
  const server = await startGameServer({ host, port, combatMode, httpListener, authenticated });
  revokeSession = server.revokeAuthSession;
  console.log(`Game server listening on ${host}:${server.port} (${combatMode})`);

  async function shutdown() {
    try {
      try { await server.close(); } finally { await database?.close(); }
    } catch (error) {
      console.error('Unable to close game server:', error);
      process.exitCode = 1;
    } finally {
      if (process.connected) process.disconnect?.();
    }
  }

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  process.once('disconnect', shutdown);
  if (process.connected === false) await shutdown();
} catch (error) {
  await database?.close().catch(() => {});
  console.error('Unable to start game server:', error);
  process.exitCode = 1;
}
