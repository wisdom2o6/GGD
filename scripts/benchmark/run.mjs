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
import { Samples } from '../../src/server/metrics/ServerMetrics.ts';

async function startWorker({ mode, instrumentation, compression = 'off', serverRoot = '', serverTrace, heapDiagnostics, auth }) {
  const args = [mode, instrumentation, compression, serverRoot, serverTrace ? 'on' : 'off', auth ? JSON.stringify(auth) : ''];
  const child = fork(new URL('./worker.mjs', import.meta.url), args, {
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'], execArgv: heapDiagnostics ? ['--expose-gc'] : [],
  });
  const pending = new Map();
  let sequence = 0;
  let resolveReady;
  let rejectReady;
  const ready = new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
  const startupTimeout = setTimeout(() => rejectReady(new Error('Server startup timed out')), 8000);
  const exited = new Promise((resolve) => child.once('exit', (code, signal) => resolve({ code, signal })));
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
        return await exited;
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
          const timeout = setTimeout(() => pending.get(id)?.done(new Error(`Server operation timed out: ${request}`)),
            request === 'close' ? 11_000 : 6000);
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

export async function runBenchmark(config, signal, exercise) {
  const worker = await startWorker(config);
  const stats = createMeasurements();
  const trace = config.trace ? [] : undefined;
  const healthy = createMeasurements();
  const congested = createMeasurements();
  const reconnectMs = new Samples();
  const slowTransitions = { scheduled: 0, skipped: 0, paused: 0, short: 0, resumed: 0, disconnected: 0, rejoined: 0 };
  const slowTimers = new Set();
  const slowTasks = new Set();
  const clients = new Set();
  const slots = [];
  const traffic = config.traffic ?? config.scenario;
  const slowCount = Math.min(config.slowClients ?? (config.scenario === 'slow' ? 1 : 0), config.clientCount);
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
      latency: config.latency, uplink: config.uplink, downlink: config.downlink,
      jitter: config.jitter, spike: config.spike, random: slot.networkRandom, cohort: slot.cohort,
      format: config.format, compression: config.compression, trace: slot === slots.at(-1) ? trace : undefined,
      endpoint: config.auth?.proxy ? config.auth.origin.replace(/^https:/, 'wss:') : undefined,
      auth: slot.credential && { origin: config.auth.origin, token: slot.credential.token, characterId: slot.credential.characterId },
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
        if (!['SERVER_FULL', 'UPGRADE_BUSY', 'AUTH_BUSY', 'CONTROLLER_EXISTS', 'DB_BUSY', 'CHARACTER_SAVE_PENDING',
          'CHARACTER_RETENTION_EXPIRED'].includes(error.code) || backoffMs === null) throw error;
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
    for (const timer of slowTimers) clearTimeout(timer);
    slowTimers.clear();
    await Promise.allSettled([...clients].map((client) => client.close()));
    await churn;
    await Promise.allSettled(slowTasks);
    await Promise.allSettled([...clients].map((client) => client.close()));
  }

  try {
    signal?.throwIfAborted();
    for (let index = 0; index < config.clientCount; index++) {
      const seed = (config.seed + Math.imul(index + 1, 2654435761)) >>> 0;
      slots.push({
        drive: makeDriver(traffic, seededRandom(seed)),
        cohort: index < slowCount ? congested : healthy,
        networkRandom: seededRandom(seed ^ 0x95a45c15), client: undefined,
      });
    }
    if (config.auth?.gameplay) {
      const credentials = await worker.request('fixture', { count: slots.length });
      const batch = credentials[0]?.characterId ? 2 : 4;
      for (let offset = 0; offset < slots.length; offset += batch) {
        const group = slots.slice(offset, offset + batch);
        group.forEach((slot, index) => { slot.credential = credentials[offset + index]; });
        await Promise.all(group.map(connect));
      }
    } else await Promise.all(slots.map(connect));
    const initialResources = await worker.request('resources');
    if (initialResources.players !== config.clientCount) throw new Error('Server roster differs from configured count');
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
        const selected = Array.from({ length: churnCount }, () => slots[churnIndex++ % slots.length])
          .filter((slot) => !slot.managedSlow && (slot.cohort !== congested || !config.slowRepeat));
        const closing = selected.map((slot) => {
          const previous = slot.client;
          slot.client = undefined;
          return previous?.close();
        });
        const released = config.reconnectTiming === 'slot-release' ? Promise.all(closing).then(async () => {
          const deadline = performance.now() + 1500;
          while (running && (await worker.request('resources')).sessionCount > config.clientCount - selected.length) {
            if (performance.now() >= deadline) throw Error('Timed out waiting for released slots');
            await delay(10);
          }
        }) : undefined;
        churn = Promise.allSettled(selected.map(async (slot, index) => {
          const began = performance.now();
          if (config.reconnectTiming !== 'early') await (released ?? closing[index]);
          if (running) await reconnect(slot);
          if (stats.active && slot.client) reconnectMs.add(performance.now() - began);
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
    function scheduleSlow(callback, seconds) {
      const timer = setTimeout(() => {
        slowTimers.delete(timer);
        if (running) callback();
      }, seconds * 1000);
      slowTimers.add(timer);
    }
    function pauseSlot(slot, seconds) {
      slowTransitions.scheduled++;
      const paused = slot.client;
      if (slot.managedSlow || !paused || paused.socket.readyState !== paused.socket.OPEN) {
        slowTransitions.skipped++;
        return;
      }
      slot.managedSlow = true;
      paused.pauseReception();
      slowTransitions.paused++;
      if (seconds > 0) scheduleSlow(() => {
        if (slot.client !== paused || paused.socket.readyState !== paused.socket.OPEN) return;
        paused.resumeReception();
        slowTransitions.resumed++;
        slot.managedSlow = false;
      }, seconds);
    }
    for (const [index, slot] of slots.slice(0, slowCount).entries()) {
      const watch = (client) => {
        const task = client.closed.then(async () => {
          if (!running || slot.client !== client || !client.wasSlow) return;
          slowTransitions.disconnected++;
          if (config.slowReconnect) {
            const began = performance.now();
            await reconnect(slot);
            if (slot.client !== client) {
              if (config.auth?.retention && (slot.client.id !== client.id || slot.client.admission !== 'resumed')) {
                throw Error('Slow receiver did not resume its retained entity');
              }
              slowTransitions.rejoined++;
              if (stats.active) reconnectMs.add(performance.now() - began);
              watch(slot.client);
            }
          }
          slot.managedSlow = false;
        }).catch((error) => { if (running) stats.error(error.message); });
        slowTasks.add(task);
        void task.then(() => slowTasks.delete(task));
      };
      if (slot.client) watch(slot.client);
      const cycle = (round) => {
        const short = config.slowShortPause > 0 && round % 2 === 0;
        if (short) slowTransitions.short++;
        pauseSlot(slot, short ? config.slowShortPause : config.slowPause);
        if (config.slowRepeat > 0) scheduleSlow(() => cycle(round + 1), config.slowRepeat);
      };
      scheduleSlow(() => cycle(0), (config.slowStart ?? 0) + index * (config.slowStagger ?? 0));
    }
    const [, exerciseResult] = await Promise.all([
      delay(config.duration * 1000, undefined, { signal }), exercise?.(worker.port, { slots, worker, reconnect }),
    ]);
    const server = await worker.request('finish');
    const generatorElapsed = (performance.now() - generatorStart) / 1000;
    const generatorUsage = process.cpuUsage(generatorCpu);
    for (const loadClient of clients) loadClient.measureTransport();
    stats.active = false;
    const client = stats.report();
    function cohortReport(group, size) {
      return {
        size, snapshotCount: group.snapshotCount, snapshotBytes: group.snapshotBytes, unexpectedCloses: size ? group.unexpectedCloses : null,
        rttMs: group.rtt.summary(), snapshotIntervalMs: group.intervals.summary(), snapshotJitterMs: group.jitter.summary(),
        snapshotHzPerInitialClient: size ? group.snapshotCount / generatorElapsed / size : null,
        inboundBytesPerSecond: group.inboundBytes / generatorElapsed };
    }
    running = false;
    clearInterval(workload);
    clearInterval(pings);
    clearInterval(churnTimer);
    await delay(config.cooldown * 1000, undefined, { signal });
    const beforeDisconnect = await worker.request('resources');
    let afterShutdown;
    if (config.auth?.collectFinalization && !['resume-soak', 'resume-extended'].includes(config.auth?.scenario)) {
      for (const client of clients) client.intentionalClose = true;
      if (config.auth.scenario === 'finalization-outage') await worker.request('cut-db');
      afterShutdown = await worker.request('close');
    }
    await closeClients();
    let afterDisconnect;
    const deadline = performance.now() + 2500;
    do {
      afterDisconnect = await worker.request('resources');
      if (afterDisconnect.activeConnections === 0 && afterDisconnect.queuedEvents === 0) break;
      await delay(20, undefined, { signal });
    } while (performance.now() < deadline);
    afterShutdown ??= await worker.request('close');
    const workerExit = await worker.disconnect();
    const cleanupOk = workerExit?.code === 0 && afterShutdown.activeTimers === 0 &&
      ['activeConnections', 'sessionCount', 'players', 'projectiles', 'pendingActions', 'bufferedActions', 'queuedEvents',
      ...(!config.serverRoot ? ['pendingHandshakes', 'closingSockets'] : [])]
      .every((key) => afterShutdown[key] === 0 &&
        (config.auth?.retention && ['players', 'projectiles'].includes(key) ?
          afterDisconnect.players === afterDisconnect.retainedEntities : afterDisconnect[key] === 0)) &&
      (!config.auth?.gameplay || (['authConnections', 'authControllers', 'authJobs',
        ...(!config.serverRoot ? ['characterControllers', 'characterEntities', 'retainedEntities', 'rebindingEntities'] : [])]
        .every(key => afterShutdown[key] === 0) &&
        ['admitted', 'connections', 'waiting'].every(key => afterShutdown.database?.[key] === 0))) &&
      (!config.auth?.autosave || ['persistenceOwners', 'persistenceQueue', 'persistenceActive', 'persistenceFinalizing']
        .every(key => afterShutdown[key] === 0));
    return {
      timestamp, config: { ...config, slowCount, churnCount }, environment: config.environment ?? environment(),
      serverConfig: { tickHz: SIMULATION_HZ, snapshotHz: SNAPSHOT_HZ, maxPlayers: MAX_PLAYERS,
        maxProjectiles: MAX_ACTIVE_PROJECTILES, maxEvents: MAX_COMBAT_EVENTS },
      units: {
        time: 'milliseconds unless named Seconds', bytes: 'UTF-8 application payload bytes except memory and send queue',
        cpu: 'percent of one logical core', rate: 'per second', jitter: 'absolute difference of consecutive snapshot intervals per connection',
      },
      server, client, trace, exerciseResult, reconnectMs: reconnectMs.summary(),
      cohorts: { healthy: cohortReport(healthy, slots.length - slowCount), congested: cohortReport(congested, slowCount) },
      slowTransitions,
      loadGenerator: {
        elapsedSeconds: generatorElapsed,
        cpuOneCorePercent: (generatorUsage.user + generatorUsage.system) / (generatorElapsed * 10000),
        rssBytes: process.memoryUsage.rss(),
      },
      derived: {
        snapshotHz: config.instrumentation === 'on' ? server.counters.snapshots / server.elapsedSeconds : null,
        serverSnapshotBytesPerSecond: config.instrumentation === 'on' ? server.counters.snapshotBytes / server.elapsedSeconds : null,
        clientTcpInboundBytesPerSecond: client.tcpInboundBytes / generatorElapsed,
        serverOutboundBytesPerSecond: config.instrumentation === 'on' ? server.counters.outboundBytes / server.elapsedSeconds : null,
        serverInboundBytesPerSecond: config.instrumentation === 'on' ? server.counters.inboundBytes / server.elapsedSeconds : null,
        clientInboundBytesPerSecond: client.inboundBytes / generatorElapsed,
        clientOutboundBytesPerSecond: client.outboundBytes / generatorElapsed,
      },
      cleanup: { ok: cleanupOk, initialResources, beforeDisconnect, afterDisconnect, afterShutdown, workerExit },
      limitations: [
        'Loopback with server and generator sharing host resources. Clients parse snapshots without rendering.',
        'Payload bytes exclude WebSocket framing, TCP/IP headers and retransmission. Outbound server counts represent accepted sends.',
        'Client TCP received bytes use net.Socket.bytesRead after upgrade and include WebSocket frame headers and control frames, but not TCP/IP headers or retransmissions. Reconnect upgrade reads are excluded at the open callback.',
        'Scenario inputs are seeded; actual timing, connection order, UUIDs and combat outcomes may vary.',
        'Action sequence IDs are not echoed in combat events. Action-to-result latency is unavailable.',
        ...(slowCount ? ['ws.pause pauses socket reads. Kernel buffer size and the time needed to fill it are platform-dependent.'] : []),
        ...(config.latency || config.uplink || config.downlink || config.jitter || config.spike ?
          ['Added delay is FIFO application-level message scheduling. A spike delays every 29th message in each direction.'] : []),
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
  [--latency MS] [--uplink MS] [--downlink MS] [--jitter MS] [--spike MS]
  [--slow-clients COUNT] [--slow-start SECONDS] [--slow-stagger SECONDS]
  [--slow-pause SECONDS] [--slow-repeat SECONDS] [--slow-short-pause SECONDS] [--slow-reconnect]
  [--traffic movement|pve|pvp|burst] [--server-root DIR]
  [--format legacy|compact] [--compression off|on] [--trace] [--server-trace] [--heap-diagnostics]
  [--churn-clients COUNT] [--churn-interval SECONDS] [--reconnect-timing client-close|early|slot-release]`);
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
            const traffic = options.traffic ?? scenario;
            const mode = options.mode ?? (traffic === 'pvp' || traffic === 'burst' ? 'PVP' : 'PVE');
            const name = `${scenario}-${clientCount}-${mode.toLowerCase()}-${instrumentation}-${repetition}`;
            console.log(`Running ${name} (${options.warmup}s warm-up, ${options.duration}s measurement)`);
            const config = {
              scenario, clientCount, repetition, instrumentation, mode, seed: options.seed,
              warmup: options.warmup, duration: options.duration, cooldown: options.cooldown,
              latency: options.latency, uplink: options.uplink, downlink: options.downlink,
              jitter: options.jitter, spike: options.spike, slowClients: options.slowClients,
              churnClients: options.churnClients, churnInterval: options.churnInterval,
              format: options.format, compression: options.compression, trace: options.trace,
              serverTrace: options.serverTrace, heapDiagnostics: options.heapDiagnostics,
              traffic, slowStart: options.slowStart, slowStagger: options.slowStagger, slowPause: options.slowPause,
              slowReconnect: options.slowReconnect, slowRepeat: options.slowRepeat, slowShortPause: options.slowShortPause,
              reconnectTiming: options.reconnectTiming, serverRoot: options.serverRoot,
            };
            try {
              const { trace, ...result } = await runBenchmark({ ...config, environment: machine }, controller.signal);
              if (trace) await writeFile(join(output, `${name}.trace.json`), JSON.stringify(trace) + '\n');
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
