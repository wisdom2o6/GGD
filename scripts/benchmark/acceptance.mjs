import { randomUUID, createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rmdir, unlink, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { environment, runBenchmark } from './run.mjs';
import { SCENARIOS } from './scenarios.mjs';
import { reportResults } from './report.mjs';

const { values } = parseArgs({ options: {
  suite: { type: 'string', default: 'matrix' },
  output: { type: 'string', default: 'benchmarks/results/phase25f' },
  include: { type: 'string', multiple: true, default: [] },
  limit: { type: 'string', default: '105' },
  case: { type: 'string' },
  retry: { type: 'boolean' },
  report: { type: 'boolean' },
} });
const defaults = {
  warmup: 10, duration: 60, cooldown: 5, format: 'compact', compression: 'off',
  seed: 2025, instrumentation: 'on', churnClients: 2, churnInterval: 2,
  reconnectTiming: 'client-close', uplink: 0, downlink: 0, jitter: 0, spike: 0,
};
const scenarios = {
  pvp: { mode: 'PVP' }, burst: { mode: 'PVP' }, slow: { slowPause: 20, slowReconnect: true },
};
const matrix = [1, 2, 3].flatMap(repetition =>
  [64, 8, 32, 16, 1].flatMap(clientCount => SCENARIOS.map(scenario => ({
    id: `${scenario}-${clientCount}-${repetition}`,
    config: { scenario, clientCount, repetition, ...scenarios[scenario] },
  }))));
const profiles = [
  ['local', 0, 0, 0], ['low', 25, 25, 5], ['moderate', 50, 50, 15],
  ['high', 100, 100, 15], ['uplink-heavy', 100, 25, 5],
  ['downlink-heavy', 25, 100, 5], ['unstable', 25, 75, 30],
];
const impairment = [64, 8].flatMap(clientCount => profiles.map(([profile, uplink, downlink, jitter]) => ({
  id: `${profile}-${clientCount}`,
  config: {
    clientCount, scenario: 'churn', traffic: 'pvp', mode: 'PVP', duration: 20,
    warmup: 3, cooldown: 1, uplink, downlink, jitter, spike: profile === 'unstable' ? 80 : 0,
  },
})));
const repeatedSlow = { slowRepeat: 28, slowShortPause: 0.15, slowPause: 20, slowReconnect: true };
const stress = [1, 4, 8, 16].map((slowClients, index) => ({
  id: `slow-${slowClients}`,
  config: {
    clientCount: 64, scenario: index % 2 === 0 ? 'slow' : 'churn', mode: 'PVP',
    traffic: index % 2 === 0 ? 'burst' : 'pvp', warmup: 3, duration: 64, cooldown: 1,
    slowClients, slowStagger: index % 2 === 0 ? 0 : 0.25,
    reconnectTiming: 'early', ...repeatedSlow,
  },
}));
const soak = [
  { id: 'a', config: { duration: 1800 } },
  { id: 'b', config: {
    duration: 1800, slowClients: 8, slowStagger: 0.25, uplink: 25, downlink: 25, jitter: 5, ...repeatedSlow,
  } },
  { id: 'c', config: {
    duration: 7200, slowClients: 8, slowStagger: 0.25, uplink: 25, downlink: 25, jitter: 5, ...repeatedSlow,
  } },
].map(({ id, config }) => ({
  id, config: { scenario: 'churn', clientCount: 64, mode: 'PVP', traffic: 'pvp', reconnectTiming: 'early', ...config },
}));
const suites = { matrix, stress, impairment, soak };
const normalLimit = Number(values.limit);
if (!Number.isSafeInteger(normalLimit) || normalLimit < 1 || !Object.hasOwn(suites, values.suite)) {
  throw Error('Expected --suite matrix|stress|impairment|soak and a positive integer --limit');
}
const base = resolve(values.output, values.suite);
const attemptsPath = join(base, 'attempts');
const sources = [...new Set([attemptsPath, ...values.include.map(root => resolve(root, values.suite, 'attempts'))])];
const lockPath = join(base, 'runner.lock');
function planFor(suite) {
  return suites[suite].map(({ id, config }) => ({
    id, config: { ...defaults, mode: 'PVE', repetition: 1, ...config },
  }));
}
const plan = planFor(values.suite);
const chosen = values.case ? new Set(values.case.split(',')) : new Set(plan.map(run => run.id));
if ([...chosen].some(id => !plan.some(run => run.id === id))) throw Error('Unknown run ID in --case');
const thresholds = {
  tickHz: [59, 61], snapshotHz: [19, 21], fullP95Ms: 10, fullP99Ms: 16.67, maxOverrunPercent: 0.1,
  gapP99Ms: { ordinary: 100, impaired: 250, unstable: 500 },
  gapMaxMs: { ordinary: 250, impaired: 500, unstable: 750 },
  sessionsMax: 64, transportsMax: 72, pvp64MiBps: 11.96 * 1.1,
};
function check(result) {
  const { config, server, client, cleanup, derived, cohorts } = result;
  const { actualTickHz, samples, counters, timeline } = server;
  const inside = (n, [min, max]) => n >= min && n <= max;
  const gap = cohorts.healthy.snapshotIntervalMs;
  const profile = config.spike ? 'unstable' : config.uplink || config.downlink || config.jitter ? 'impaired' : 'ordinary';
  const peakSessions = Math.max(samples.reservedSessions?.max ?? 0, ...timeline.map(point => point.sessionCount));
  const peakTransports = Math.max(samples.trackedSockets?.max ?? 0, ...timeline.map(point => point.activeConnections));
  const under = (sample, max) => Number.isFinite(sample) && sample < max;
  return {
    tickRate: inside(actualTickHz, thresholds.tickHz),
    snapshotRate: inside(derived.snapshotHz, thresholds.snapshotHz),
    fullP95: under(samples.fullTickMs?.p95, thresholds.fullP95Ms),
    fullP99: under(samples.fullTickMs?.p99, thresholds.fullP99Ms),
    overruns: 100 * counters.tickOverruns / server.actualTicks <= thresholds.maxOverrunPercent,
    healthyP99: cohorts.healthy.size ? under(gap.p99, thresholds.gapP99Ms[profile]) : null,
    healthyMax: cohorts.healthy.size ? under(gap.max, thresholds.gapMaxMs[profile]) : null,
    healthyCloses: cohorts.healthy.size ? cohorts.healthy.unexpectedCloses === 0 : null,
    errors: client.failures === 0 && client.unexpectedCloses === 0 && counters.validationFailures === 0,
    observedSessionPeak: peakSessions <= thresholds.sessionsMax,
    observedTransportPeak: peakTransports <= thresholds.transportsMax,
    cleanup: cleanup.ok,
    pvp64Payload: config.scenario === 'pvp' && config.clientCount === 64
      ? derived.serverSnapshotBytesPerSecond / 2 ** 20 <= thresholds.pvp64MiBps : null,
  };
}

async function json(path, value, exclusive = false) {
  const temp = `${path}.${randomUUID()}.tmp`;
  const body = JSON.stringify(value, null, 2) + '\n';
  if (exclusive) return writeFile(path, body, { flag: 'wx' });
  await writeFile(temp, body, { flag: 'wx' });
  await rename(temp, path);
}
const readJson = async path => JSON.parse(await readFile(path, 'utf8'));
const sourceFiles = await readdir('src', { recursive: true });
const hash = createHash('sha256');
for (const path of sourceFiles.filter(path => path.endsWith('.ts')).sort()) {
  hash.update(path.replaceAll('\\', '/')).update(await readFile(join('src', path)));
}
const configHash = hash.update(JSON.stringify({ plan, thresholds })).digest('hex');
await mkdir(attemptsPath, { recursive: true });

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code === 'ESRCH') return false;
    throw error;
  }
}
async function readAttempts() {
  const bySource = await Promise.all(sources.map(async source => {
    const dirs = await readdir(source, { withFileTypes: true });
    return Promise.all(dirs.filter(entry => entry.isDirectory() && !entry.name.startsWith('.')).map(async entry => {
      const dir = join(source, entry.name);
      const path = join(dir, 'attempt.json');
      const attempt = await readJson(path).catch(error => {
        if (error.code === 'ENOENT') return undefined;
        throw error;
      });
      if (!attempt) return undefined;
      if (attempt.configHash !== configHash) throw Error(`Configuration mismatch in ${path}`);
      if (attempt.status === 'running' && !alive(attempt.pid)) {
        Object.assign(attempt, { status: 'interrupted', error: 'Runner exited without a terminal record' });
        if (source === attemptsPath) await json(path, attempt);
      }
      return { ...attempt, dir };
    }));
  }));
  return [...new Map(bySource.flat().filter(Boolean).map(attempt => [attempt.runId, attempt])).values()];
}

