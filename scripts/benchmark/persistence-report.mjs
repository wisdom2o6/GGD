import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const roots = process.argv.slice(2);
const outputFlag = roots.indexOf('--output');
const output = outputFlag < 0 ? undefined : roots.splice(outputFlag, 2)[1];
if (outputFlag >= 0 && !output) throw new Error('Expected a new report filename after --output');
if (!roots.length) roots.push('benchmarks/results/phase35c', 'benchmarks/results/phase35d');
const ledger = [];
const profiles = [];
const traces = [];

function summarize(values) {
  const sorted = values.toSorted((a, b) => a - b);
  return {
    count: sorted.length,
    p50: sorted[Math.ceil(sorted.length * 0.5) - 1],
    p95: sorted[Math.ceil(sorted.length * 0.95) - 1],
    max: sorted.at(-1),
  };
}

function traceSummary(trace) {
  if (!trace) return undefined;
  const { count, dropped, events } = trace;
  const byEvent = Map.groupBy(events, entry => entry.event);
  const stages = Object.fromEntries([...byEvent].map(([name, items]) => [
    name, { observations: items.length, values: summarize(items.map(item => item.value).filter(Number.isFinite)) },
  ]));
  const owners = Map.groupBy(events.filter(entry => entry.generation), entry => entry.generation);
  const slowest = [];
  for (const [generation, items] of owners) {
    const start = items.find(entry => entry.event === 'final-request');
    const end = items.find(entry => entry.event === 'final-outcome');
    if (!start || !end) continue;
    slowest.push({
      generation, durationMs: end.at - start.at, outcome: end.value,
      events: items.filter(entry => entry.event !== 'foreground-deferred')
        .map(entry => ({ afterRequestMs: entry.at - start.at, event: entry.event, value: entry.value })),
    });
  }
  return { count, dropped, stages, slowest: slowest.sort((a, b) => b.durationMs - a.durationMs).slice(0, 5) };
}

async function collect(root, folder = '') {
  for (const entry of await readdir(join(root, folder), { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isDirectory() && !entry.name.startsWith('source-')) {
      await collect(root, path);
      continue;
    }
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
    const result = JSON.parse(await readFile(join(root, path), 'utf8'));
    if (!result.server && !Array.isArray(result.verified) && !result.error && !result.failure && !result.observed) continue;
    const server = result.server;
    const shutdown = result.cleanup?.afterShutdown;
    ledger.push({
      file: join(root, path).replaceAll('\\', '/'),
      seconds: server?.elapsedSeconds,
      clients: result.config?.clientCount,
      gates: result.gates,
      failure: result.error ?? result.failure,
      browser: Array.isArray(result.verified) ? { version: result.version, checks: result.verified.length } : undefined,
      autosaveQueue: server?.samples.saveQueueWaitMs,
      finalization: server?.samples.finalizationMs,
      fullTick: server?.samples.fullTickMs,
      shutdown: shutdown?.shutdownPersistence,
      shutdownMs: shutdown?.shutdownMs,
      checkpoints: result.checkpointVerification,
      databaseProbe: result.observed,
    });
    if (server?.persistenceTrace || shutdown?.persistenceTrace) {
      traces.push({ file: path, gameplay: traceSummary(server?.persistenceTrace), drain: traceSummary(shutdown?.persistenceTrace) });
    }
    if (!server?.cpuProfile) continue;
    const { nodes, samples, timeDeltas } = server.cpuProfile;
    const leaves = new Map();
    const byId = new Map(nodes.map(node => [node.id, node.callFrame]));
    let sampledMs = 0;
    samples.forEach((id, index) => {
      const frame = byId.get(id);
      const name = frame?.functionName || '(anonymous)';
      const url = frame?.url?.replaceAll('\\', '/').split('/').slice(-2).join('/') || '';
      const label = url ? `${name} [${url}]` : name;
      const ms = timeDeltas[index] / 1000;
      leaves.set(label, (leaves.get(label) ?? 0) + ms);
      sampledMs += ms;
    });
    profiles.push({
      file: path,
      leafSamples: samples.length,
      sampledMs,
      stageSamples: Object.fromEntries(Object.entries(server.samples).filter(([name]) =>
        ['simulationMs', 'projectileStepMs', 'snapshotCreateMs', 'snapshotEncodeMs', 'broadcastFanoutMs', 'fullTickMs'].includes(name))),
      gcPauseMs: server.gcPauseMs,
      topLeaves: [...leaves.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30),
    });
  }
}

for (const root of roots) await collect(root);
const report = JSON.stringify({ ledger, profiles, traces }, null, 2) + '\n';
if (output) await writeFile(output, report, { flag: 'wx' });
else process.stdout.write(report);
