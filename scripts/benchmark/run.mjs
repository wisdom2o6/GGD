import { execFileSync, fork } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { availableParallelism, cpus, platform, release, totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createMeasurements, LoadClient } from './LoadClient.mjs';
import { parseOptions } from './options.mjs';
import { makeDriver, seededRandom } from './scenarios.mjs';
import { reportResults } from './report.mjs';
import {
  INPUT_HZ, MAX_ACTIVE_PROJECTILES, MAX_PLAYERS, SIMULATION_HZ, SNAPSHOT_HZ,
} from '../../src/shared/config.ts';
import { MAX_COMBAT_EVENTS } from '../../src/shared/protocol.ts';

async function startWorker(mode, instrumentation) {
  const child = fork(new URL('./worker.mjs', import.meta.url), [mode, instrumentation], {
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'], execArgv: [],
  });
  const pending = new Map();
  let sequence = 0;
  let resolveReady;
  let rejectReady;
  const ready = new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
  const startupTimeout = setTimeout(() => rejectReady(new Error('Server startup timed out')), 8000);
  const exited = new Promise((resolve) => child.once('exit', resolve));
  function fail(error) {
    rejectReady(error);
    for (const request of pending.values()) request.done(error);
  }
  child.on('error', fail);
  child.on('exit', (code) => fail(new Error(`Benchmark server exited (${code})`)));
  child.on('message', (message) => {
    if (message.ready) resolveReady(message.ready);
    else pending.get(message.id)?.done(message.error ? new Error(message.error) : undefined, message.value);
  });
  async function disconnect() {
    if (child.connected) child.disconnect();
    if (child.pid) {
      const deadline = setTimeout(() => child.kill(), 3500);
      try {
        await exited;
      } finally {
        clearTimeout(deadline);
      }
    }
  }

  try {
    const port = await ready;
    return {
      port, disconnect,
      request(request, options) {
        return new Promise((resolve, reject) => {
          const id = sequence++;
          const timeout = setTimeout(() => pending.get(id)?.done(new Error(`Server operation timed out: ${request}`)), 6000);
          function done(error, value) {
            if (!pending.delete(id)) return;
            clearTimeout(timeout);
            if (error) reject(error);
            else resolve(value);
          }
          pending.set(id, { done });
          child.send({ id, request, ...options }, (error) => { if (error) done(error); });
        });
      },
    };
  } catch (error) {
    await disconnect();
    throw error;
  } finally {
    clearTimeout(startupTimeout);
  }
}

