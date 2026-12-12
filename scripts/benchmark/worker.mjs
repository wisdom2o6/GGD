import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { getHeapSpaceStatistics } from 'node:v8';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer, connect as connectTcp } from 'node:net';
import { Session as InspectorSession } from 'node:inspector/promises';
import { PerformanceObserver } from 'node:perf_hooks';
import { LatencyTrace } from '../../src/server/metrics/LatencyTrace.ts';
import { Samples, ServerMetrics } from '../../src/server/metrics/ServerMetrics.ts';

const [mode, instrumentation, compression, serverRoot, traceOption, authOption] = process.argv.slice(2);
const { startGameServer } = await import(serverRoot
  ? pathToFileURL(resolve(serverRoot, 'src/server/GameServer.ts')).href
  : new URL('../../src/server/GameServer.ts', import.meta.url).href);
const metrics = new ServerMetrics();
const trace = traceOption === 'on' ? new LatencyTrace(65_536) : undefined;
let auth;
let database;
let authSamples;
let authenticated;
let makeFixtures;
let makeTokens;
let cutDatabaseLink;
let revoke;
let persistence;
let saveFaultUntil = 0;
let collectFinalization = false;
let persistenceTrace;
let checkpoints;
let cpuProfile;
let gc;
let gcObserver;
let proxy;
let security;
const securityStats = { bytes: 0, events: 0, omitted: 0 };
let traceCount = 0;
function recordPersistence(generation, event, value) {
  if (!persistenceTrace) return;
  persistenceTrace[traceCount++ % 16_384] = { at: performance.now(), generation, event, value };
}
function traceReport() {
  if (!persistenceTrace) return undefined;
  const offset = traceCount > persistenceTrace.length ? traceCount % persistenceTrace.length : 0;
  return { count: traceCount, dropped: Math.max(0, traceCount - persistenceTrace.length),
    events: persistenceTrace.slice(offset).concat(persistenceTrace.slice(0, offset)) };
}
if (authOption) {
  const options = JSON.parse(authOption);
  const { schema, scenario, origin, gameplay, autosave, retention } = options;
  collectFinalization = Boolean(options.collectFinalization);
  if (options.persistenceTrace) persistenceTrace = [];
  if (options.verifyCheckpoints) checkpoints = new Map();
  if (options.cpuProfile) {
    cpuProfile = new InspectorSession();
    cpuProfile.connect();
    await cpuProfile.post('Profiler.enable');
    await cpuProfile.post('Profiler.setSamplingInterval', { interval: 5000 });
  }
  if (options.collectGc) {
    gcObserver = new PerformanceObserver(entries => {
      for (const item of entries.getEntries()) gc?.add(item.duration);
    });
    gcObserver.observe({ entryTypes: ['gc'] });
  }
  const { readDatabaseConfig } = await import('../../src/server/db/config.ts');
  const { createDatabase, DatabaseError } = await import('../../src/server/db/database.ts');
  const { createAuthHttp } = await import('../../src/server/auth/http.ts');
  const { readAuthConfig } = await import('../../src/server/auth/config.ts');
  const dbConfig = readDatabaseConfig(process.env, !options.restrictedFixture);
  if (scenario === 'outage') {
    const unavailable = new URL(dbConfig.connectionString);
    unavailable.port = '1';
    dbConfig.connectionString = unavailable.href;
  }
  if (scenario === 'ws-outage' || scenario === 'finalization-outage') {
    // Isolate the fault to this benchmark's connections, leaving PostgreSQL and other clients running.
    const target = new URL(dbConfig.connectionString);
    const sockets = new Set();
    let cut = false;
    const link = createServer(client => {
      const upstream = connectTcp(Number(target.port || 5432), target.hostname.replace(/^\[|\]$/g, ''));
      for (const socket of [client, upstream]) {
        sockets.add(socket);
        socket.on('error', () => socket.destroy());
        socket.once('close', () => {
          sockets.delete(socket);
          (socket === client ? upstream : client).destroy();
        });
      }
      client.pipe(upstream).pipe(client);
    });
    link.listen(0, '127.0.0.1');
    await once(link, 'listening');
    cutDatabaseLink = () => {
      if (cut) return;
      cut = true;
      link.close();
      for (const socket of sockets) socket.destroy();
    };
    const endpoint = new URL(target);
    endpoint.hostname = '127.0.0.1';
    endpoint.port = String(link.address().port);
    dbConfig.connectionString = endpoint.href;
  }
  database = createDatabase(dbConfig, schema);
  if (options.restrictedFixture) {
    const { requireRestrictedRuntime } = await import('../../src/server/db/runtimePrivileges.ts');
    const { migrate } = await import('../../src/server/db/migrations.ts');
    const { createSecurityEvents, createSecurityStderr } = await import('../../src/server/securityEvents.ts');
    const { Writable } = await import('node:stream');
    await requireRestrictedRuntime(database);
    if ((await migrate(database, { statusOnly: true })).pending.length) throw Error('Fixture migrations pending');
    const output = createSecurityStderr();
    output.on('error', () => {});
    security = createSecurityEvents(new Writable({
      write(chunk, _encoding, done) {
        securityStats.bytes += chunk.length;
        for (const line of chunk.toString().trimEnd().split('\n')) {
          const event = JSON.parse(line);
          if (event.event === 'security_event') securityStats.events++;
          else securityStats.omitted += event.count;
        }
        output.write(chunk, done);
      },
    }));
  }
  const authConfig = readAuthConfig({
    AUTH_ENABLED: 'true', JWT_SECRET: randomBytes(32).toString('base64url'),
    JWT_ISSUER: 'bench', JWT_AUDIENCE: 'bench-api', AUTH_ALLOWED_ORIGIN: origin, AUTH_COOKIE_SECURE: String(!!options.proxy),
    ...(options.proxy && { AUTH_TRUSTED_PROXY_IP: '127.0.0.1', AUTH_TRUSTED_PROXY_KEY: process.env.GGD_FIXTURE_PROXY_PROOF }),
  }, '127.0.0.1');
  auth = await createAuthHttp(database, authConfig, {
    securityEvent: security?.report,
    characterProfile: true,
    onLogout: id => revoke?.(id),
    measurements: {
      hash: ms => authSamples?.hash.add(ms),
      database: ms => authSamples?.database.add(ms),
      response(route, status, ms, code) {
        if (!authSamples) return;
        const key = `${route.startsWith('/api/characters') ? route : route.split('/').at(-1)} ${status}`;
        authSamples.routes[key] ??= new Samples();
        authSamples.routes[key].add(ms);
        if (code) authSamples.errors[code] = (authSamples.errors[code] ?? 0) + 1;
      },
    },
  });
  if (gameplay) {
    authenticated = { origin, trustedProxy: authConfig.trustedProxy, service: auth.authorization, selectCharacter: auth.selectCharacter,
      verifyResume: auth.verifyResume, retention: retention ?? false };
    const { createAccountRepository, createAuthSessionRepository, createCatalogRepository, createCharacterRepository }
      = await import('../../src/server/db/repositories.ts');
    const characters = createCharacterRepository(database);
    if (autosave) {
      const observe = generation => persistenceTrace ? (stage, ms) => recordPersistence(generation, stage, ms) : undefined;
      persistence = {
        ...autosave, canWrite: database.canStartBackground,
        securityEvent: security?.report,
        trace: persistenceTrace && recordPersistence,
        recover: (input, signal) => characters.recoverPosition(input, signal, observe(input.generation)),
        async write(input, signal) {
          if (performance.now() < saveFaultUntil) throw new DatabaseError('57P03');
          const result = await characters.savePosition(input, signal, observe(input.generation));
          if (result.status === 'updated' && checkpoints) {
            checkpoints.set(input.id, { id: input.id, x: input.x, y: input.y, version: result.version });
          }
          return result;
        },
      };
    }
    const { createAccessTokens, createRefreshSecret } = await import('../../src/server/auth/tokens.ts');
    const { PasswordService } = await import('../../src/server/auth/password.ts');
    const signer = createAccessTokens(authConfig);
    const fixtures = [];
    const initialTtlMs = options.initialTtlMs ?? (
      ['simultaneous', 'soak', 'stagger', 'saturation', 'persist-soak', 'persist-stress',
        'resume-mixed', 'resume-soak', 'resume-extended', 'finalization-churn'].includes(scenario) ? 60_000 : 180_000);
    makeFixtures = async count => {
      if (fixtures.length || !Number.isInteger(count) || count < 1 || count > 64) throw Error('Invalid fixture count');
      const fixturePassword = options.restrictedFixture ? randomBytes(24).toString('base64url') : ' phase33 isolated benchmark ';
      const passwordHash = await new PasswordService(authConfig).hash(fixturePassword);
      const catalogs = createCatalogRepository(database);
      const sword = await catalogs.findClassByCode('SWORD_CULTIVATOR');
      const realm = await catalogs.findRealmByCode('QI_REFINING');
      const arena = await catalogs.findMapByCode('COMBAT_ARENA');
      await database.transaction(async client => {
        const accounts = createAccountRepository(client);
        const sessions = createAuthSessionRepository(client);
        for (let index = 0; index < count; index++) {
          const username = `ws_${randomUUID().replaceAll('-', '').slice(0, 22)}`;
          const account = await accounts.create({ username, email: `${username}@example.test`, passwordHash });
          const secret = createRefreshSecret();
          const expiresAt = new Date(Date.now() + 3_600_000);
          const session = await sessions.create({ accountId: account.id, refreshTokenHash: secret.digest, expiresAt });
          const position = scenario === 'persist-idle' ? { x: 320, y: 252 } :
            /^(persist|resume|finalization)-/.test(scenario) ? { x: 320 + (index % 8) * 640 / 7,
              y: 252 + Math.floor(index / 8) * 28.8 } : { x: 0, y: 0 };
          const { character } = await characters.create({
            accountId: account.id, classId: sword.id, realmId: realm.id, mapId: arena.id, name: username.replace('_', '-'),
            ...position, stats: { base_hp: 100, base_mp: 100, base_attack: 10, base_defense: 5, move_speed: 350 },
          }, client);
          checkpoints?.set(character.id, { id: character.id, x: position.x, y: position.y, version: character.version });
          fixtures.push({ accountId: account.id, sessionId: session.id, username, characterId: character.id,
            cookie: `ggd_refresh=${session.id}.${secret.secret}` });
        }
      });
      return Promise.all(fixtures.map(async (item, index) => ({
        index, username: item.username, accountId: item.accountId, sessionId: item.sessionId, cookie: item.cookie,
        fixturePassword: scenario === 'saturation' && options.restrictedFixture ? fixturePassword : undefined,
        characterId: serverRoot ? undefined : item.characterId,
        token: (await signer.issue(item.accountId, item.sessionId, new Date(Date.now() + initialTtlMs))).accessToken,
      })));
    };
    makeTokens = async indices => Promise.all(indices.map(async index => {
      const item = fixtures[index];
      return (await signer.issue(item.accountId, item.sessionId, new Date(Date.now() + 90_000))).accessToken;
    }));
  }
}
const server = await startGameServer({
  port: 0, combatMode: mode, compression: compression === 'on', metrics: instrumentation === 'on' ? metrics : undefined, log: () => {},
  trace, httpListener: auth?.listener, authenticated, persistence, securityEvent: security?.report,
});
if (authenticated?.trustedProxy) {
  const { startSecurityProxy } = await import('./security-proxy.mjs');
  proxy = await startSecurityProxy(authenticated.origin, server.port, process.env.GGD_FIXTURE_PROXY_PROOF);
}
revoke = server.revokeAuthSession;
let timer;
let timeline = [];
let start;
let shutdown;

