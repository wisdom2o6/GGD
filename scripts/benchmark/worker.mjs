import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { getHeapSpaceStatistics } from 'node:v8';
import { LatencyTrace } from '../../src/server/metrics/LatencyTrace.ts';
import { Samples, ServerMetrics } from '../../src/server/metrics/ServerMetrics.ts';

const [mode, instrumentation, compression, serverRoot, traceOption] = process.argv.slice(2);
const { startGameServer } = await import(serverRoot
  ? pathToFileURL(resolve(serverRoot, 'src/server/GameServer.ts')).href
  : new URL('../../src/server/GameServer.ts', import.meta.url).href);
const metrics = new ServerMetrics();
const trace = traceOption === 'on' ? new LatencyTrace(65_536) : undefined;
const server = await startGameServer({
  port: 0, combatMode: mode, compression: compression === 'on', metrics: instrumentation === 'on' ? metrics : undefined, log: () => {},
  trace,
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
  shutdown ??= server.close();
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