function middle(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const index = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[index] : (sorted[index - 1] + sorted[index]) / 2;
}

function metricRow(result) {
  const { server, client, cohorts, derived, reconnectMs, cleanup, slowTransitions } = result;
  const { samples, timeline, runtime, counters } = server;
  const mib = 2 ** 20;
  const rss = timeline.map(point => point.rssBytes / mib);
  return {
    measuredSeconds: server.elapsedSeconds,
    tickHz: server.actualTickHz, snapshotHz: derived.snapshotHz,
    fullTickP50Ms: samples.fullTickMs?.p50, fullTickP95Ms: samples.fullTickMs?.p95,
    fullTickP99Ms: samples.fullTickMs?.p99, fullTickMaxMs: samples.fullTickMs?.max,
    overrunCount: counters.tickOverruns, overrunPercent: 100 * counters.tickOverruns / server.actualTicks,
    catchUpSteps: counters.catchUpSteps, scheduleP95Ms: samples.schedulingDelayMs?.p95,
    cpuOneCorePercent: runtime.cpuOneCorePercent, rssMinMiB: Math.min(...rss), rssMaxMiB: Math.max(...rss),
    rssEndMinusStartMiB: rss.at(-1) - rss[0],
    heapUsedMiB: runtime.heapUsedBytes / mib, heapTotalMiB: runtime.heapTotalBytes / mib,
    eventLoopUse: runtime.eventLoopUtilization, eventLoopP95Ms: runtime.eventLoopDelayMs.p95,
    payloadSnapshotMiBps: derived.serverSnapshotBytesPerSecond / mib,
    snapshotP95Bytes: samples.encodedSnapshotBytes?.p95,
    snapshotP99Bytes: samples.encodedSnapshotBytes?.p99,
    snapshotMaxBytes: samples.encodedSnapshotBytes?.max,
    sendP95Ms: samples.broadcastFanoutMs?.p95, sendP99Ms: samples.broadcastFanoutMs?.p99,
    sendMaxMs: samples.broadcastFanoutMs?.max, serializeP95Ms: samples.serializationMs?.p95,
    rttP50Ms: client.rttMs.p50, rttP95Ms: client.rttMs.p95, rttP99Ms: client.rttMs.p99,
    healthyHzPerInitialClient: cohorts.healthy.snapshotHzPerInitialClient,
    healthyJitterP95Ms: cohorts.healthy.snapshotJitterMs.p95,
    healthyGapP95Ms: cohorts.healthy.snapshotIntervalMs.p95,
    healthyGapP99Ms: cohorts.healthy.snapshotIntervalMs.p99,
    healthyGapMaxMs: cohorts.healthy.snapshotIntervalMs.max,
    slowHzPerInitialClient: cohorts.congested.snapshotHzPerInitialClient,
    slowGapP99Ms: cohorts.congested.snapshotIntervalMs.p99, slowGapMaxMs: cohorts.congested.snapshotIntervalMs.max,
    queueMaxBytes: server.gauges.maxSendQueueBytes,
    backlogCloses: counters.backlogTerminations, serverFull: counters.serverFullRejections,
    http503: counters.upgradeRejections, joinAttempts: counters.connectionAttempts + counters.upgradeRejections,
    initialJoins: cleanup.initialResources.players, reJoins: counters.connectionsJoined,
    retries: client.capacityRetries, reconnectP95Ms: reconnectMs.p95,
    slotReleaseP95Ms: samples.slotReleaseMs?.p95, cleanupP95Ms: samples.sessionCleanupMs?.p95,
    expectedCloses: client.expectedCloses, unexpectedCloses: client.unexpectedCloses,
    healthyUnexpectedCloses: cohorts.healthy.unexpectedCloses, scheduledSlow: slowTransitions.scheduled,
    paused: slowTransitions.paused, shortPauses: slowTransitions.short, resumed: slowTransitions.resumed,
    slowRejoins: slowTransitions.rejoined,
    activeProjectilePeak: samples.projectiles?.max, projectileCapRejections: counters.projectileCapRejections,
    eventOverflows: counters.eventOverflows, defeats: counters.playerDefeats, respawns: counters.playerRespawns,
    clientErrors: client.failures,
  };
}

