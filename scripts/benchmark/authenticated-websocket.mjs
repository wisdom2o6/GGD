import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { environment, runBenchmark } from './run.mjs';
import { readDatabaseConfig } from '../../src/server/db/config.ts';
import { createDatabase, schemaIdentifier } from '../../src/server/db/database.ts';
import { migrate } from '../../src/server/db/migrations.ts';
import { Samples } from '../../src/server/metrics/ServerMetrics.ts';

const [outputDir, selection = 'matrix', baselineRoot] = process.argv.slice(2);
assert(['matrix', 'soak', 'compare', 'smoke', 'characters', 'character-compare', 'character-soak', 'character-repeat',
  'persistence-compare', 'persistence-soak', 'persistence-stress', 'persistence-smoke',
  'resume-compare', 'resume-matrix', 'resume-soak', 'resume-smoke',
  'finalization', 'finalization-churn', 'finalization-soak', 'finalization-outage', 'finalization-ordinary',
  'finalization-profile', 'finalization-matrix', 'finalization-extended', 'finalization-save-stress'].includes(selection));
const finalization = selection.startsWith('finalization');
const countsOverride = process.env.GGD_BENCH_COUNTS?.split(',').map(Number);
const repeatOverride = process.env.GGD_BENCH_REPETITIONS === undefined ? undefined : Number(process.env.GGD_BENCH_REPETITIONS);
if (countsOverride) assert(countsOverride.every(count => [8, 32, 64].includes(count)));
if (repeatOverride !== undefined) assert(Number.isInteger(repeatOverride) && repeatOverride >= 1 && repeatOverride <= 3);
const persistenceTrace = process.env.GGD_BENCH_PERSISTENCE_TRACE === '1';
const EXTENDED_SOAK_SECONDS = 1800;
const mixedFixtureTtlMs = Number(process.env.GGD_BENCH_MATRIX_MIXED_TTL_MS ?? 75_000);
assert([60_000, 75_000].includes(mixedFixtureTtlMs));
if (selection === 'character-compare') assert(baselineRoot, 'Pass an archived Phase 3.3 source root');
const output = resolve(outputDir ?? `benchmarks/results/phase33/${selection}`);
const proxyOrigin = process.env.GGD_FIXTURE_PROXY_ORIGIN;
const origin = proxyOrigin ?? 'http://127.0.0.1:5173';
const matrix = ['guest', 'ordinary', 'stagger', 'simultaneous', 'reconnect', 'logout', 'saturation', 'ws-outage', 'slow'];
const scenarios = selection === 'matrix' ? matrix : selection === 'compare' ? ['guest', 'ordinary'] :
  selection === 'finalization' ? ['resume-normal', 'finalization-churn'] :
  selection === 'finalization-ordinary' ? ['resume-normal'] :
  selection === 'finalization-profile' ? ['resume-control', 'resume-normal'] :
  selection === 'finalization-matrix' ? ['persist-idle', 'persist-movement', 'resume-capacity', 'resume-mixed', 'resume-slow'] :
  selection === 'finalization-extended' ? ['resume-extended'] :
  selection === 'finalization-save-stress' ? ['persist-600', 'persist-2400'] :
  selection === 'finalization-churn' ? ['finalization-churn'] :
  selection === 'finalization-soak' ? ['resume-soak'] :
  selection === 'finalization-outage' ? ['finalization-outage'] :
  selection === 'resume-compare' ? ['resume-control', 'resume-normal'] :
  selection === 'resume-matrix' ? ['resume-capacity', 'resume-mixed', 'resume-slow'] :
  selection === 'resume-soak' ? ['resume-soak'] :
  selection === 'resume-smoke' ? ['resume-capacity', 'resume-mixed'] :
  selection === 'persistence-compare' ? ['persist-control', 'persist-normal'] :
  selection === 'persistence-soak' ? ['persist-soak'] :
  selection === 'persistence-stress' ? ['persist-stress'] :
  selection === 'persistence-smoke' ? ['persist-normal'] :
  selection === 'smoke' ? ['guest', 'ordinary', 'simultaneous'] :
  selection === 'characters' ? ['ordinary', 'characters', 'reconnect', 'saturation', 'slow'] :
  selection === 'character-repeat' ? ['characters', 'slow'] :
  selection === 'character-compare' ? ['baseline', 'ordinary'] : ['soak'];
