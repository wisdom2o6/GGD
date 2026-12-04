export interface DatabaseConfig {
  connectionString: string;
  max: number;
  queueMax: number;
  connectionTimeoutMillis: number;
  idleTimeoutMillis: number;
  statementTimeoutMillis: number;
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
  if (test) {
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
        !/^\/ggd_[a-z0-9_]*test$/.test(url.pathname)) {
      throw Error('TEST_DATABASE_URL must target a local ggd_…test database');
    }
    if (env.DATABASE_URL && parseUrl(env.DATABASE_URL, 'DATABASE_URL').pathname === url.pathname) {
      throw Error('Test and development databases must have distinct names');
    }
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
  };
}
