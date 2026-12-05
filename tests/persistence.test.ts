import assert from 'node:assert/strict';
import { setImmediate as flush } from 'node:timers/promises';
import { test } from 'node:test';
import { createPositionPersistence, isArenaPosition, type CharacterLoad, type PersistenceOptions, type PositionSave }
  from '../src/server/characters/persistence.ts';
import { DatabaseError } from '../src/server/db/database.ts';
import { ServerMetrics } from '../src/server/metrics/ServerMetrics.ts';

function deferred<T>() {
  let resolve!: (result: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

function setup(write: PersistenceOptions['write'], stagger = false, canWrite?: () => boolean,
    options: Partial<PersistenceOptions> = {}) {
  let now = 0;
  const positions = new Map<string, { x: number; y: number }>();
  const metrics = new ServerMetrics();
  const scheduler = createPositionPersistence({ write, stagger, canWrite, now: () => now, ...options }, id => positions.get(id), metrics);
  const data = (id: string): CharacterLoad => ({
    id, accountId: 'owner', mapId: 'arena', position: { x: 320, y: 252 }, version: 0,
    level: 1, experience: '0', realmId: 1, realmStage: 1,
    stats: { base_hp: 100, base_mp: 100, base_attack: 10, base_defense: 5, critical_rate: '0', critical_damage: '1.5', move_speed: 350 },
  });
  function attach(player: string, id = player, slot = 0) {
    const character = data(id);
    const position = { ...character.position! };
    positions.set(player, position);
    return scheduler.attach(player, character, slot, position, () => true);
  }
  function move(player: string, x: number) {
    positions.get(player)!.x = x;
    scheduler.observe();
  }
  function advance(time: number) {
    now = time;
    scheduler.poll();
  }
  return { scheduler, metrics, attach, move, advance };
}

test('position bounds follow Player radius and reject non-finite data', () => {
  assert(isArenaPosition(22, 698));
  assert(isArenaPosition(1258, 22));
  assert(!isArenaPosition(21.999, 200));
  assert(!isArenaPosition(100, Infinity));
  assert(!isArenaPosition(NaN, 100));
});

test('a completed autosave immediately makes its slot available to the oldest queued owner', async () => {
  const writes: PositionSave[] = [];
  const pending = new Map<string, ReturnType<typeof deferred<{ status: 'updated'; version: number }>>>();
  const f = setup(input => {
    writes.push(input);
    const result = deferred<{ status: 'updated'; version: number }>();
    pending.set(input.id, result);
    return result.promise;
  });
  for (const id of ['a', 'b', 'c', 'd']) {
    assert(f.attach(id));
    f.scheduler.activate(id);
    f.move(id, 400);
  }
  f.advance(30_000);
  assert.deepEqual(writes.map(save => save.id), ['a', 'b']);
  f.move('c', 450);
  pending.get('a')!.resolve({ status: 'updated', version: 1 });
  await flush();
  assert.deepEqual(writes.map(save => [save.id, save.x]), [['a', 400], ['b', 400], ['c', 450]]);
  assert.equal(f.scheduler.resources().persistenceActive, 2);
  pending.get('c')!.resolve({ status: 'updated', version: 1 });
  await flush();
  assert.equal(writes.at(-1)!.id, 'd');
  for (const result of pending.values()) result.resolve({ status: 'updated', version: 1 });
  await f.scheduler.close();
});

test('a delayed final retry credits previous foreground wait only for repeated pre-COMMIT unavailability', async () => {
  for (const code of ['57P03', '57014'] as const) {
    let allowed = true;
    const writes: PositionSave[] = [];
    const f = setup(async input => {
      writes.push(input);
      if (writes.length < 3) throw new DatabaseError(code);
      return { status: 'updated', version: 1 };
    }, false, () => allowed);
    assert(f.attach('p'));
    f.scheduler.activate('p');
    f.move('p', 410);
    f.advance(30_000);
    await flush();
    f.advance(30_300);
    f.move('p', 440);
    f.scheduler.remove('p');
    allowed = false;
    f.advance(31_000);
    assert.equal(writes.length, 1);
    allowed = true;
    f.advance(32_400);
    await flush();
    const retry = code === '57P03' ? 33_400 : 34_400;
    f.advance(retry - 1);
    assert.equal(writes.length, 2);
    f.advance(retry);
    await flush();
    assert.deepEqual(writes.map(save => [save.x, save.expectedVersion]), [[410, 0], [440, 0], [440, 0]]);
    assert.equal(f.metrics.counts.finalSaveCommitted, 1);
    assert.equal(f.metrics.counts.saveRetries, 2);
    await f.scheduler.close();
  }
});

test('finalization freezes the latest projection and waits for the older autosave version', async () => {
  const first = deferred<{ status: 'updated'; version: number }>();
  const writes: PositionSave[] = [];
  const f = setup(async input => {
    writes.push(input);
    return writes.length === 1 ? first.promise : { status: 'updated', version: 2 };
  });
  f.attach('old', 'character');
  f.scheduler.activate('old');
  f.move('old', 400);
  f.advance(30_000);
  f.move('old', 475);
  f.scheduler.remove('old');
  f.scheduler.remove('old');
  f.move('old', 525);
  assert.equal(f.metrics.counts.finalSaveRequested, 1);
  assert(f.scheduler.blocksLoad('character', 'owner'));
  f.advance(30_100);
  assert.equal(writes.length, 1);
  first.resolve({ status: 'updated', version: 1 });
  await flush();
  f.advance(30_200);
  await flush();
  assert.deepEqual(writes.map(save => [save.x, save.expectedVersion]), [[400, 0], [475, 1]]);
  assert(writes[1].revision > writes[0].revision);
  assert.equal(writes[1].generation, writes[0].generation);
  assert.equal(f.metrics.counts.finalSaveCommitted, 1);
  assert(f.attach('replacement', 'character'));
  f.scheduler.remove('old');
  assert.equal(f.scheduler.resources().persistenceOwners, 1);
  await f.scheduler.close();
  assert.equal(f.metrics.counts.finalSaveSkipped, 1);
});

test('unchanged and never-ACKed projections skip final writes', async () => {
  const writes: PositionSave[] = [];
  const f = setup(async input => { writes.push(input); return { status: 'updated', version: 1 }; });
  f.attach('idle');
  f.attach('unacknowledged');
  f.scheduler.activate('idle');
  f.move('unacknowledged', 450);
  f.scheduler.remove('idle');
  f.scheduler.remove('unacknowledged');
  f.advance(500);
  assert.deepEqual(writes, []);
  assert.equal(f.metrics.counts.finalSaveSkipped, 2);
});

test('shutdown bounds 64 finalizations and releases even when two jobs ignore cancellation', async () => {
  const release = deferred<{ status: 'updated'; version: number }>();
  const signals: AbortSignal[] = [];
  const f = setup(async (_, signal) => { signals.push(signal); return release.promise; });
  for (let index = 0; index < 64; index++) {
    const id = String(index);
    assert(f.attach(id));
    f.scheduler.activate(id);
    f.move(id, 500);
  }
  f.scheduler.prepareShutdown(100);
  const close = f.scheduler.close();
  assert.equal(f.scheduler.close(), close);
  await flush();
  assert.equal(f.scheduler.resources().persistenceFinalizing, 64);
  assert(!f.scheduler.hasCapacity());
  assert.equal(f.scheduler.resources().persistenceQueue, 62);
  f.advance(100);
  await close;
  assert.deepEqual(f.scheduler.getShutdownSummary(), { dirty: 64, confirmed: 0, equivalent: 0, unresolved: 64 });
  assert(signals.every(signal => signal.aborted));
  assert(f.scheduler.blocksLoad('0', 'owner'));
  release.resolve({ status: 'updated', version: 1 });
  await flush();
  assert.equal(f.scheduler.resources().persistenceFinalizing, 0);
  assert.equal(f.scheduler.getShutdownSummary().unresolved, 64);
});

test('unknown final COMMIT is never repeated and records only observed equivalent state', async () => {
  for (const state of ['equivalent', 'different', 'outage'] as const) {
    const failures: string[][] = [];
    const captures: PositionSave[] = [];
    const f = setup(async input => {
      captures.push(input);
      throw new DatabaseError('POSITION_COMMIT_UNKNOWN');
    }, false, undefined, {
      async recover(input) {
        assert.deepEqual(input, captures[0]);
        if (state === 'outage') throw new DatabaseError('ECONNREFUSED');
        return state;
      },
      onFinalFailure: (outcome, evidence) => failures.push([outcome, evidence]),
    });
    f.attach('p');
    f.scheduler.activate('p');
    f.move('p', 400);
    await f.scheduler.close();
    assert.equal(captures.length, 1);
    assert.equal(f.metrics.counts.finalSaveCommitted, 0);
    assert.equal(f.metrics.counts.finalSaveEquivalent, +(state === 'equivalent'));
    assert.deepEqual(failures, state === 'equivalent' ? [] :
      [[state === 'different' ? 'recovery_different' : 'recovery_unavailable', 'uncertain']]);
  }
});

test('ACK and interval gate autosave, idle skips writes and an in-flight revision is immutable', async () => {
  const first = deferred<{ status: 'updated'; version: number }>();
  const captures: PositionSave[] = [];
  const f = setup(async input => {
    captures.push(input);
    return captures.length === 1 ? first.promise : { status: 'updated', version: input.expectedVersion + 1 };
  });
  assert(f.attach('p'));
  f.advance(30_000);
  assert.equal(f.scheduler.resources().persistenceActive, 0);
  f.scheduler.activate('p');
  f.advance(60_000);
  assert.equal(f.metrics.counts.saveSkipped, 1);
  f.move('p', 350);
  f.advance(89_999);
  assert.equal(f.scheduler.resources().persistenceDirty, 1);
  assert.equal(captures.length, 0);
  f.advance(90_000);
  await flush();
  assert(Object.isFrozen(captures[0]));
  f.move('p', 375);
  f.move('p', 400);
  assert.equal(f.metrics.counts.saveCoalesced, 1);
  assert.equal(captures[0].x, 350);
  first.resolve({ status: 'updated', version: 1 });
  await flush();
  assert.equal(f.scheduler.resources().persistenceDirty, 1);
  f.advance(120_000);
  await flush();
  assert.equal(captures[1].x, 400);
  assert.equal(captures[1].expectedVersion, 1);
  assert(captures[1].revision > captures[0].revision);
  assert.equal(f.scheduler.resources().persistenceDirty, 0);
  await f.scheduler.close();
});

test('stagger spreads the first cycle and simultaneous dispatch bounds the queue and coalesces pending positions', async () => {
  const stagger = setup(async () => ({ status: 'updated', version: 1 }), true);
  for (const slot of [0, 63]) {
    const p = String(slot);
    assert(stagger.attach(p, p, slot));
    stagger.scheduler.activate(p);
    stagger.move(p, 500);
  }
  stagger.advance(15_000);
  assert.equal(stagger.metrics.counts.saveStarted, 1);
  await flush();
  stagger.advance(30_000);
  await stagger.scheduler.close();
  assert.equal(stagger.metrics.counts.saveCompleted, 2);

  const release = deferred<{ status: 'updated'; version: number }>();
  const captures: PositionSave[] = [];
  const f = setup(input => {
    captures.push(input);
    return release.promise;
  });
  for (let slot = 0; slot < 64; slot++) {
    const p = `player-${slot}`;
    assert(f.attach(p));
    f.scheduler.activate(p);
    f.move(p, 380);
  }
  assert(!f.attach('overflow'));
  f.advance(30_000);
  assert.equal(f.scheduler.resources().persistenceActive, 2);
  assert.equal(f.scheduler.resources().persistenceQueue, 62);
  f.move('player-2', 400);
  f.advance(31_000);
  await flush();
  assert.equal(captures.length, 2);
  release.resolve({ status: 'updated', version: 1 });
  await flush();
  f.advance(31_001);
  await flush();
  assert.equal(captures[2].x, 400);
  assert.equal(new Set(captures.map(save => save.id)).size, captures.length);
  await f.scheduler.close();
  assert.equal(f.scheduler.resources().persistenceQueue, 0);
});

test('only known pre-commit failures retry, with bounded backoff independent of motion', async () => {
  const attempts: PositionSave[] = [];
  const f = setup(async input => {
    attempts.push(input);
    const code = ['DB_BUSY', '57014', '57P03', 'DATABASE_IO'][attempts.length - 1];
    throw new DatabaseError(code);
  });
  f.attach('p');
  f.scheduler.activate('p');
  for (const at of [30_000, 31_000, 33_000, 37_000]) {
    f.move('p', 400 + attempts.length);
    f.advance(at - 1);
    await flush();
    f.advance(at);
    await flush();
  }
  f.move('p', 600);
  f.advance(120_000);
  await flush();
  assert.equal(attempts.length, 4);
  assert(attempts.every(input => input.expectedVersion === 0));
  assert.equal(f.metrics.counts.saveRetries, 3);
  assert.equal(f.metrics.counts.saveDbBusy, 1);
  assert.equal(f.scheduler.resources().persistenceQuarantined, 1);
  await f.scheduler.close();
});

test('foreground capacity defers autosave without spending its retry budget', async () => {
  let available = false;
  const writes: PositionSave[] = [];
  const f = setup(async input => {
    writes.push(input);
    return { status: 'updated', version: 1 };
  }, false, () => available);
  f.attach('p');
  f.scheduler.activate('p');
  f.move('p', 450);
  f.advance(30_000);
  f.move('p', 475);
  assert.equal(f.scheduler.resources().persistenceQueue, 1);
  assert.equal(f.metrics.counts.savePoolDeferred, 1);
  assert.equal(f.metrics.counts.saveStarted, 0);
  available = true;
  f.advance(30_100);
  await flush();
  assert.equal(writes[0].x, 475);
  assert.equal(f.metrics.counts.saveRetries, 0);
  assert.equal(f.scheduler.resources().persistenceQueue, 0);
  await f.scheduler.close();
});

test('conflict and uncertain outcome quarantine the generation without replay', async () => {
  for (const conflict of [true, false]) {
    const f = setup(async () => {
      if (conflict) return { status: 'conflict' };
      throw new DatabaseError('POSITION_COMMIT_UNKNOWN');
    });
    f.attach('p');
    f.scheduler.activate('p');
    f.move('p', 500);
    f.advance(30_000);
    await flush();
    f.move('p', 600);
    f.advance(120_000);
    await flush();
    assert.equal(f.metrics.counts.saveStarted, 1);
    assert.equal(f.metrics.counts.saveRetries, 0);
    assert.equal(f.metrics.counts.saveConflicts, +conflict);
    assert.equal(f.metrics.counts.saveUncertain, +!conflict);
    assert.equal(f.scheduler.resources().persistenceQuarantined, 1);
    await f.scheduler.close();
  }
});

test('retired owner fences replacements until its in-flight write settles and close drains admitted work', async () => {
  const release = deferred<{ status: 'updated'; version: number }>();
  const f = setup(() => release.promise);
  f.scheduler.start();
  f.attach('old', 'character');
  f.scheduler.activate('old');
  f.move('old', 400);
  f.advance(30_000);
  f.scheduler.remove('old');
  assert(f.scheduler.blocksLoad('character', 'owner'));
  assert(!f.scheduler.blocksLoad('character', 'other'));
  assert(!f.attach('new', 'character'));
  let finished = false;
  const closed = f.scheduler.close().then(() => { finished = true; });
  await flush();
  assert.equal(finished, false);
  release.resolve({ status: 'updated', version: 1 });
  await closed;
  await f.scheduler.close();
  assert.equal(f.scheduler.resources().persistenceFinalizing, 0);
  assert.equal(f.scheduler.resources().persistenceActive, 0);
  assert.equal(f.scheduler.resources().persistenceOwners, 0);
});
