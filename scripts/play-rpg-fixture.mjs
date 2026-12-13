import { fork } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer as createVite } from 'vite';
import { readDatabaseConfig } from '../src/server/db/config.ts';
import { createDatabase, schemaIdentifier } from '../src/server/db/database.ts';
import { migrate } from '../src/server/db/migrations.ts';

const browserPort = Number(process.argv[2] ?? 5174);
const backendPort = Number(process.argv[3] ?? 8081);
if (![browserPort, backendPort].every(port => Number.isInteger(port) && port >= 1024 && port <= 65535) ||
    browserPort === backendPort) throw Error('Provide two distinct local ports between 1024 and 65535');

const config = readDatabaseConfig(process.env, true);
const schema = 'ggd_rpgplay_' + randomUUID().replaceAll('-', '');
const admin = createDatabase(config);
const db = createDatabase(config, schema);
let created = false;
let backend;
let vite;
const stop = new AbortController();
const interrupt = () => stop.abort();
process.once('SIGINT', interrupt);
process.once('SIGTERM', interrupt);
if (process.connected) process.once('disconnect', interrupt);
try {
  await admin.query('CREATE SCHEMA ' + schemaIdentifier(schema));
  created = true;
  await migrate(db);
  await db.close();
  stop.signal.throwIfAborted();

  const origin = 'http://127.0.0.1:' + browserPort;
  Object.assign(process.env, { WQL_SERVER_HOST: '127.0.0.1', WQL_SERVER_PORT: String(backendPort),
    VITE_WS_AUTH: 'true', VITE_WS_URL: '' });
  backend = fork('src/server/index.ts', ['--test-schema=' + schema], {
    execArgv: [], windowsHide: true, stdio: ['ignore', 'pipe', 'inherit', 'ipc'],
    env: { ...process.env, AUTH_ENABLED: 'true', AUTH_COOKIE_SECURE: 'false', AUTH_ALLOWED_ORIGIN: origin,
      JWT_SECRET: randomBytes(32).toString('base64url'), JWT_ISSUER: 'wql-local-fixture',
      JWT_AUDIENCE: 'wql-local-play', CHARACTER_PROFILE: 'development', GAME_MODE: 'pve' },
  });
  const exited = once(backend, 'exit');
  const started = new Promise((resolve, reject) => {
    const deadline = setTimeout(() => reject(Error('Fixture backend startup timed out')), 8000);
    backend.stdout.on('data', chunk => {
      process.stdout.write(chunk);
      if (chunk.toString().includes('Game server listening')) {
        clearTimeout(deadline);
        resolve();
      }
    });
    void exited.then(() => { clearTimeout(deadline); reject(Error('Fixture backend exited during startup')); });
  });
  await started;
  stop.signal.throwIfAborted();
  vite = await createVite({ server: { host: '127.0.0.1', port: browserPort, strictPort: true } });
  await vite.listen();
  stop.signal.throwIfAborted();
  console.log(origin + ' · Schema chơi thử sẽ được xóa khi dừng bằng Ctrl+C.');
  await Promise.race([exited.then(([code]) => {
    if (!stop.signal.aborted) throw Error('Fixture backend exited (' + code + ')');
  }), once(stop.signal, 'abort')]);
} catch (error) {
  if (!stop.signal.aborted) {
    console.error(error.message);
    process.exitCode = 1;
  }
} finally {
  try {
    await vite?.close();
    if (backend?.connected) backend.disconnect();
    if (backend && backend.exitCode === null && backend.signalCode === null) {
      const kill = setTimeout(() => backend.kill(), 11_000);
      try { await once(backend, 'exit'); } finally { clearTimeout(kill); }
    }
  } finally {
    await db.close();
    if (created) await admin.query('DROP SCHEMA ' + schemaIdentifier(schema) + ' CASCADE');
    await admin.close();
    process.removeListener('SIGINT', interrupt);
    process.removeListener('SIGTERM', interrupt);
    process.removeListener('disconnect', interrupt);
  }
}
