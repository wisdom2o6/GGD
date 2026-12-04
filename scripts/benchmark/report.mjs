import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const text = (value) => typeof value === 'number' ? String(Number(value.toFixed(4))) : value ?? '';
const csv = (value) => `"${String(text(value)).replaceAll('"', '""')}"`;
const md = (value) => String(text(value) || (value === 0 ? '0' : '—')).replaceAll('|', '\\|').replaceAll('\n', ' ');

export async function reportResults(directory, results) {
  const rows = [];
  const columns = [
    'Scenario', 'Clients', 'Mode', 'Metrics', 'Repeat', 'Seconds', 'Tick Hz', 'Snapshot Hz',
    'CPU % of one core', 'RSS MiB', 'Full p50 ms', 'Full p95 ms', 'Full p99 ms', 'Overruns',
    'Snapshot p95 bytes', 'Encode p95 ms', 'Fan-out p95 ms', 'Server tx KiB/s', 'Server rx KiB/s',
    'RTT p95 ms', 'Jitter p95 ms', 'Queue max bytes', 'Backlog closes', 'Capacity retries', 'Cleanup',
    'Slow clients', 'Healthy snapshots Hz/client', 'Healthy RTT p95 ms', 'Healthy max gap ms', 'Healthy unexpected closes',
    'Format', 'Compression', 'Snapshot tx KiB/s', 'Client TCP rx KiB/s', 'Decode p95 ms',
    'Slot release p95 ms', 'Cleanup p95 ms', 'Reconnect p95 ms', 'Join rejections', 'Upgrade rejections',
  ];
  const errors = [];
  for (const result of results) {
    if (result.error) {
      errors.push(`${result.name}: ${result.error}`);
      continue;
    }
    const { config, server, client, derived, cleanup, cohorts, reconnectMs } = result;
    const observed = config.instrumentation === 'on';
    const { fullTickMs, encodedSnapshotBytes, serializationMs, broadcastFanoutMs } = server.samples;
    rows.push([
      config.scenario, config.clientCount, config.mode, config.instrumentation, config.repetition,
      server.elapsedSeconds, server.actualTickHz, derived.snapshotHz, server.runtime.cpuOneCorePercent,
      server.runtime.rssBytes / 2 ** 20, fullTickMs?.p50, fullTickMs?.p95, fullTickMs?.p99,
      observed ? server.counters.tickOverruns : null, encodedSnapshotBytes?.p95, serializationMs?.p95,
      broadcastFanoutMs?.p95, observed ? derived.serverOutboundBytesPerSecond / 1024 : null,
      observed ? derived.serverInboundBytesPerSecond / 1024 : null, client.rttMs.p95, client.snapshotJitterMs.p95,
      observed ? server.gauges.maxSendQueueBytes : null, observed ? server.counters.backlogTerminations : null,
      client.capacityRetries,
      cleanup.ok ? 'OK' : 'Failed',
      config.slowCount, cohorts?.healthy.snapshotHzPerInitialClient, cohorts?.healthy.rttMs.p95,
      cohorts?.healthy.snapshotIntervalMs.max, cohorts?.healthy.unexpectedCloses,
      config.format ?? 'legacy', config.compression ?? 'off',
      observed ? derived.serverSnapshotBytesPerSecond / 1024 : null,
      derived.clientTcpInboundBytesPerSecond / 1024, client.snapshotDecodeMs.p95,
      server.samples.slotReleaseMs?.p95, server.samples.sessionCleanupMs?.p95, reconnectMs?.p95,
      observed ? server.counters.connectionsRejected : null,
      observed && !config.serverRoot ? server.counters.upgradeRejections : null,
    ]);
    if (client.errors.length) errors.push(`${config.scenario}/${config.clientCount}: ${client.errors.join(', ')}`);
    if (client.unexpectedCloses) errors.push(`${config.scenario}/${config.clientCount}: ${client.unexpectedCloses} unexpected closes`);
  }
  const writeRow = (row) => `| ${row.map(md).join(' | ')} |`;
  await Promise.all([
    writeFile(join(directory, 'summary.csv'), [columns, ...rows].map((row) => row.map(csv).join(',')).join('\n') + '\n'),
    writeFile(join(directory, 'summary.md'), [
      '# GGD WebSocket benchmark', '', 'Application payload over loopback. Server and load generator share a host.', '',
      writeRow(columns), writeRow(columns.map(() => '---')), ...rows.map(writeRow),
      ...(errors.length ? ['', '## Run failures', '', ...errors.map((error) => `- ${error}`)] : []), '',
    ].join('\n')),
  ]);
}