function readSample() {
  const { rss, heapUsed, heapTotal } = process.memoryUsage();
  if (timeline.length === 901) timeline.splice(1, 1);
  timeline.push({
    elapsedMs: performance.now() - start.time, rssBytes: rss, heapUsedBytes: heapUsed, heapTotalBytes: heapTotal,
    ...server.readResources(),
    database: database?.resources(),
  });
}

function reportTrace(startedAt) {
  if (!trace) return;
  const entries = trace.read().filter(entry => entry.at >= startedAt);
  const byStage = {};
  const origins = new Map();
  const timings = new Samples(65_536);
  const lastMatches = [];
  for (const entry of entries) {
    byStage[entry.stage] = (byStage[entry.stage] ?? 0) + 1;
    if (!entry.origin || !entry.playerId) continue;
    const key = `${entry.playerId}/${entry.origin.id}/${entry.origin.seq}`;
    if (entry.stage === 'received') origins.set(key, entry.at);
    if (entry.stage !== 'executed' || !origins.has(key)) continue;
    const delayMs = entry.at - origins.get(key);
    timings.add(delayMs);
    lastMatches.push({ tick: entry.tick, kind: entry.origin.type, delayMs });
    if (lastMatches.length > 256) lastMatches.shift();
  }
  return { retained: entries.length, byStage, receiveToExecuteMs: timings.summary(), lastMatches };
}

