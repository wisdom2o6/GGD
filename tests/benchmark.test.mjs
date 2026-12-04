import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { startGameServer } from '../src/server/GameServer.ts';
import { createMeasurements, LoadClient } from '../scripts/benchmark/LoadClient.mjs';
import { parseOptions } from '../scripts/benchmark/options.mjs';
import { runBenchmark } from '../scripts/benchmark/run.mjs';
import { fairnessReport } from '../scripts/benchmark/fairness.mjs';
import { MAX_PLAYERS } from '../src/shared/config.ts';

test('benchmark options validate capacity, mode, duration and workload seed', () => {
  assert.deepEqual(parseOptions(['--clients', '1,16,64', '--seed', '0']).clients, [1, 16, 64]);
  for (const args of [
    ['--clients', '65'], ['--clients', '8,'], ['--warmup', '-1'], ['--duration', 'NaN'],
    ['--seed', '1.5'], ['--mode', 'pvp', '--scenario', 'pve'], ['--scenario', 'missing'],
  ]) assert.throws(() => parseOptions(args));
});

test('load client completes real PvP join, input and RTT with FIFO delay, and rejects the wrong mode',
  { timeout: 6000 }, async (t) => {
    const server = await startGameServer({ combatMode: 'PVP', port: 0, log: () => {} });
    t.after(() => server.close());
    const stats = createMeasurements();
    stats.active = true;
    stats.started = performance.now();
    const client = new LoadClient(server.port, 'PVP', stats, { latency: 5, jitter: 2, random: () => 0.5 });
    t.after(() => client.close());
    await client.joined;
    client.input({ x: 0, y: 0 }, { x: 1, y: 0.35 }, 'JUMP');
    client.ping();
    const end = performance.now() + 2000;
    while (performance.now() < end && (!stats.pongs || !client.snapshot?.players.some((p) => p.z > 0))) await delay(10);
    assert.equal(stats.pongs, 1);
    assert.ok(stats.rtt.summary().min >= 0);
    assert.ok(client.snapshot.players.some((p) => p.id === client.id && p.z > 0 && p.lastProcessedSeq === 0));

    const wrong = new LoadClient(server.port, 'PVE', stats);
    await assert.rejects(wrong.joined, /Unexpected combat mode/);
    await wrong.close();
    await client.close();
    assert.equal(stats.failures, 0);
  });

test('benchmark runs with detailed instrumentation disabled and closes sockets and worker',
  { timeout: 8000 }, async () => {
    const result = await runBenchmark({
      scenario: 'movement', mode: 'PVE', clientCount: 2, instrumentation: 'off', warmup: 0.1,
      duration: 0.25, cooldown: 0, seed: 7, latency: 0, jitter: 0, environment: {},
    });
    assert.ok(result.server.actualTicks > 0);
    assert.deepEqual(result.server.samples, {});
    assert.ok(result.client.snapshotCount > 0);
    assert.equal(result.client.unexpectedCloses, 0);
    assert.ok(result.cleanup.ok);
    assert.equal(result.cleanup.afterShutdown.activeConnections, 0);
    assert.equal(result.cleanup.afterShutdown.activeTimers, 0);
    assert.deepEqual(result.cleanup.workerExit, { code: 0, signal: null });
  });

test('load client preserves the capacity rejection code and keeps it separate from established socket loss',
  { timeout: 8000 }, async (t) => {
    const server = await startGameServer({ port: 0, log: () => {} });
    t.after(() => server.close());
    const stats = createMeasurements();
    stats.active = true;
    const clients = Array.from({ length: MAX_PLAYERS }, () => new LoadClient(server.port, 'PVE', stats));
    await Promise.all(clients.map(({ joined }) => joined));
    const extra = new LoadClient(server.port, 'PVE', stats);
    await assert.rejects(extra.joined, { code: 'SERVER_FULL', message: 'SERVER_FULL' });
    assert.equal(stats.unexpectedCloses, 0);
    assert.equal(stats.connects, MAX_PLAYERS);
    await Promise.all(clients.map((client) => client.close()));
  });

test('repeated receiver pauses resume and retain separate healthy measurements', { timeout: 6000 }, async () => {
  const result = await runBenchmark({
    scenario: 'slow', mode: 'PVE', clientCount: 2, instrumentation: 'on', warmup: 0.1,
    duration: 1, cooldown: 0, seed: 7, format: 'compact', slowClients: 1,
    slowPause: 0.15, slowRepeat: 0.3, slowShortPause: 0.05, slowReconnect: true,
  });
  assert.ok(result.slowTransitions.paused >= 3);
  assert.ok(result.slowTransitions.resumed >= 2);
  assert.equal(result.slowTransitions.disconnected, 0);
  assert.equal(result.cohorts.healthy.size, 1);
  assert.ok(result.cohorts.healthy.snapshotIntervalMs.count > 0);
  assert.ok(result.cohorts.congested.snapshotIntervalMs.count > 0);
  assert.equal(result.cohorts.healthy.unexpectedCloses, 0);
  assert.ok(result.cleanup.ok);
});

test('buffered snapshots after a pause do not hide a close from the paused interval', { timeout: 6000 }, async t => {
  const server = await startGameServer({ port: 0, log: () => {} });
  t.after(() => server.close());
  const stats = createMeasurements();
  stats.active = true;
  const client = new LoadClient(server.port, 'PVE', stats);
  t.after(() => client.close());
  await client.joined;
  const reset = Object.assign(new Error('write ECONNRESET'), { code: 'ECONNRESET' });
  client.recordTransportError(reset);
  client.pauseReception();
  await delay(150);
  const stopped = server.close();
  client.resumeReception();
  client.recordTransportError(reset);
  await Promise.all([stopped, client.closed]);
  assert.ok(stats.snapshotCount > 0);
  assert.equal(stats.expectedCloses, 1);
  assert.equal(stats.unexpectedCloses, 0);
  assert.equal(stats.failures, 1);
  assert.deepEqual(stats.pausedTransportErrors, { ECONNRESET: 1 });
});

test('rotating priority is independent of join order but depends on tick parity, ID and arrival lag', () => {
  const report = fairnessReport();
  assert.deepEqual(report.firstHitOutOf40.alternatingParity, { A: 20, B: 20, none: 0 });
  assert.deepEqual(report.firstHitOutOf40.reversedConnection, report.firstHitOutOf40.alternatingParity);
  assert.deepEqual(report.firstHitOutOf40.fixedParity, report.firstHitOutOf40.fixedParityReverseConnection);
  assert.equal(report.firstHitOutOf40.fixedParity.A, 40);
  assert.equal(report.firstHitOutOf40.fixedParitySwapIds.B, 40);
  assert.equal(report.parryAtContact.events[0].type, 'PARRY_SUCCESS');
  assert.equal(report.lateParry.hp.B, 85);
  assert.equal(report.earlyParry.hp.B, 85);
  assert.deepEqual(report.twoAttackersOneDefender.events.map((event) => event.type), ['PARRY_SUCCESS', 'MELEE_HIT']);
  for (const trial of report.delays) {
    assert.equal(trial.delayedA.B, 40);
    assert.equal(trial.delayedB.A, 40);
  }
});