const requestedScenarios = process.env.GGD_BENCH_SCENARIOS?.split(',') ?? scenarios;
assert(requestedScenarios.every(scenario => scenarios.includes(scenario)));
const restrictedFixture = process.env.GGD_RESTRICTED_BENCHMARK === '1';
const staggerLogin = process.env.GGD_FIXTURE_STAGGER_LOGIN === '1';
const dbConfig = readDatabaseConfig(process.env, !restrictedFixture);
if (restrictedFixture) {
  const endpoint = new URL(dbConfig.connectionString);
  assert(endpoint.hostname === '127.0.0.1' && endpoint.pathname === '/ggd_restricted_test' &&
    endpoint.username === 'fixture_runtime' && dbConfig.ssl?.rejectUnauthorized);
  assert.equal(process.env.MIGRATION_DATABASE_URL, undefined);
}
const schema = restrictedFixture ? undefined : `ggd_ws_bench_${randomUUID().replaceAll('-', '')}`;
const admin = createDatabase(dbConfig);
const db = createDatabase(dbConfig, schema);
await mkdir(output, { recursive: true });

function timedClose(client, ms = 11_000) {
  const controller = new AbortController();
  return Promise.race([
    client.closed,
    delay(ms, undefined, { signal: controller.signal }).then(() => { throw Error('Expected socket did not close'); }),
  ]).finally(() => controller.abort());
}

