import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { Writable } from 'node:stream';
import { test } from 'node:test';
import { createSecurityEvents } from '../src/server/securityEvents.ts';

test('security event schema bounds each batch and omits unsafe values', async () => {
  const chunks: string[] = [];
  const sink = new Writable({ write(chunk, _encoding, done) { chunks.push(chunk.toString()); done(); } });
  const events = createSecurityEvents(sink);
  const requestId = 'de0dfcb1-8535-43d8-a7a6-29fbc568ad40';
  events.report('auth_rejected', 'UNAUTHORIZED', requestId);
  events.report('refresh_rejected', 'secret fixture value!', 'cookie=secret-fixture');
  for (let index = 0; index < 63; index++) events.report('rate_limited', 'RATE_LIMITED');
  await setImmediate();
  const lines = chunks.join('').trimEnd().split('\n');
  assert.equal(lines.length, 33);
  const [summary, rejected, refresh] = lines.map(line => JSON.parse(line));
  assert.equal(summary.event, 'security_events_omitted');
  assert.equal(summary.count, 33);
  assert.deepEqual(rejected, { event: 'security_event', category: 'auth_rejected', code: 'UNAUTHORIZED',
    timestamp: new Date(rejected.timestamp).toISOString(), correlationId: requestId });
  assert.equal(refresh.code, 'UNKNOWN');
  assert(!('correlationId' in refresh));
  assert(!chunks.join('').includes('secret'));
});

test('a stalled or broken security sink cannot accumulate writes or keep shutdown waiting', async () => {
  let writes = 0;
  let finish: ((error?: Error) => void) | undefined;
  const sink = new Writable({
    highWaterMark: 1,
    write(_chunk, _encoding, done) { writes++; finish = done; },
  });
  const events = createSecurityEvents(sink);
  events.report('persistence_conflict', 'POSITION_CONFLICT');
  await setImmediate();
  for (let index = 0; index < 1000; index++) events.report('rate_limited', 'RATE_LIMITED');
  await events.drain(performance.now());
  assert.equal(writes, 1);
  finish?.(new Error('fixture sink failed'));
  await setImmediate();
  events.report('shutdown_incomplete', 'UNRESOLVED_SAVES');
  await events.drain(performance.now());
  assert.equal(writes, 1);
});
