import assert from 'node:assert/strict';
import { execFile, fork, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtempDisposable, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { createInterface } from 'node:readline';
import pg from 'pg';
import { createDatabase } from '../../src/server/db/database.ts';
import { readDatabaseConfig } from '../../src/server/db/config.ts';
import { requireRestrictedRuntime } from '../../src/server/db/runtimePrivileges.ts';
import { createCharacterRepository } from '../../src/server/db/repositories.ts';
import { createMeasurements, LoadClient } from './LoadClient.mjs';

const run = promisify(execFile);
const result = { verified: [] };
const evidence = resolve(process.argv[2] ?? 'benchmarks/results/phase37b/restricted-runtime');
const phase = process.argv[3];
assert([undefined, 'smoke', 'matrix', 'soak', 'browser', 'fault'].includes(phase));
const selectedCase = process.argv[4];
if (selectedCase) assert(
  (phase === 'browser' && /^(chrome|edge)-(auth|world|full|pending)$/.test(selectedCase)) ||
  (phase === 'fault' && ['saturation', 'hash-staggered'].includes(selectedCase)));
if (phase) await mkdir(dirname(evidence), { recursive: true });
await mkdir(evidence, { recursive: !phase });
const temp = await mkdtempDisposable(join(tmpdir(), 'ggd-restricted-'));
const pgBin = process.env.GGD_POSTGRES_BIN ?? (process.platform === 'win32' ? 'C:/Program Files/PostgreSQL/18/bin' : '');
const secret = () => randomBytes(32).toString('base64url');
const bootstrap = secret();
const owner = secret();
const restricted = secret();
const password = secret();
const dbName = 'ggd_restricted_test';
let started = false;
let admin;
let database;
let client;
let backend;
let proxy;
let step = 'cluster startup';

async function port() {
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const chosen = socket.address().port;
  await new Promise((done, fail) => socket.close(error => error ? fail(error) : done()));
  return chosen;
}

async function postgres(program, args, env = process.env, timeout = 30_000) {
  try {
    return await run(join(pgBin, program), args, { cwd: temp.path, windowsHide: true, timeout, env });
  } catch (error) {
    const stderr = String(error.stderr ?? '').replaceAll(bootstrap, '[redacted]')
      .replaceAll(owner, '[redacted]').replaceAll(restricted, '[redacted]');
    throw Error(program + ' failed (' + (error.code ?? 'unknown') + ') ' + stderr.slice(-600));
  }
}

async function stopBackend() {
  if (!backend || backend.exitCode !== null || backend.signalCode !== null) return;
  const exited = once(backend, 'exit');
  backend.disconnect();
  const timeout = setTimeout(() => backend.kill(), 12_000);
  try { assert.equal((await exited)[0], 0); }
  finally { clearTimeout(timeout); }
}

async function runChild(args, env) {
  const child = spawn(process.execPath, args, { windowsHide: true, stdio: 'inherit', env });
  const [code] = await once(child, 'exit');
  if (code !== 0) process.exitCode = 1;
  return code;
}

try {
  const dbPort = await port();
  await writeFile(join(temp.path, 'password'), bootstrap);
  await postgres('initdb', ['-D', 'data', '-U', 'fixture_admin', '--pwfile=password',
    '--auth=scram-sha-256', '--encoding=UTF8', '--locale=C', '--no-instructions']);
  const cert = join(temp.path, 'data', 'server.crt');
  const key = join(temp.path, 'data', 'server.key');
  if (phase) {
    await run(process.env.GGD_OPENSSL ?? 'openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes',
      '-days', '1', '-subj', '/CN=ggd-fixture', '-addext', 'subjectAltName=IP:127.0.0.1',
      '-keyout', key, '-out', cert], { windowsHide: true, timeout: 15_000 });
    await writeFile(join(temp.path, 'data', 'pg_hba.conf'), 'hostssl all all 127.0.0.1/32 scram-sha-256\n');
  }
  await postgres('pg_ctl', ['-D', 'data', '-l', 'postgres.log', '-o', `-h 127.0.0.1 -p ${dbPort}${phase ? ' -c ssl=on' : ''}`, '-w', 'start']);
  started = true;
  const url = (username, credential, databaseName = dbName) =>
    `postgresql://${username}:${credential}@127.0.0.1:${dbPort}/${databaseName}`;
  const tlsEnv = phase ? { DB_TLS: 'verify-full', DB_TLS_CA_FILE: cert } : { DB_TLS: 'disable', DB_TLS_CA_FILE: '' };
  admin = new pg.Client(readDatabaseConfig({ ...tlsEnv, DATABASE_URL: url('fixture_admin', bootstrap, 'postgres') }));
  await admin.connect();
  await admin.query(`CREATE ROLE fixture_owner LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '${owner}'`);
  await admin.query(`CREATE ROLE fixture_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT PASSWORD '${restricted}'`);
  await admin.query('CREATE DATABASE ggd_restricted_test OWNER fixture_owner');
  await admin.end();
  admin = undefined;

  const env = { ...process.env, DATABASE_URL: url('fixture_runtime', restricted),
    MIGRATION_DATABASE_URL: url('fixture_owner', owner), ...tlsEnv,
    DB_REQUIRE_RESTRICTED_RUNTIME: 'true', AUTH_ENABLED: 'true', AUTH_COOKIE_SECURE: String(!!phase),
    AUTH_TRUSTED_PROXY_IP: phase ? '127.0.0.1' : undefined, AUTH_TRUSTED_PROXY_KEY: phase ? secret() : undefined,
    JWT_SECRET: secret(), JWT_ISSUER: 'restricted', JWT_AUDIENCE: 'restricted', CHARACTER_PROFILE: 'development',
    WQL_SERVER_HOST: '127.0.0.1', WQL_SERVER_PORT: String(await port()) };
  const origin = phase ? 'https://127.0.0.1:' + await port() : 'http://127.0.0.1:' + env.WQL_SERVER_PORT;
  env.AUTH_ALLOWED_ORIGIN = origin;
  const cli = async (action, overrides = {}) => run(process.execPath, ['src/server/db/cli.ts', action],
    { env: { ...env, ...overrides }, timeout: 8000, windowsHide: true });
  assert.match((await cli('migrate')).stdout, /006_reference_catalogs/);
  await postgres('psql', ['-X', '-h', '127.0.0.1', '-p', String(dbPort), '-U', 'fixture_owner',
    '-d', dbName, '-v', 'expected_db=' + dbName, '-v', 'runtime=fixture_runtime', '-v', 'schema_name=public',
    '-f', resolve('scripts/db/grant-runtime.sql')], { ...process.env, PGPASSWORD: owner,
      ...(phase && { PGSSLMODE: 'verify-full', PGSSLROOTCERT: cert }) });
  assert.match((await cli('status')).stdout, /pending: \[\]/);
  await assert.rejects(cli('migrate', { DATABASE_URL: env.MIGRATION_DATABASE_URL, MIGRATION_DATABASE_URL: env.DATABASE_URL }),
    error => /MIGRATOR_PRIVILEGES/.test(error.stderr));
  result.verified.push('Separated CLI identities, applied six migrations and read ledger as runtime');

  database = createDatabase(readDatabaseConfig(env));
  await requireRestrictedRuntime(database);
  const { rows: [permissions] } = await database.query(`
    SELECT has_schema_privilege('public','CREATE') AS create_schema_object,
      has_database_privilege(current_database(),'CREATE') AS create_schema,
      has_table_privilege('characters','DELETE,TRUNCATE') AS delete_or_truncate,
      has_any_column_privilege('accounts','UPDATE') AS row_lock_column,
      has_column_privilege('accounts','status','UPDATE') AS update_status,
      has_column_privilege('characters','account_id','UPDATE') AS update_owner,
      pg_has_role('fixture_owner','MEMBER') AS owner_member,
      EXISTS (SELECT 1 FROM pg_class WHERE relname='characters' AND relowner=(SELECT oid FROM pg_roles WHERE rolname=current_user)) AS owns_character
  `);
  assert.deepEqual(permissions, { create_schema_object: false, create_schema: false, delete_or_truncate: false,
    row_lock_column: true, update_status: false, update_owner: false, owner_member: false, owns_character: false });
  for (const sql of [
    'CREATE TABLE public.denied_fixture (id integer)', 'ALTER TABLE public.characters ADD COLUMN denied integer',
    'DROP TABLE public.character_stats', 'TRUNCATE public.characters',
    'UPDATE public.schema_migrations SET checksum = checksum',
    'CREATE ROLE denied_fixture', 'GRANT fixture_owner TO fixture_runtime', 'SET ROLE fixture_owner',
  ]) await assert.rejects(database.query(sql), error => error.code === '42501');
  result.permissions = permissions;
  result.verified.push('Restricted role passes runtime guard and is denied object/role DDL, TRUNCATE, ledger writes and owner rights');

  if (phase) {
    step = 'TLS verification';
    const { rows: [connection] } = await database.query('SELECT ssl, version, cipher FROM pg_stat_ssl WHERE pid = pg_backend_pid()');
    assert.equal(connection.ssl, true);
    async function rejectsCertificate(overrides, expected) {
      const probe = new pg.Client(readDatabaseConfig({ ...env, ...overrides }));
      try { await assert.rejects(probe.connect(), error => expected.includes(error.code)); }
      finally { await probe.end(); }
    }
    await rejectsCertificate({ DB_TLS_CA_FILE: '' }, ['DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN']);
    await rejectsCertificate({ DATABASE_URL: env.DATABASE_URL.replace('@127.0.0.1:', '@localhost:') },
      ['ERR_TLS_CERT_ALTNAME_INVALID']);
    result.tls = { ...connection, trustRejected: true, hostnameRejected: true, placement: 'loopback' };
    delete env.MIGRATION_DATABASE_URL;
    delete env.TEST_DATABASE_URL;
    env.GGD_FIXTURE_TLS_CERT = cert;
    env.GGD_FIXTURE_TLS_KEY = key;
    env.NODE_EXTRA_CA_CERTS = cert;
    if (phase === 'matrix' || phase === 'soak') {
      step = phase;
      for (const topology of phase === 'soak' ? ['proxy'] : ['proxy', 'direct']) {
        (result.benchmarks ??= {})[topology] = await runChild(['scripts/benchmark/authenticated-websocket.mjs', join(evidence, topology),
          phase === 'soak' ? 'finalization-extended' : 'finalization-ordinary'], {
          ...env, GGD_RESTRICTED_BENCHMARK: '1',
          GGD_FIXTURE_PROXY_ORIGIN: topology === 'proxy' ? origin : undefined,
          GGD_FIXTURE_PROXY_PROOF: env.AUTH_TRUSTED_PROXY_KEY,
        });
      }
    }
    if (phase === 'fault') {
      step = phase;
      result.benchmarks = {};
      const cases = selectedCase ? [
        ['characters', 'saturation', '8', selectedCase === 'hash-staggered'],
      ] : [
        ['characters', 'saturation', '8'],
        ['finalization', 'finalization-churn', '8,64'],
        ['finalization-outage', 'finalization-outage', '64'],
        ['finalization-matrix', 'resume-slow', '64'],
      ];
      for (const [suite, scenario, counts, staggerLogin] of cases) {
        result.benchmarks[scenario] = await runChild(
          ['scripts/benchmark/authenticated-websocket.mjs', join(evidence, scenario), suite],
          { ...env, GGD_RESTRICTED_BENCHMARK: '1', GGD_FIXTURE_PROXY_ORIGIN: origin,
            GGD_FIXTURE_PROXY_PROOF: env.AUTH_TRUSTED_PROXY_KEY, GGD_BENCH_REPETITIONS: '1',
            GGD_BENCH_SCENARIOS: scenario, GGD_BENCH_COUNTS: counts,
            GGD_FIXTURE_STAGGER_LOGIN: String(staggerLogin ? 1 : 0) });
      }
    }
    if (phase === 'browser') {
      step = phase;
      result.browsers = {};
      for (const [browser, exe] of [
        ['chrome', process.env.GGD_CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe'],
        ['edge', process.env.GGD_EDGE ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'],
      ]) {
        for (const [label, flow, ...flags] of [
          ['auth', 'auth-ui'], ['world', 'world-ui'], ['full', 'admission-error'], ['pending', 'admission-error', '--pending'],
        ]) {
          if (selectedCase && browser + '-' + label !== selectedCase) continue;
          result.browsers[browser + '-' + label] = await runChild(
            [`scripts/benchmark/${flow}-browser.mjs`, join(evidence, browser, label), '--https', '--acceptance', ...flags],
            { ...env, GGD_RESTRICTED_BROWSER: '1', GGD_UI_BROWSER: exe,
              GGD_BROWSER_FIXTURE_SQL_URL: url('fixture_owner', owner) });
        }
      }
    }
  }

  if (!phase || phase === 'smoke') await runSmoke(env, origin, cert);
} catch (error) {
  result.failedStep = step;
  const location = error?.stack?.match(/\b(restricted-runtime|security-proxy)\.mjs:(\d+):\d+/);
  if (location) result.location = location[1] + '.mjs:' + location[2];
  result.failure = error instanceof assert.AssertionError ? error.message :
    (typeof error?.message === 'string' && /^(initdb|pg_ctl|psql) failed|^Fixture deadline$|^Timed out waiting for welcome|^Requested benchmark capability|^Server rejected/.test(error.message)
      ? error.message : error.code ?? error.name ?? 'fixture failed');
  process.exitCode = 1;
} finally {
  await client?.close().catch(() => {});
  await proxy?.close().catch(() => { result.cleanupFailed = true; });
  await stopBackend().catch(() => { result.cleanupFailed = true; });
  await database?.close();
  await admin?.end();
  if (started) await postgres('pg_ctl', ['-D', 'data', '-m', 'fast', '-w', 'stop']).catch(() => { result.cleanupFailed = true; });
  if (!result.cleanupFailed) {
    await temp.remove();
    result.clusterRemoved = true;
  }
  await writeFile(join(evidence, 'results.json'), JSON.stringify(result, null, 2));
  if (result.cleanupFailed) process.exitCode = 1;
  console.log(JSON.stringify(result));
}

async function runSmoke(env, origin, cert) {
  async function mark(value) {
    step = value;
    if (phase) await writeFile(join(evidence, 'stage.txt'), value);
  }
  async function bounded(operation, ms = 5500) {
    const timer = new AbortController();
    try {
      return await Promise.race([operation, delay(ms, undefined, { signal: timer.signal }).then(() => {
        throw new Error('Fixture deadline');
      })]);
    } finally {
      timer.abort();
    }
  }
  if (phase) {
    step = 'invalid proxy configuration';
    const invalid = fork('src/server/index.ts', [], { execArgv: [], windowsHide: true, silent: true,
      env: { ...env, AUTH_TRUSTED_PROXY_KEY: undefined } });
    let rejectedConfig = false;
    createInterface({ input: invalid.stderr }).on('line', line => {
      rejectedConfig ||= line.includes('Trusted proxy requires an exact loopback IP');
    });
    invalid.stdout.resume();
    const timeout = setTimeout(() => invalid.kill(), 5000);
    try { assert.equal((await once(invalid, 'close'))[0], 1); }
    finally { clearTimeout(timeout); }
    assert(rejectedConfig);
    result.verified.push('Backend stops with an invalid trusted proxy configuration');
  }
  await mark('backend startup');
  backend = fork('src/server/index.ts', [], { env, execArgv: [], silent: true, windowsHide: true });
  let ready = false;
  const { promise: shutdownObserved, resolve: recordShutdown } = Promise.withResolvers();
  const security = { bytes: 0, events: [], omitted: 0, secretFound: false };
  const secrets = [password, restricted, owner, bootstrap, env.JWT_SECRET, env.AUTH_TRUSTED_PROXY_KEY].filter(Boolean);
  createInterface({ input: backend.stdout }).on('line', line => {
    if (line.startsWith('Game server listening')) ready = true;
    if (line.startsWith('{"event":"game_server_shutdown"')) recordShutdown(JSON.parse(line));
  });
  createInterface({ input: backend.stderr }).on('line', line => {
    security.secretFound ||= secrets.some(secret => line.includes(secret)) || /Bearer |ggd_refresh=|postgres(?:ql)?:\/\//i.test(line);
    security.bytes += Buffer.byteLength(line) + 1;
    if (line.startsWith('{"event":"security_event"')) {
      if (security.events.length < 512) security.events.push(JSON.parse(line));
    } else if (line.startsWith('{"event":"security_events_omitted"')) security.omitted += JSON.parse(line).count;
  });
  const deadline = performance.now() + 9000;
  while (!ready && backend.exitCode === null && performance.now() < deadline) await delay(30);
  assert(ready, 'Restricted server starts and verifies the migration ledger');
  const { request } = await import('node:https');
  const { readFile } = await import('node:fs/promises');
  const ca = phase ? await readFile(cert) : undefined;
  const refreshSources = { primary: 0, secondary: 0, other: 0 };
  async function startProxy(onRequest) {
    const { startSecurityProxy } = await import('./security-proxy.mjs');
    proxy = await startSecurityProxy(origin, Number(env.WQL_SERVER_PORT), env.AUTH_TRUSTED_PROXY_KEY,
      { onRequest, tlsKey: env.GGD_FIXTURE_TLS_KEY, tlsCert: cert });
  }
  const observeRefresh = incoming => {
    if (incoming.url !== '/api/auth/refresh') return;
    const peer = incoming.socket.remoteAddress;
    refreshSources[peer === '127.0.0.1' ? 'primary' : peer === '127.0.0.2' ? 'secondary' : 'other']++;
  };
  if (phase) await startProxy(observeRefresh);
  function web(path, method, body, token, cookie, localAddress) {
    const endpoint = origin + path;
    const data = body && JSON.stringify(body);
    const headers = { Origin: origin, ...(body && { 'Content-Type': 'application/json' }),
      ...(token && { Authorization: 'Bearer ' + token }), ...(cookie && { Cookie: cookie }) };
    const signal = AbortSignal.timeout(5000);
    if (!phase) return fetch(endpoint, { method, body: data, headers, signal });
    return new Promise((resolve, reject) => {
      const outgoing = request(endpoint, { ca, method, headers, signal, localAddress }, async incoming => {
        try {
          const chunks = [];
          for await (const chunk of incoming) chunks.push(chunk);
          const receivedHeaders = new Headers();
          for (const [name, values] of Object.entries(incoming.headersDistinct)) {
            for (const value of values) receivedHeaders.append(name, value);
          }
          resolve(new Response(incoming.statusCode === 204 ? null : Buffer.concat(chunks),
            { status: incoming.statusCode, headers: receivedHeaders }));
        } catch (error) { reject(error); }
      });
      outgoing.on('error', reject);
      outgoing.end(data);
    });
  }
  const api = (path, ...params) => web('/api/' + path, ...params);
  if (phase) {
    await mark('HTTPS static frontend');
    const root = await web('/', 'GET');
    assert.equal(root.status, 200);
    assert.match(root.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
    assert.equal(root.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(root.headers.get('x-frame-options'), 'DENY');
    assert.equal(root.headers.get('referrer-policy'), 'no-referrer');
    const direct = await fetch('http://127.0.0.1:' + env.WQL_SERVER_PORT + '/api/auth/session',
      { signal: AbortSignal.timeout(5000) });
    assert.equal(direct.status, 403);
    assert.equal((await direct.json()).error, 'INVALID_PROXY');
    result.verified.push('HTTPS build responses use the expected edge headers');
  }
  const username = 'restricted_player';
  await mark('account register');
  assert.equal((await api('auth/register', 'POST', { username, email: username + '@example.test',
    password, confirmPassword: password })).status, 201);
  await mark('account login');
  const signed = await api('auth/login', 'POST', { identifier: username, password });
  assert.equal(signed.status, 200);
  const cookie = signed.headers.get('set-cookie');
  if (phase) for (const flag of ['Secure', 'HttpOnly', 'SameSite=Strict']) assert(cookie.split('; ').includes(flag));
  const rotated = await api('auth/refresh', 'POST', undefined, undefined, cookie.split(';')[0]);
  assert.equal(rotated.status, 200);
  const { accessToken } = await rotated.json();
  secrets.push(accessToken, cookie.split(';')[0], rotated.headers.get('set-cookie').split(';')[0]);
  await mark('character HTTP');
  assert.equal((await api('auth/session', 'GET', undefined, accessToken)).status, 200);
  const classes = await (await api('characters/classes', 'GET', undefined, accessToken)).json();
  const { id: classId } = classes.find(item => item.creationAvailable);
  const created = await api('characters', 'POST', { name: 'Kiếm Vân', classId }, accessToken);
  assert.equal(created.status, 201);
  const { id } = await created.json();
  assert.equal((await api('characters/' + id, 'GET', undefined, accessToken)).status, 200);
  assert.equal((await (await api('characters', 'GET', undefined, accessToken)).json()).length, 1);

  await mark('compact WebSocket');
  const connect = () => new LoadClient(Number(env.WQL_SERVER_PORT), 'PVE', createMeasurements(), {
    format: 'compact', auth: { origin, token: accessToken, characterId: id },
    ...(phase && { endpoint: origin.replace(/^https:/, 'wss:'), ca }),
  });
  client = connect();
  await client.joined;
  await mark('input and revocation');
  client.input({ x: 1, y: 0 }, { x: .5, y: .5 });
  await delay(250);
  client.input({ x: 0, y: 0 }, { x: .5, y: .5 });
  if (phase) {
    await mark('proxy interruption and resume');
    const initialId = client.id;
    const interruptedAt = performance.now();
    await bounded(proxy.interrupt());
    proxy = undefined;
    await bounded(client.closed);
    await startProxy(observeRefresh);
    for (const backoff of [0, 50, 100]) {
      await delay(backoff);
      client = connect();
      try {
        await client.joined;
        break;
      } catch (error) {
        if (error.code !== 'CONTROLLER_EXISTS' || backoff === 100) throw error;
        await client.close();
      }
    }
    assert.equal(client.admission, 'resumed');
    assert.equal(client.id, initialId);
    result.proxyResumeMs = performance.now() - interruptedAt;
    result.verified.push('Proxy interruption and restart resumed the same entity');
  }
  await mark('logout and controller close');
  assert.equal((await api('auth/logout', 'POST', undefined, accessToken)).status, 204);
  await bounded(client.closed);
  const revoked = await api('auth/session', 'GET', undefined, accessToken);
  assert.equal(revoked.status, 401);
  const rejectedId = revoked.headers.get('x-request-id');
  if (phase) {
    await mark('refresh quota fairness');
    result.fairness = await verifyRefreshFairness(api, username);
    assert.deepEqual(refreshSources, { primary: 121, secondary: 2, other: 0 });
    result.fairness.observedAtProxy = { ...refreshSources };
    await mark('lost refresh response');
    const before = await api('auth/login', 'POST', { identifier: username, password }, undefined, undefined, '127.0.0.2');
    assert.equal(before.status, 200);
    const previous = before.headers.get('set-cookie').split(';')[0];
    proxy.discardNextRefresh();
    await assert.rejects(api('auth/refresh', 'POST', undefined, undefined, previous, '127.0.0.2'),
      error => error.code === 'ECONNRESET');
    assert.equal((await api('auth/refresh', 'POST', undefined, undefined, previous, '127.0.0.2')).status, 401);
    assert.equal((await api('auth/login', 'POST', { identifier: username, password }, undefined, undefined, '127.0.0.2')).status, 200);
    result.verified.push('A dropped committed refresh response invalidates the old cookie; fresh login works');
  }
  await mark('backend shutdown');
  await stopBackend();
  const shutdown = await bounded(shutdownObserved);
  await mark('independent checkpoint and recovery');
  const { rows: [position] } = await database.query('SELECT saved_x, saved_y, version FROM characters WHERE id = $1', [id]);
  assert(position.version > 0);
  assert.equal(await createCharacterRepository(database).recoverPosition({
    ...position, id, accountId: (await database.query('SELECT account_id FROM characters WHERE id = $1', [id])).rows[0].account_id,
    mapId: (await database.query('SELECT map_id FROM characters WHERE id = $1', [id])).rows[0].map_id,
    expectedVersion: position.version, x: position.saved_x, y: position.saved_y,
  }), 'equivalent');
  result.checkpoint = position;
  result.finalSave = shutdown?.persistence;
  assert.equal(shutdown?.persistence?.unresolved, 0);
  assert(security.events.some(event => event.category === 'auth_rejected' && event.code === 'UNAUTHORIZED' &&
    event.correlationId === rejectedId));
  assert(security.events.some(event => event.category === 'session_revoked' && event.code === 'LOGOUT'));
  assert(security.events.some(event => event.category === 'controller_revoked' && event.code === 'AUTH_REVOKED'));
  assert.equal(security.secretFound, false);
  result.security = { ...security, events: security.events.map(({ category, code }) => ({ category, code })),
    httpCorrelationVerified: true };
  result.verified.push('Register, login, refresh, create/detail, WebSocket AUTH/JOIN/ACK, revoke, final CAS and recovery');
}

async function verifyRefreshFairness(api, username) {
  const secondaryUser = 'restricted_peer';
  const registered = await api('auth/register', 'POST', {
    username: secondaryUser, email: secondaryUser + '@example.test', password, confirmPassword: password,
  });
  assert.equal(registered.status, 201);
  const { Samples } = await import('../../src/server/metrics/ServerMetrics.ts');
  const loginMs = new Samples();
  const refreshMs = new Samples();
  async function signIn(identifier, source) {
    const started = performance.now();
    const response = await api('auth/login', 'POST', { identifier, password }, undefined, undefined, source);
    loginMs.add(performance.now() - started);
    assert.equal(response.status, 200);
    return response.headers.get('set-cookie').split(';')[0];
  }
  async function refresh(credential, source, expectedStatus) {
    const started = performance.now();
    const response = await api('auth/refresh', 'POST', undefined, undefined, credential, source);
    refreshMs.add(performance.now() - started);
    assert.equal(response.status, expectedStatus);
    if (expectedStatus === 429) assert(Number(response.headers.get('retry-after')) > 0);
    return response;
  }
  const primary = '127.0.0.1';
  const secondary = '127.0.0.2';
  let limited = await signIn(username, primary);
  const shared = await signIn(secondaryUser, primary);
  const isolated = await signIn(secondaryUser, secondary);
  for (let index = 0; index < 30; index++) {
    const response = await refresh(limited, primary, 200);
    limited = response.headers.get('set-cookie').split(';')[0];
  }
  const sessionLimit = await refresh(limited, primary, 429);
  assert.equal((await sessionLimit.json()).error, 'RATE_LIMITED');
  await refresh(shared, primary, 200);
  const isolatedRefresh = await refresh(isolated, secondary, 200);
  // Together with the initial fixture rotation, 33 primary requests have used
  // the same peer window. Credential-free checks use no DB or hash work.
  for (let index = 33; index < 120; index++) await refresh(undefined, primary, 401);
  const peerLimit = await refresh(undefined, primary, 429);
  assert.equal((await peerLimit.json()).error, 'RATE_LIMITED');
  await refresh(isolatedRefresh.headers.get('set-cookie').split(';')[0], secondary, 200);
  return {
    primary: { accepted: 32, missingCredential: 87, sessionLimited: 1, peerLimited: 1 },
    secondary: { accepted: 2 }, authenticationMs: loginMs.summary(), refreshMs: refreshMs.summary(),
    retryAfterSeconds: { session: Number(sessionLimit.headers.get('retry-after')), peer: Number(peerLimit.headers.get('retry-after')) },
  };
}
