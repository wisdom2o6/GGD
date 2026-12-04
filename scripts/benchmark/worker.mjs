import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { getHeapSpaceStatistics } from 'node:v8';
import { randomBytes } from 'node:crypto';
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
if (authOption) {
  const { schema, scenario, origin } = JSON.parse(authOption);
  const { readDatabaseConfig } = await import('../../src/server/db/config.ts');
  const { createDatabase } = await import('../../src/server/db/database.ts');
  const { createAuthHttp } = await import('../../src/server/auth/http.ts');
  const { readAuthConfig } = await import('../../src/server/auth/config.ts');
  const dbConfig = readDatabaseConfig(process.env, true);
  if (scenario === 'outage') {
    const unavailable = new URL(dbConfig.connectionString);
    unavailable.port = '1';
    dbConfig.connectionString = unavailable.href;
  }
  database = createDatabase(dbConfig, schema);
  auth = await createAuthHttp(database, readAuthConfig({
    AUTH_ENABLED: 'true', JWT_SECRET: randomBytes(32).toString('base64url'),
    JWT_ISSUER: 'bench', JWT_AUDIENCE: 'bench-api', AUTH_ALLOWED_ORIGIN: origin, AUTH_COOKIE_SECURE: 'false',
  }, '127.0.0.1'), {
    measurements: {
      hash: ms => authSamples?.hash.add(ms),
      database: ms => authSamples?.database.add(ms),
      response(route, status, ms, code) {
        if (!authSamples) return;
        const key = `${route.split('/').at(-1)} ${status}`;
        authSamples.routes[key] ??= new Samples();
        authSamples.routes[key].add(ms);
        if (code) authSamples.errors[code] = (authSamples.errors[code] ?? 0) + 1;
      },
    },
  });
}
const server = await startGameServer({
  port: 0, combatMode: mode, compression: compression === 'on', metrics: instrumentation === 'on' ? metrics : undefined, log: () => {},
  trace, httpListener: auth?.listener,
});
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
  metrics.stop();
  shutdown ??= server.close().finally(() => database?.close());
  return shutdown;
}

process.once('disconnect', () => {
  stop().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
});

process.on('message', async ({ id, request, sampleIntervalMs }) => {
  try {
    let value;
    if (request === 'start') {
      clearInterval(timer);
      timeline = [];
      const heap = heapCheckpoint();
      start = { time: performance.now(), tick: server.readResources().tick, heap };
      metrics.reset();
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
      };
    } else if (request === 'resources') value = server.readResources();
    else if (request === 'close') {
      await stop();
      value = {
        ...server.readResources(),
        activeTimers: process.getActiveResourcesInfo().filter(type => type === 'Timeout').length,
      };
    }
    if (process.connected) process.send({ id, value });
  } catch (error) {
    if (process.connected) process.send({ id, error: error.message });
  }
});

process.send({ ready: server.port });
