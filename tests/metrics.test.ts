import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { WebSocket } from 'ws';
import { startGameServer } from '../src/server/GameServer.ts';
import { Samples, ServerMetrics } from '../src/server/metrics/ServerMetrics.ts';

test('sample quantiles retain only the latest values while count, mean and extremes cover the window', () => {
  assert.throws(() => new Samples(0), RangeError);
  const series = new Samples(3);
  assert.equal(series.summary().p95, null);
  for (const number of [100, 1, 3, 2]) series.add(number);
  assert.deepEqual(series.summary(), {
    count: 4, retained: 3, min: 1, max: 100, mean: 26.5, p50: 2, p95: 3, p99: 3,
  });
});

test('metrics reset clears samples, counters and queue peak between measurement windows', () => {
  const metrics = new ServerMetrics(2);
  metrics.reset();
  try {
    metrics.counts.ticks = 3;
    metrics.sendQueue(350);
    for (const sample of [4, 1, 2]) metrics.observe('fullTickMs', sample);
    let report = metrics.report();
    assert.equal(report.samples.fullTickMs?.retained, 2);
    assert.equal(report.gauges.maxSendQueueBytes, 350);
    assert.equal(report.counters.ticks, 3);
    metrics.reset();
    report = metrics.report();
    assert.equal(report.counters.ticks, 0);
    assert.deepEqual(report.samples, {});
    assert.equal(report.gauges.maxSendQueueBytes, 0);
  } finally {
    metrics.stop();
  }
});

test('measured server counts UTF-8 payload, invalid input, accepted actions and snapshot recipients', { timeout: 5000 }, async (t) => {
  const metrics = new ServerMetrics();
  metrics.reset();
  const server = await startGameServer({ port: 0, metrics, log: () => {} });
  t.after(async () => {
    await server.close();
    metrics.stop();
  });
  const socket = new WebSocket(`ws://127.0.0.1:${server.port}`);
  await once(socket, 'open');
  const join = '{"version":1,"type":"join"}';
  const malformed = '{"version":1,"type":"input","text":"đấu"}';
  const action = '{"version":1,"type":"input","seq":0,"move":{"x":0,"y":0},"aim":{"x":1,"y":0.5},"action":{"type":"JUMP","id":0}}';
  const snapshot = new Promise<void>((resolve) => {
    socket.on('message', (payload) => {
      const message = JSON.parse(payload.toString());
      if (message.type === 'snapshot' && message.players[0]?.lastProcessedSeq === 0) resolve();
    });
  });
  for (const payload of [join, malformed, action, action]) socket.send(payload);
  await snapshot;
  const report = metrics.report();
  assert.equal(report.counters.inboundMessages, 4);
  assert.equal(report.counters.inboundBytes, Buffer.byteLength(join + malformed + action + action, 'utf8'));
  assert.equal(report.counters.validationFailures, 1);
  assert.equal(report.counters.actionsAccepted, 1);
  assert.equal(report.counters.actionsRejected, 1);
  assert.equal(report.counters.connectionsJoined, 1);
  assert.ok(report.counters.snapshotMessages > 0);
  assert.ok(report.counters.outboundBytes > report.counters.snapshotBytes);
  assert.equal(report.samples.recipientsPerSnapshot?.max, 1);
  socket.close();
  await once(socket, 'close');
  await server.close();
  assert.equal(server.readResources().sessionCount, 0);
  assert.equal(server.readResources().players, 0);
});