function workload(scenario) {
  return async (port, { slots, worker, reconnect }) => {
    const renewLatency = new Samples();
    const reconnectLatency = new Samples();
    const resumeLatency = new Samples();
    const revocationLatency = new Samples();
    const noticeLatency = new Samples();
    const loginLatency = new Samples();
    const logoutCleanup = new Samples();
    const errors = {};
    let resumed = 0;
    let fresh = 0;
    let peakRetained = 0;
    const characterMs = {};
    const characterStatuses = {};
    const loginPressure = {};
    let renewed = 0;
    async function post(path, body, headers = {}) {
      return fetch(`${proxyOrigin ?? 'http://127.0.0.1:' + port}/api/auth/${path}`, {
        method: 'POST', headers: { Origin: origin, ...headers }, body, signal: AbortSignal.timeout(4500),
      });
    }
    async function renew(group, staggerMs = 0, httpRefresh = false) {
      group = group.filter(slot => slot.credential.index !== undefined);
      const tokens = httpRefresh ? [] : await worker.request('tokens', { indices: group.map(slot => slot.credential.index) });
      await Promise.all(group.map(async (slot, index) => {
        await delay(index * staggerMs);
        const started = performance.now();
        const current = slot.client.id;
        let token = tokens[index];
        if (httpRefresh) {
          const res = await post('refresh', undefined, { Cookie: slot.credential.cookie });
          assert.equal(res.status, 200);
          token = (await res.json()).accessToken;
          slot.credential.cookie = res.headers.get('set-cookie').split(';')[0];
        }
        for (let retry = 0; retry <= 4; retry++) {
          const result = await slot.client.renew(token);
          if (result === 'OK') {
            assert.equal(slot.client.id, current);
            slot.credential.token = token;
            renewLatency.add(performance.now() - started);
            renewed++;
            return;
          }
          errors[result] = (errors[result] ?? 0) + 1;
          if (!['AUTH_BUSY', 'AUTH_UNAVAILABLE', 'AUTH_RATE_LIMITED'].includes(result)) break;
          await delay(1050 + (index * 47 + retry * 17) % 850);
        }
        throw Error('A benchmark client did not renew within its attempt budget');
      }));
    }
    async function reconnectGroup(group) {
      await Promise.all(group.map(async (slot, index) => {
        await delay(index * 15);
        const old = slot.client;
        const started = performance.now();
        await old.close();
        await reconnect(slot);
        assert.notEqual(old.id, slot.client.id);
        reconnectLatency.add(performance.now() - started);
      }));
    }
    function confirmRejoin(old, slot, same, started) {
      assert.equal(old.id === slot.client.id, same);
      assert.equal(slot.client.admission, same ? 'resumed' : 'fresh');
      if (same) resumed++;
      else fresh++;
      const ms = performance.now() - started;
      if (same) resumeLatency.add(ms);
      reconnectLatency.add(ms);
    }
    async function retainedGroup(group, waitMs, same, wave = 2) {
      const previous = group.map(slot => slot.client);
      await Promise.all(previous.map(client => client.close()));
      let retained = await worker.request('resources');
      if (group.length === slots.length) {
        const releasedBy = performance.now() + 1000;
        while (retained.sessionCount && performance.now() < releasedBy) {
          await delay(10);
          retained = await worker.request('resources');
        }
      }
      peakRetained = Math.max(peakRetained, retained.retainedEntities);
      if (group.length === slots.length) {
        assert.equal(retained.retainedEntities, slots.length);
        assert.equal(retained.authControllers, 0);
        assert.equal(retained.players, slots.length);
      }
      await delay(waitMs);
      if (!same) assert.equal((await worker.request('resources')).retainedEntities, 0);
      for (let index = 0; index < group.length; index += wave) {
        await Promise.all(group.slice(index, index + wave).map(async (slot, sub) => {
          const started = performance.now();
          await reconnect(slot);
          confirmRejoin(previous[index + sub], slot, same, started);
        }));
      }
    }
    async function characterHttp(slot, path, body, label) {
      const started = performance.now();
      const response = await fetch(`${proxyOrigin ?? 'http://127.0.0.1:' + port}/api/characters${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { Origin: origin, Authorization: `Bearer ${slot.credential.token}`, 'Content-Type': 'application/json' },
        body: body && JSON.stringify(body), signal: AbortSignal.timeout(4500),
      });
      const result = await response.json();
      (characterMs[label] ??= new Samples()).add(performance.now() - started);
      const status = `${label} ${response.status} ${result.error ?? ''}`.trim();
      characterStatuses[status] = (characterStatuses[status] ?? 0) + 1;
      return { result, status: response.status };
    }
    async function characterReads(group, saturation = false) {
      for (const slot of group) {
        const list = await characterHttp(slot, '', undefined, 'list');
        if (saturation && list.status === 503) continue;
        assert.equal(list.status, 200);
        assert(list.result.some(item => item.id === slot.credential.characterId));
        const details = await characterHttp(slot, '/' + slot.credential.characterId, undefined, 'details');
        if (saturation && details.status === 503) continue;
        assert.equal(details.status, 200);
        assert.equal(details.result.id, slot.credential.characterId);
      }
    }
    async function characterWrites(group) {
      const { result: entries, status } = await characterHttp(group[0], '/classes', undefined, 'classes');
      assert.equal(status, 200);
      const classId = entries.find(item => item.creationAvailable).id;
      const name = () => 'Kiếm ' + randomUUID().replaceAll('-', '').slice(0, 22);
      assert.equal((await characterHttp(group[0], '', { classId, name: name() }, 'create')).status, 201);
      for (const slot of group.slice(1)) {
        const duplicate = name();
        const results = await Promise.all([characterHttp(slot, '', { classId, name: duplicate }, 'concurrentCreate'),
          characterHttp(slot, '', { classId, name: duplicate }, 'concurrentCreate')]);
        assert.deepEqual(results.map(item => item.status).sort(), [201, 409]);
      }
    }
    async function newSession(slot) {
      const { username } = slot.credential;
      const loginStart = performance.now();
      const login = await post('login', JSON.stringify({ identifier: username, password: ' phase33 isolated benchmark ' }),
        { 'Content-Type': 'application/json' });
      assert.equal(login.status, 200);
      loginLatency.add(performance.now() - loginStart);
      return (await login.json()).accessToken;
    }
    async function logout(slot, same = false) {
      const old = slot.client;
      const { username, token } = slot.credential;
      const replacement = await newSession(slot);
      old.intentionalClose = true;
      const started = performance.now();
      old.socket.on('message', raw => {
        try {
          if (JSON.parse(raw.toString()).type === 'auth_revoked') noticeLatency.add(performance.now() - started);
        } catch {}
      });
      const closed = timedClose(old);
      const result = await post('logout', undefined, { Authorization: `Bearer ${token}` });
      assert.equal(result.status, 204);
      const { authControllers } = await worker.request('resources');
      logoutCleanup.add(performance.now() - started);
      assert.equal(authControllers, slots.length - 1);
      await closed;
      slot.credential = { token: replacement, username, characterId: slot.credential.characterId };
      await reconnect(slot);
      if (same) confirmRejoin(old, slot, true, started);
      else assert.notEqual(old.id, slot.client.id);
    }
    async function external(slot, same = false) {
      const old = slot.client;
      old.intentionalClose = true;
      const closed = timedClose(old);
      await db.query('UPDATE auth_sessions SET revoked_at=clock_timestamp() WHERE id=$1', [slot.credential.sessionId]);
      const began = performance.now();
      await closed;
      revocationLatency.add(performance.now() - began);
      if (same) {
        const token = await newSession(slot);
        slot.credential = { token, username: slot.credential.username, characterId: slot.credential.characterId };
        const started = performance.now();
        await reconnect(slot);
        confirmRejoin(old, slot, true, started);
      }
    }

    let databaseFault;
    if (scenario === 'stagger') await renew(slots, 37, true);
    else if (scenario === 'simultaneous') await renew(slots);
    else if (scenario === 'characters') {
      await characterWrites(slots.slice(0, 8));
      await Promise.all([characterReads(slots), renew(slots, 30, true)]);
    }
    else if (scenario === 'reconnect') await reconnectGroup(slots.slice(0, Math.ceil(slots.length / 4)));
    else if (scenario === 'logout') {
      await logout(slots[0]);
      await external(slots[1]);
    } else if (scenario === 'saturation') {
      const holding = worker.request('hold-db');
      await delay(125);
      if (restrictedFixture) {
        const denied = await post('refresh', undefined, { Cookie: slots[0].credential.cookie });
        assert.equal(denied.status, 503);
        const { error } = await denied.json();
        assert.equal(error, 'DB_BUSY');
        errors[error] = (errors[error] ?? 0) + 1;
      }
      await Promise.all([renew(slots.slice(0, 4)), characterReads(slots.slice(0, 4), true)]);
      databaseFault = await holding;
      if (restrictedFixture) {
        await renew(slots.slice(0, 4), 50, true);
        const cohort = slots.slice(0, 8);
        const requests = [...cohort, ...cohort];
        await Promise.all(requests.map(async ({ credential }, index) => {
          if (staggerLogin) await delay(index * 3);
          const started = performance.now();
          const response = await post('login', JSON.stringify({ identifier: credential.username, password: credential.fixturePassword }),
            { 'Content-Type': 'application/json' });
          loginLatency.add(performance.now() - started);
          if (response.ok) {
            await response.body.cancel();
            loginPressure.accepted = (loginPressure.accepted ?? 0) + 1;
          } else {
            const { error } = await response.json();
            assert.equal(response.status, 503);
            assert.equal(error, 'AUTH_HASH_BUSY');
            assert(Number(response.headers.get('retry-after')) > 0);
            loginPressure.hashBusy = (loginPressure.hashBusy ?? 0) + 1;
          }
        }));
      }
    } else if (scenario === 'ws-outage') {
      for (const { client } of slots) client.intentionalClose = true;
      await worker.request('cut-db');
      const started = performance.now();
      await Promise.all(slots.map(async ({ client }) => {
        await timedClose(client);
        revocationLatency.add(performance.now() - started);
      }));
    } else if (scenario === 'resume-capacity') {
      await delay(1200);
      await retainedGroup(slots, 300, true);
      await retainedGroup(slots, 9500, false);
    } else if (scenario === 'resume-mixed') {
      await delay(1500);
      const group = slots.slice(0, Math.min(4, slots.length - 2));
      await retainedGroup(group, 900, true, 4);
      await Promise.all([renew(slots.slice(4), 50), retainedGroup(group, 450, true, 2)]);
      await logout(slots.at(-2), true);
      await external(slots.at(-1), true);
      const holding = worker.request('hold-db');
      await delay(125);
      await characterReads(slots.slice(0, 4), true);
      databaseFault = await holding;
      await retainedGroup(group, 350, true, 2);
    } else if (scenario === 'finalization-churn') {
      await delay(1500);
      const group = slots.slice(0, Math.min(8, slots.length / 2));
      await Promise.all([renew(slots.slice(group.length), 65), retainedGroup(group, 3500, false)]);
      await renew(group, 65);
      await delay(8000);
      await worker.request('save-fault');
      const holding = delay(950).then(() => worker.request('hold-db'));
      await retainedGroup(slots, 8000, false, 4);
      databaseFault = await holding;
    } else if (scenario === 'resume-soak') {
      for (let round = 0; round < 8; round++) {
        await delay(round === 0 ? 25_000 : 30_000);
        const group = slots.slice(round * 4, round * 4 + 4);
        await renew(group, 42);
        await Promise.all([renew(slots.filter(slot => !group.includes(slot)), 42), characterReads(slots), retainedGroup(group, 1100, true)]);
        if (round === 2) await logout(slots.at(-2), true);
        if (round === 4) await external(slots.at(-1), true);
      }
    } else if (scenario === 'resume-extended') {
      const start = performance.now();
      for (let round = 0; round < 29; round++) {
        await delay(Math.max(0, start + 12_000 + round * 60_000 - performance.now()));
        const offset = round * 4 % slots.length;
        const group = slots.slice(offset, offset + 4);
        await renew(group, 50, restrictedFixture);
        const expires = round % 4 === 3;
        await Promise.all([
          renew(slots.filter(slot => !group.includes(slot)), 50, restrictedFixture), characterReads(slots),
          retainedGroup(group, expires ? 32_000 : 1100, !expires),
        ]);
      }
      // The last choreographed round renews at 1692s. Use the following
      // 60-second slot for renewal only so all credentials cover shutdown.
      await delay(Math.max(0, start + (EXTENDED_SOAK_SECONDS - 48) * 1000 - performance.now()));
      await renew(slots, 50, restrictedFixture);
    } else if (scenario === 'resume-normal' && restrictedFixture) {
      await delay(12_000);
      await Promise.all([renew(slots, 50, true), characterReads(slots)]);
      await retainedGroup(slots.slice(0, 4), 1100, true);
    } else if (scenario === 'persist-stress') {
      await delay(2500);
      await worker.request('save-fault');
      await delay(4000);
      await worker.request('hold-db');
      await Promise.all([renew(slots.slice(0, 8), 60), characterReads(slots.slice(0, 8))]);
      await reconnectGroup(slots.slice(0, 4));
    } else if (scenario === 'persist-soak') {
      for (let round = 0; round < 8; round++) {
        await delay(round === 0 ? 27_000 : 31_000);
        await Promise.all([renew(slots, 40), characterReads(slots)]);
        if (round % 2 === 0) await reconnectGroup(slots.slice(round, round + 4));
      }
    } else if (scenario === 'soak') {
      if (selection === 'character-soak') await characterWrites(slots.slice(0, 8));
      for (let round = 0; round < 8; round++) {
        await delay(round === 0 ? 22_000 : 27_000);
        await Promise.all([renew(slots, 70), selection === 'character-soak' ? characterReads(slots) : undefined]);
        if (round === 2 || round === 5) await logout(slots[round]);
        if (round === 4) await reconnectGroup(slots.slice(0, 8));
      }
    }
    return {
      renewed, errors, databaseFault, resumed, fresh, peakRetained, renewMs: renewLatency.summary(),
      reconnectMs: reconnectLatency.summary(), resumeMs: resumeLatency.summary(),
      revocationMs: revocationLatency.summary(), logoutNoticeMs: noticeLatency.summary(), logoutCleanupMs: logoutCleanup.summary(),
      httpLoginMs: loginLatency.summary(),
      characterMs: Object.fromEntries(Object.entries(characterMs).map(([name, samples]) => [name, samples.summary()])),
      characterStatuses, loginPressure,
    };
  };
}

function gates(result) {
  const server = result.server;
  const full = server.samples.fullTickMs;
  const auth = result.client;
  const autosave = result.config.auth?.autosave;
  const normalSaves = autosave && autosave.stagger !== false;
  const retained = result.config.auth?.retention;
  const scenario = result.config.auth?.scenario;
  const exercised = ['resume-capacity', 'resume-mixed', 'resume-soak', 'resume-extended'].includes(scenario);
  return {
    tick: server.actualTickHz >= 59 && server.actualTickHz <= 61,
    snapshot: result.derived.snapshotHz >= 19 && result.derived.snapshotHz <= 21,
    tickP95: full.p95 < 10, tickP99: full.p99 < 16.67,
    overruns: server.counters.tickOverruns / server.actualTicks <= 0.001,
    healthyGap: result.cohorts.healthy.snapshotIntervalMs.p99 < 100,
    healthySockets: result.cohorts.healthy.unexpectedCloses === 0,
    ...(result.checkpointVerification ? { checkpointVerification: result.checkpointVerification.mismatches === 0 &&
      result.checkpointVerification.checked === result.config.clientCount } : {}),
    ...(finalization && result.config.traffic === 'pvp' && result.config.scenario === 'pvp' && result.config.clientCount === 64
      ? { pvp64Payload: result.derived.serverSnapshotBytesPerSecond / 2 ** 20 <= 11.96 * 1.1 } : {}),
    cleanup: result.cleanup.ok,
    ...(restrictedFixture && scenario === 'saturation' ? {
      admittedHashBounds: server.authentication.hashUsage.peakActive <= 2 && server.authentication.hashUsage.peakQueue <= 8 &&
        server.authentication.hashUsage.active === 0 && server.authentication.hashUsage.queued === 0,
      recoveredRefresh: result.exerciseResult.errors.DB_BUSY === 1 && result.exerciseResult.renewed >= 4,
    } : {}),
    ...(finalization ? { resourceBounds: server.timeline.every(point => point.players <= 64 && point.sessionCount <= 64 &&
      point.activeConnections <= 72 && point.database.connections <= dbConfig.max &&
      point.database.admitted <= dbConfig.max + dbConfig.queueMax && point.authJobs <= 4) } : {}),
    ...(retained ? {
      entityBounds: server.timeline.every(point => point.players <= 64 && point.activeConnections <= 72 &&
        point.sessionCount <= 64 && point.authControllers + point.retainedEntities <= point.players),
      expiryPrecision: (server.samples.retentionExpiryLagMs?.max ?? 0) <= 100,
    } : {}),
    ...(exercised || (scenario === 'resume-normal' && restrictedFixture) ? {
      resumeLatency: result.exerciseResult.resumeMs.p95 <= 350,
      resumeSync: server.samples.resumeSyncMs?.p95 <= 350,
      sameEntity: result.exerciseResult.resumed > 0 && server.counters.resumeCompleted === result.exerciseResult.resumed,
    } : {}),
    ...(autosave ? {
      saveCompleted: scenario === 'persist-idle' ? server.counters.saveCompleted === 0 : server.counters.saveCompleted > 0,
      saveBounds: server.timeline.every(point => point.persistenceActive <= 2 && point.persistenceQueue <= 64 &&
        point.persistenceFinalizing + point.persistenceOwners <= 64) && (server.samples.saveQueueDepth?.max ?? 0) <= 64,
      saveIntegrity: server.counters.saveConflicts === 0 && server.counters.saveUncertain === 0,
    } : {}),
    ...(normalSaves && !['finalization-churn', 'persist-idle'].includes(scenario) ? {
      saveLatency: server.samples.saveDurationMs?.p95 <= 250,
      saveQueueWait: server.samples.saveQueueWaitMs?.p95 <= 750,
      unsavedAge: server.samples.saveUnsavedAgeMs?.max <= 35_000,
      saveFailures: server.counters.saveFailed === 0,
    } : {}),
    ...(finalization ? (() => {
      const end = result.cleanup.afterShutdown;
      const during = server.samples;
      const drain = end.finalization.samples;
      const shutdown = end.shutdownPersistence;
      const outage = result.config.auth.scenario === 'finalization-outage';
      return {
        shutdownDeadline: end.shutdownMs <= (outage ? 10_250 : 10_000),
        shutdownSaveCompleteness: outage ? shutdown.dirty > 0 && shutdown.unresolved === shutdown.dirty :
          shutdown.confirmed + shutdown.equivalent === shutdown.dirty && shutdown.unresolved === 0,
        finalExecution: outage || [during, drain].every(samples => (samples.finalSaveDurationMs?.p95 ?? 0) <= 250),
        finalDuration: outage || [during, drain].every(samples =>
          (samples.finalizationMs?.p95 ?? 0) <= 4000 && (samples.finalizationMs?.max ?? 0) < 10_000),
      };
    })() : {}),
    ...(result.config.auth ? {
      auth: auth.authHandshakeMs.p95 <= 250, initial: auth.authInitialMs.p95 <= 350,
    } : {}),
  };
}

try {
  const { rows: [target] } = await admin.query('SELECT current_database() AS name');
  assert.equal(target.name, new URL(dbConfig.connectionString).pathname.slice(1));
  if (schema) await admin.query(`CREATE SCHEMA ${schemaIdentifier(schema)}`);
  try {
    if (schema) await migrate(db);
    const counts = countsOverride ?? (['smoke', 'persistence-smoke', 'resume-smoke'].includes(selection) ? [8] :
      ['soak', 'compare', 'character-soak', 'character-compare', 'character-repeat', 'persistence-soak', 'persistence-stress',
        'resume-soak', 'finalization-soak', 'finalization-extended', 'finalization-profile', 'finalization-save-stress']
        .includes(selection) ? [64] : selection === 'finalization-ordinary' || selection === 'finalization-matrix' ? [8, 32, 64] : [8, 64]);
    for (const count of counts) {
      const repetitions = repeatOverride ?? (['compare', 'character-compare', 'finalization-ordinary'].includes(selection) ||
        (['persistence-compare', 'resume-compare'].includes(selection) && count === 64) ? 3 : 1);
      for (let repeat = 1; repeat <= repetitions; repeat++) {
        for (const scenario of requestedScenarios) {
          const name = `${scenario}-${count}-${repeat}`;
          console.log(name);
          try {
            const traffic = scenario === 'persist-movement' ? 'movement' : scenario === 'persist-idle' ? 'idle' : 'pvp';
            const result = await runBenchmark({
              mode: 'PVP', scenario: ['slow', 'resume-slow'].includes(scenario) ? 'slow' : traffic, traffic, instrumentation: 'on',
              clientCount: count, format: 'compact', seed: 33, warmup: 2,
              duration: scenario === 'resume-extended' ? EXTENDED_SOAK_SECONDS : ['soak', 'persist-soak', 'resume-soak'].includes(scenario) ? 300 :
                ['compare', 'character-compare', 'character-repeat', 'persistence-compare', 'resume-compare',
                  'finalization', 'finalization-churn', 'finalization-ordinary', 'finalization-profile', 'finalization-matrix',
                  'finalization-save-stress'].includes(selection) ? 60 :
                ['resume-capacity', 'resume-mixed', 'resume-slow'].includes(scenario) ? 24 :
                selection === 'persistence-smoke' ? 36 : scenario === 'persist-stress' ? 20 :
                scenario === 'ws-outage' || scenario === 'characters' ? 12 : 8,
              cooldown: 0.5, environment: environment(), slowClients: ['slow', 'resume-slow'].includes(scenario) ? 1 : 0,
              slowStart: 1, slowPause: 4, slowReconnect: scenario === 'resume-slow',
              serverRoot: scenario === 'baseline' ? baselineRoot : undefined,
              auth: scenario === 'guest' ? undefined : { gameplay: true, schema, origin, scenario,
                restrictedFixture, proxy: !!proxyOrigin,
                staggeredLogin: scenario === 'saturation' && staggerLogin,
                collectFinalization: finalization,
                verifyCheckpoints: finalization,
                persistenceTrace,
                collectGc: finalization,
                cpuProfile: selection === 'finalization-profile',
                initialTtlMs: selection === 'finalization-matrix' && scenario === 'resume-mixed' ? mixedFixtureTtlMs : undefined,
                retention: scenario === 'finalization-churn' ? { graceMs: 1200, hardLimitMs: 2000, quietMs: 500 } :
                  scenario === 'resume-capacity' ? { graceMs: 5000, hardLimitMs: 9000, quietMs: 1000 } :
                  scenario.startsWith('resume-') && scenario !== 'resume-control' ? {} : undefined,
                autosave: scenario === 'finalization-outage' ? { intervalMs: 1200 } :
                  scenario === 'persist-600' ? { intervalMs: 600 } :
                  scenario === 'persist-2400' ? { intervalMs: 2400 } :
                  scenario === 'persist-stress' ? { intervalMs: 500, stagger: false } :
                  (finalization || ['persist-normal', 'persist-soak', 'resume-control', 'resume-normal', 'resume-soak'].includes(scenario))
                    ? { intervalMs: 30_000 } : undefined },
            }, undefined, workload(scenario));
            const checkpoints = result.cleanup.afterShutdown.checkpoints;
            if (checkpoints) {
              delete result.cleanup.afterShutdown.checkpoints;
              const { rows } = await db.query('SELECT id, saved_x, saved_y, version FROM characters WHERE id = ANY($1::uuid[])',
                [checkpoints.map(row => row.id)]);
              const byId = new Map(rows.map(row => [row.id, row]));
              result.checkpointVerification = {
                checked: checkpoints.length,
                mismatches: checkpoints.filter(checkpoint => {
                  const row = byId.get(checkpoint.id);
                  return row?.version !== checkpoint.version || row.saved_x !== checkpoint.x || row.saved_y !== checkpoint.y;
                }).length,
              };
            }
            const checks = gates(result);
            await writeFile(join(output, name + '.json'), JSON.stringify({ ...result, gates: checks }, null, 2), { flag: 'wx' });
            const missed = Object.keys(checks).filter(key => !checks[key]);
            if (missed.length) {
              console.error(`${name} missed gates: ${missed.join(', ')}`);
              process.exitCode = 1;
            }
          } catch (error) {
            await writeFile(join(output, name + '.failure.json'), JSON.stringify({ error: error.message }, null, 2), { flag: 'wx' });
            console.error(name + ' failed: ' + error.message);
            process.exitCode = 1;
          }
        }
      }
    }
  } finally {
    await db.close();
    if (schema) await admin.query(`DROP SCHEMA ${schemaIdentifier(schema)} CASCADE`);
  }
} finally {
  await db.close();
  await admin.close();
}
