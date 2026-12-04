import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ServerMetrics } from '../../src/server/metrics/ServerMetrics.ts';

const [mode, instrumentation, compression, serverRoot] = process.argv.slice(2);
const { startGameServer } = await import(serverRoot
  ? pathToFileURL(resolve(serverRoot, 'src/server/GameServer.ts')).href
  : new URL('../../src/server/GameServer.ts', import.meta.url).href);
const metrics = new ServerMetrics();
const server = await startGameServer({
  port: 0, combatMode: mode, compression: compression === 'on', metrics: instrumentation === 'on' ? metrics : undefined, log: () => {},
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
      start = { time: performance.now(), tick: server.readResources().tick };
      metrics.reset();
      readSample();
      timer = setInterval(readSample, sampleIntervalMs);
    } else if (request === 'finish') {
      clearInterval(timer);
      readSample();
      const report = metrics.report();
      const ticks = server.readResources().tick - start.tick;
      value = { ...report, actualTicks: ticks, actualTickHz: ticks / report.elapsedSeconds, timeline };
      metrics.stop();
    } else if (request === 'resources') value = server.readResources();
    else if (request === 'close') {
      await stop();
      value = server.readResources();
    }
    if (process.connected) process.send({ id, value });
  } catch (error) {
    if (process.connected) process.send({ id, error: error.message });
  }
});

process.send({ ready: server.port });