function git(args) {
  try {
    return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

export function environment() {
  const status = git(['status', '--porcelain']);
  return {
    gitCommit: git(['rev-parse', 'HEAD']), dirty: status === null ? null : status.length > 0,
    node: process.version, os: `${platform()} ${release()}`, cpu: cpus()[0]?.model ?? null,
    logicalCpuCount: cpus().length, availableParallelism: availableParallelism(), memoryBytes: totalmem(),
    placement: 'Server and generator are separate Node processes on the same host, connected over loopback',
  };
}

export async function runBenchmark(config, signal) {
  const worker = await startWorker(config.mode, config.instrumentation);
  const stats = createMeasurements();
  const clients = new Set();
  const slots = [];
  let churn;
  let workload;
  let pings;
  let churnTimer;
  let running = false;
  const begin = performance.now();
  const timestamp = new Date().toISOString();
  const elapsed = () => performance.now() - begin;

  async function connect(slot) {
    const client = new LoadClient(worker.port, config.mode, stats, {
      latency: config.latency, jitter: config.jitter, random: slot.networkRandom,
    });
    clients.add(client);
    client.closed.then(() => clients.delete(client));
    await client.joined;
    slot.client = client;
  }

  async function reconnect(slot) {
    // A client can observe close before the server releases its session slot.
    for (const backoffMs of [25, 50, 100, null]) {
      if (!running) return;
      try {
        await connect(slot);
        return;
      } catch (error) {
        if (error.code !== 'SERVER_FULL' || backoffMs === null) throw error;
        if (stats.active) stats.capacityRetries++;
        await delay(backoffMs);
      }
    }
  }

  async function closeClients() {
    running = false;
    clearInterval(workload);
    clearInterval(pings);
    clearInterval(churnTimer);
    await Promise.allSettled([...clients].map((client) => client.close()));
    await churn;
    await Promise.allSettled([...clients].map((client) => client.close()));
  }

  try {
    signal?.throwIfAborted();
    for (let index = 0; index < config.clientCount; index++) {
      const seed = (config.seed + Math.imul(index + 1, 2654435761)) >>> 0;
      slots.push({
        drive: makeDriver(config.scenario, seededRandom(seed)),
        networkRandom: seededRandom(seed ^ 0x95a45c15), client: undefined,
      });
    }
    await Promise.all(slots.map(connect));
    const initialResources = await worker.request('resources');
    if (initialResources.players !== config.clientCount) throw new Error('Server roster differs from configured count');
    const slowCount = config.scenario === 'slow' ? Math.min(config.slowClients, slots.length) : 0;
    const churnCount = config.scenario === 'churn' ? Math.min(config.churnClients, slots.length) : 0;
    running = true;
    workload = setInterval(() => {
      const now = elapsed();
      for (const slot of slots) {
        if (slot.client && !slot.client.slowReceiver) slot.drive(slot.client, now);
      }
    }, Math.ceil(1000 / INPUT_HZ));
    // Spread ping sends across the roster to avoid an artificial synchronized burst.
    let pingIndex = 0;
    const pingBatch = Math.ceil(slots.length / 10);
    pings = setInterval(() => {
      for (let i = 0; i < Math.min(pingBatch, slots.length); i++) {
        const client = slots[pingIndex++ % slots.length].client;
        if (client && !client.slowReceiver) client.ping();
      }
    }, 100);
    let churnIndex = 0;
    if (churnCount) {
      churnTimer = setInterval(() => {
        if (churn || !running) return;
        const selected = Array.from({ length: churnCount }, () => slots[churnIndex++ % slots.length]);
        churn = Promise.allSettled(selected.map(async (slot) => {
          const previous = slot.client;
          slot.client = undefined;
          await previous?.close();
          if (running) await reconnect(slot);
        })).then((results) => {
          for (const result of results) {
            if (running && result.status === 'rejected') stats.error(result.reason.message);
          }
          churn = undefined;
        });
      }, config.churnInterval * 1000);
    }

    await delay(config.warmup * 1000, undefined, { signal });
    for (const { client } of slots) client?.measureFromNow();
    const generatorCpu = process.cpuUsage();
    const generatorStart = performance.now();
    stats.started = generatorStart;
    stats.active = true;
    await worker.request('start', { sampleIntervalMs: Math.max(1000, Math.ceil(config.duration * 1000 / 899)) });
    for (const slot of slots.slice(0, slowCount)) slot.client.pauseReception();
    await delay(config.duration * 1000, undefined, { signal });
    const server = await worker.request('finish');
    const generatorElapsed = (performance.now() - generatorStart) / 1000;
    const generatorUsage = process.cpuUsage(generatorCpu);
    stats.active = false;
    const client = stats.report();
    running = false;
    clearInterval(workload);
    clearInterval(pings);
    clearInterval(churnTimer);
    await delay(config.cooldown * 1000, undefined, { signal });
    const beforeDisconnect = await worker.request('resources');
    await closeClients();
    let afterDisconnect;
    const deadline = performance.now() + 2500;
    do {
      afterDisconnect = await worker.request('resources');
      if (afterDisconnect.activeConnections === 0 && afterDisconnect.queuedEvents === 0) break;
      await delay(20, undefined, { signal });
    } while (performance.now() < deadline);
    const afterShutdown = await worker.request('close');
    const cleanupOk = ['activeConnections', 'sessionCount', 'players', 'projectiles', 'pendingActions', 'bufferedActions', 'queuedEvents']
      .every((key) => afterDisconnect[key] === 0 && afterShutdown[key] === 0);
    return {
      timestamp, config: { ...config, slowCount, churnCount }, environment: config.environment ?? environment(),
      serverConfig: { tickHz: SIMULATION_HZ, snapshotHz: SNAPSHOT_HZ, maxPlayers: MAX_PLAYERS,
        maxProjectiles: MAX_ACTIVE_PROJECTILES, maxEvents: MAX_COMBAT_EVENTS },
      units: {
        time: 'milliseconds unless named Seconds', bytes: 'UTF-8 application payload bytes except memory and send queue',
        cpu: 'percent of one logical core', rate: 'per second', jitter: 'absolute difference of consecutive snapshot intervals per connection',
      },
      server, client,
      loadGenerator: {
        elapsedSeconds: generatorElapsed,
        cpuOneCorePercent: (generatorUsage.user + generatorUsage.system) / (generatorElapsed * 10000),
        rssBytes: process.memoryUsage.rss(),
      },
      derived: {
        snapshotHz: config.instrumentation === 'on' ? server.counters.snapshots / server.elapsedSeconds : null,
        serverOutboundBytesPerSecond: config.instrumentation === 'on' ? server.counters.outboundBytes / server.elapsedSeconds : null,
        serverInboundBytesPerSecond: config.instrumentation === 'on' ? server.counters.inboundBytes / server.elapsedSeconds : null,
        clientInboundBytesPerSecond: client.inboundBytes / generatorElapsed,
        clientOutboundBytesPerSecond: client.outboundBytes / generatorElapsed,
      },
      cleanup: { ok: cleanupOk, initialResources, beforeDisconnect, afterDisconnect, afterShutdown },
      limitations: [
        'Loopback with server and generator sharing host resources. Clients parse snapshots without rendering.',
        'Payload bytes exclude WebSocket framing, TCP/IP headers and retransmission. Outbound server counts represent accepted sends.',
        'Scenario inputs are seeded; actual timing, connection order, UUIDs and combat outcomes may vary.',
        'Action sequence IDs are not echoed in combat events. Action-to-result latency is unavailable.',
        ...(slowCount ? ['ws.pause pauses socket reads. Kernel buffer size and the time needed to fill it are platform-dependent.'] : []),
        ...(config.latency || config.jitter ? ['Added delay is FIFO application-level message scheduling in both directions.'] : []),
      ],
    };
  } finally {
    stats.active = false;
    try {
      await closeClients();
    } finally {
      await worker.disconnect();
    }
  }
}

async function main() {
  const options = parseOptions(process.argv.slice(2));
  if (options.help) {
    console.log(`npm run benchmark -- [--clients 1,8,16,32,64] [--scenario idle,movement,pve,pvp,burst,churn,slow]
  [--preset smoke|full|soak] [--mode pve|pvp] [--warmup SECONDS] [--duration SECONDS] [--cooldown SECONDS]
  [--repetitions COUNT] [--seed INTEGER] [--output DIRECTORY] [--metrics on,off]
  [--latency MS] [--jitter MS] [--slow-clients COUNT] [--churn-clients COUNT] [--churn-interval SECONDS]`);
    return;
  }
  const controller = new AbortController();
  const interrupt = () => controller.abort();
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);
  const machine = environment();
  const output = resolve(options.output, new Date().toISOString().replace(/[:.]/g, '-'));
  await mkdir(output, { recursive: true });
  const results = [];
  try {
    for (const scenario of options.scenarios) {
      for (const clientCount of options.clients) {
        for (let repetition = 1; repetition <= options.repetitions; repetition++) {
          for (const instrumentation of options.instrumentation) {
            const mode = options.mode ?? (scenario === 'pvp' || scenario === 'burst' ? 'PVP' : 'PVE');
            const name = `${scenario}-${clientCount}-${mode.toLowerCase()}-${instrumentation}-${repetition}`;
            console.log(`Running ${name} (${options.warmup}s warm-up, ${options.duration}s measurement)`);
            const config = {
              scenario, clientCount, repetition, instrumentation, mode, seed: options.seed,
              warmup: options.warmup, duration: options.duration, cooldown: options.cooldown,
              latency: options.latency, jitter: options.jitter, slowClients: options.slowClients,
              churnClients: options.churnClients, churnInterval: options.churnInterval,
            };
            try {
              const result = await runBenchmark({ ...config, environment: machine }, controller.signal);
              await writeFile(join(output, `${name}.json`), JSON.stringify(result, null, 2) + '\n');
              results.push({ ...result, server: { ...result.server, timeline: undefined } });
              const ok = result.cleanup.ok && result.client.failures === 0 && result.client.unexpectedCloses === 0;
              if (!ok) process.exitCode = 1;
              console.log(`  ${result.server.actualTickHz.toFixed(2)} Hz; ${result.client.snapshotCount} snapshot receipts; cleanup ${result.cleanup.ok ? 'OK' : 'failed'}; ${result.client.failures} client errors`);
            } catch (error) {
              if (controller.signal.aborted) throw error;
              const failure = { timestamp: new Date().toISOString(), name, config, environment: machine, error: error.message };
              results.push(failure);
              await writeFile(join(output, `${name}.json`), JSON.stringify(failure, null, 2) + '\n');
              console.error(`  Failed: ${error.message}`);
              process.exitCode = 1;
            }
          }
        }
      }
    }
  } finally {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
    await reportResults(output, results);
    console.log(`Reports: ${output}`);
  }
}

if (import.meta.main) main().catch((error) => {
  console.error(error.message);
  process.exitCode = error.name === 'AbortError' ? 130 : 1;
});