async function report() {
  const attempts = await readAttempts();
  const measurements = [];
  const rows = [];
  for (const attempt of attempts.sort((a, b) => a.started.localeCompare(b.started))) {
    if (attempt.status === 'completed') {
      const result = await readJson(join(attempt.dir, 'result.json'));
      measurements.push(result);
      rows.push({
        id: attempt.id, runId: attempt.runId, file: relative(base, join(attempt.dir, 'result.json')),
        checks: result.checks, metrics: metricRow(result),
      });
    } else if (attempt.status !== 'running') {
      measurements.push({ name: attempt.runId, error: attempt.error });
    }
  }
  await reportResults(base, measurements);
  const groups = new Map();
  for (const row of rows) {
    const key = values.suite === 'matrix' ? row.id.replace(/-\d+$/, '') : row.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  const groupSummary = Object.fromEntries([...groups].map(([key, runs]) => {
    const metricKeys = Object.keys(runs[0].metrics);
    const metrics = Object.fromEntries(metricKeys.flatMap(metric => {
      const data = runs.map(row => row.metrics[metric]).filter(Number.isFinite);
      if (!data.length) return [];
      const min = Math.min(...data);
      const max = Math.max(...data);
      return [[metric, { count: data.length, median: middle(data), min, max, range: max - min }]];
    }));
    return [key, { runs: runs.map(row => row.runId), metrics }];
  }));
  await json(join(base, 'groups.json'), groupSummary);
  const headings = ['Kịch bản', 'Lượt', 'Full p95 ms', 'Full p99 ms', 'Full max ms', 'CPU % một lõi',
    'Payload MiB/s', 'RTT p95 ms', 'Gap khỏe p99 ms', 'Gap khỏe max ms'];
  const groupMetrics = ['fullTickP95Ms', 'fullTickP99Ms', 'fullTickMaxMs', 'cpuOneCorePercent',
    'payloadSnapshotMiBps', 'rttP95Ms', 'healthyGapP99Ms', 'healthyGapMaxMs'];
  const statsCell = stats => stats
    ? `${stats.median.toFixed(2)} [${stats.min.toFixed(2)}–${stats.max.toFixed(2)}]` : 'N/A';
  const groupRow = columns => `| ${columns.join(' | ')} |`;
  const problemRows = attempts.filter(attempt => attempt.status !== 'completed' || attempt.failedChecks?.length);
  await writeFile(join(base, 'groups.md'), [
    '# GGD Phase 2.5F', '',
    'Mỗi ô ghi trung vị [min–max] của phép đo riêng từng lượt. Các phân vị trong bảng được tính theo từng lượt.',
    'Danh sách lỗi, gián đoạn, ngưỡng và định danh của từng lần thử nằm trong manifest.json.', '',
    groupRow(headings), groupRow(headings.map(() => '---')),
    ...Object.entries(groupSummary).map(([id, group]) => groupRow([
      id, group.runs.length, ...groupMetrics.map(metric => statsCell(group.metrics[metric])),
    ])), '',
    ...(problemRows.length ? [
      '## Lượt trượt ngưỡng, lỗi, gián đoạn hoặc đang chạy', '',
      groupRow(['Lượt', 'Trạng thái', 'Chỉ số không đạt hoặc lỗi']),
      groupRow(['---', '---', '---']),
      ...problemRows.map(attempt => groupRow([
        attempt.runId, attempt.status, attempt.failedChecks?.join(', ') ||
          attempt.error?.split('\n')[0].replaceAll('|', '\\|') || '—',
      ])), '',
    ] : []),
  ].join('\n'));
  const csv = cells => cells.map(value => `"${String(value ?? '').replaceAll('"', '""')}"`).join(',');
  await writeFile(join(base, 'attempts.csv'), [
    csv(['case', 'runId', 'status', 'started', 'ended', 'failedChecks', 'error', 'directory']),
    ...attempts.map(attempt => csv([
      attempt.id, attempt.runId, attempt.status, attempt.started, attempt.ended,
      attempt.failedChecks?.join(', '), attempt.error, relative(base, attempt.dir),
    ])), '',
  ].join('\n'));
  await json(join(base, 'manifest.json'), {
    configHash, thresholds, plans: Object.fromEntries(Object.keys(suites).map(suite => [suite, planFor(suite)])),
    suite: values.suite, pending: plan.filter(({ id }) => !attempts.some(a => a.id === id && a.status === 'completed')),
    attempts: attempts.map(({ dir, ...attempt }) => ({ ...attempt, directory: relative(base, dir) })), checks: rows,
  });
}

async function run() {
  const controller = new AbortController();
  const abort = () => controller.abort();
  process.once('SIGINT', abort);
  process.once('SIGTERM', abort);
  let launched = 0;
  const machine = environment();
  const previous = await readAttempts();
  for (const { id, config } of plan) {
    if (controller.signal.aborted || launched >= normalLimit) break;
    if (!chosen.has(id)) continue;
    const matching = previous.filter(a => a.id === id);
    if (matching.some(a => a.status === 'running')) continue;
    if (matching.some(a => a.status === 'completed' && (!a.failedChecks?.length || !values.retry))) continue;
    if (matching.length && !values.retry && matching.every(a => a.status === 'failed')) continue;
    const runId = `${id}-${randomUUID()}`;
    const dir = join(attemptsPath, runId);
    const staging = join(attemptsPath, `.${runId}`);
    await mkdir(staging);
    const attempt = { runId, id, configHash, config, started: new Date().toISOString(), status: 'running', pid: process.pid };
    await json(join(staging, 'attempt.json'), attempt, true);
    await rename(staging, dir);
    launched++;
    console.log(`Running ${id} (${config.duration}s)`);
    try {
      const result = await runBenchmark({ ...config, environment: machine }, controller.signal);
      result.checks = check(result);
      await json(join(dir, 'result.json'), result, true);
      attempt.failedChecks = Object.keys(result.checks).filter(key => result.checks[key] === false);
      attempt.status = 'completed';
    } catch (error) {
      attempt.status = controller.signal.aborted ? 'interrupted' : 'failed';
      attempt.error = error.stack ?? String(error);
    }
    attempt.ended = new Date().toISOString();
    await json(join(dir, 'attempt.json'), attempt);
    console.log(`${id}: ${attempt.status}${attempt.failedChecks?.length ? ' ' + attempt.failedChecks.join(', ') : ''}`);
    await report();
  }
  await report();
  process.off('SIGINT', abort);
  process.off('SIGTERM', abort);
  if (controller.signal.aborted) process.exitCode = 130;
}

// The directory is an atomic lock on Windows and POSIX. A stale lock is kept for
// inspection because a reused PID cannot establish which process owns it.
try {
  await mkdir(lockPath);
} catch (error) {
  if (error.code === 'EEXIST') throw Error(`Suite locked: ${lockPath}. Check owner.json before removing a stale lock.`);
  throw error;
}
const ownerPath = join(lockPath, 'owner.json');
try {
  await json(ownerPath, { pid: process.pid, started: new Date().toISOString() }, true);
  if (values.report) await report();
  else await run();
} finally {
  await unlink(ownerPath);
  await rmdir(lockPath);
}