function heapCheckpoint() {
  if (typeof globalThis.gc !== 'function') return;
  const sample = () => ({ memory: process.memoryUsage(), spaces: getHeapSpaceStatistics() });
  const beforeGc = sample();
  globalThis.gc();
  return { beforeGc, afterGc: sample() };
}

function stop() {
  clearInterval(timer);
  gcObserver?.disconnect();
  shutdown ??= server.close().finally(async () => {
    cutDatabaseLink?.();
    await database?.close();
    await proxy?.close();
    await security?.drain(performance.now() + 100);
  });
  return shutdown;
}

process.once('disconnect', () => {
  stop().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
});

process.on('message', async ({ id, request, sampleIntervalMs, count, indices }) => {
  try {
    let value;
    if (request === 'fixture' && makeFixtures) value = await makeFixtures(count);
    else if (request === 'tokens' && makeTokens) value = await makeTokens(indices);
    else if (request === 'cut-db' && cutDatabaseLink) {
      recordPersistence(0, 'relay-cut');
      cutDatabaseLink();
    } else if (request === 'save-fault' && persistence) {
      saveFaultUntil = performance.now() + 3500;
      recordPersistence(0, 'fault-until', saveFaultUntil);
    }
    else if (request === 'hold-db' && authenticated && database) {
      recordPersistence(0, 'pool-hold-start');
      const held = Array.from({ length: 12 }, () => database.query('SELECT pg_sleep(1.2)'));
      const peak = database.resources();
      const outcomes = await Promise.allSettled(held);
      recordPersistence(0, 'pool-hold-end');
      value = { peak, rejected: outcomes.filter(item => item.status === 'rejected').length };
    } else if (request === 'start') {
      clearInterval(timer);
      timeline = [];
      const heap = heapCheckpoint();
      start = { time: performance.now(), tick: server.readResources().tick, heap };
      metrics.reset();
      if (persistenceTrace) {
        persistenceTrace = [];
        traceCount = 0;
        recordPersistence(0, 'measurement-start');
      }
      if (gcObserver) gc = new Samples();
      if (cpuProfile) await cpuProfile.post('Profiler.start');
      if (auth) authSamples = { hash: new Samples(), database: new Samples(), routes: {}, errors: {} };
      readSample();
      timer = setInterval(readSample, sampleIntervalMs);
    } else if (request === 'finish') {
      clearInterval(timer);
      readSample();
      const report = metrics.report();
      const ticks = server.readResources().tick - start.tick;
      metrics.stop();
      value = {
        ...report, actualTicks: ticks, actualTickHz: ticks / report.elapsedSeconds, timeline,
        actionTrace: reportTrace(start.time),
        authentication: authSamples && {
          hash: authSamples.hash.summary(), database: authSamples.database.summary(),
          routes: Object.fromEntries(Object.entries(authSamples.routes).map(([key, sample]) => [key, sample.summary()])),
          errors: authSamples.errors, hashUsage: auth.hashUsage(),
        },
        heapDiagnostics: start.heap && { start: start.heap, end: heapCheckpoint() },
        persistenceTrace: traceReport(),
        gcPauseMs: gc?.summary(), securityEvents: security && { ...securityStats },
      };
      if (cpuProfile) {
        value.cpuProfile = (await cpuProfile.post('Profiler.stop')).profile;
        cpuProfile.disconnect();
        cpuProfile = undefined;
      }
      if (persistenceTrace) {
        persistenceTrace = [];
        traceCount = 0;
      }
      if (collectFinalization) metrics.reset();
    } else if (request === 'resources') value = server.readResources();
    else if (request === 'close') {
      const started = performance.now();
      await stop();
      const finalization = collectFinalization ? metrics.report() : undefined;
      metrics.stop();
      value = {
        ...server.readResources(),
        database: database?.resources(),
        activeTimers: process.getActiveResourcesInfo().filter(type => type === 'Timeout').length,
        shutdownMs: performance.now() - started,
        shutdownPersistence: server.readShutdownPersistence?.(),
        finalization, securityEvents: security && { ...securityStats },
        persistenceTrace: traceReport(),
        checkpoints: checkpoints && [...checkpoints.values()],
      };
    }
    if (process.connected) process.send({ id, value });
  } catch (error) {
    if (process.connected) process.send({ id, error: error.message });
  }
});

process.send({ ready: server.port });
