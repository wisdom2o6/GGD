import { readFileSync } from 'node:fs';

export interface DatabaseConfig {
  connectionString: string;
  max: number;
  queueMax: number;
  connectionTimeoutMillis: number;
  idleTimeoutMillis: number;
  statementTimeoutMillis: number;
  ssl?: { rejectUnauthorized: true; ca?: string };
}

function parseUrl(value: string | undefined, key: string): URL {
  try {
    const url = new URL(value ?? '');
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname ||
        !url.username || !/^\/[a-zA-Z0-9_]+$/.test(url.pathname) || url.search || url.hash ||
        (url.port !== '' && (+url.port < 1 || +url.port > 65535))) throw Error();
    decodeURIComponent(url.username);
    decodeURIComponent(url.password);
    return url;
  } catch {
    throw Error(`${key} must be an explicit PostgreSQL URL with a user, host and database, without URL options`);
  }
}

export function readDatabaseConfig(env: NodeJS.ProcessEnv, test = false): DatabaseConfig {
  const key = test ? 'TEST_DATABASE_URL' : 'DATABASE_URL';
  const url = parseUrl(env[key], key);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (test) {
    if (!loopback ||
        !/^\/ggd_[a-z0-9_]*test$/.test(url.pathname)) {
      throw Error('TEST_DATABASE_URL must target a local ggd_…test database');
    }
    if (env.DATABASE_URL && parseUrl(env.DATABASE_URL, 'DATABASE_URL').pathname === url.pathname) {
      throw Error('Test and development databases must have distinct names');
    }
  }
  const tls = env.DB_TLS ?? 'disable';
  if (tls !== 'disable' && tls !== 'verify-full') throw Error('DB_TLS must be disable or verify-full');
  if (tls === 'disable' && !loopback) throw Error('DB_TLS=verify-full is required for non-loopback PostgreSQL');
  if (env.DB_TLS_CA_FILE && tls !== 'verify-full') throw Error('DB_TLS_CA_FILE requires DB_TLS=verify-full');
  let ca: string | undefined;
  if (env.DB_TLS_CA_FILE) {
    try { ca = readFileSync(env.DB_TLS_CA_FILE, 'utf8'); }
    catch { throw Error('DB_TLS_CA_FILE could not be read'); }
  }

  function number(key: string, fallback: number, min: number, max: number): number {
    const value = env[key];
    if (value === undefined) return fallback;
    const number = Number(value);
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(number) || number < min || number > max) {
      throw Error(`${key} must be an integer between ${min} and ${max}`);
    }
    return number;
  }

  return {
    connectionString: url.href,
    max: number('DB_POOL_MAX', 4, 1, 32),
    queueMax: number('DB_QUEUE_MAX', 8, 0, 64),
    connectionTimeoutMillis: number('DB_CONNECTION_TIMEOUT_MS', 2000, 100, 30_000),
    idleTimeoutMillis: number('DB_IDLE_TIMEOUT_MS', 10_000, 100, 300_000),
    statementTimeoutMillis: number('DB_STATEMENT_TIMEOUT_MS', 5000, 100, 60_000),
    ...(tls === 'verify-full' && { ssl: { rejectUnauthorized: true, ...(ca && { ca }) } }),
  };
}

export function readMigrationDatabaseConfig(env: NodeJS.ProcessEnv) {
  const runtime = parseUrl(env.DATABASE_URL, 'DATABASE_URL');
  const migration = parseUrl(env.MIGRATION_DATABASE_URL, 'MIGRATION_DATABASE_URL');
  if (migration.hostname !== runtime.hostname || (migration.port || '5432') !== (runtime.port || '5432') ||
      migration.pathname !== runtime.pathname) {
    throw Error('MIGRATION_DATABASE_URL must target the same database as DATABASE_URL');
  }
  if (decodeURIComponent(migration.username) === decodeURIComponent(runtime.username)) {
    throw Error('MIGRATION_DATABASE_URL must use a different role from DATABASE_URL');
  }
  return readDatabaseConfig({ ...env, DATABASE_URL: migration.href });
}
