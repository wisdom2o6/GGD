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

const [outputDir, selection = 'matrix'] = process.argv.slice(2);
assert(['matrix', 'soak', 'compare', 'smoke'].includes(selection));
const output = resolve(outputDir ?? `benchmarks/results/phase33/${selection}`);
const origin = 'http://127.0.0.1:5173';
const matrix = ['guest', 'ordinary', 'stagger', 'simultaneous', 'reconnect', 'logout', 'saturation', 'ws-outage', 'slow'];
const scenarios = selection === 'matrix' ? matrix : selection === 'compare' ? ['guest', 'ordinary'] :
  selection === 'smoke' ? ['guest', 'ordinary', 'simultaneous'] : ['soak'];
const dbConfig = readDatabaseConfig(process.env, true);
const schema = `ggd_ws_bench_${randomUUID().replaceAll('-', '')}`;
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
    const revocationLatency = new Samples();
    const noticeLatency = new Samples();
    const loginLatency = new Samples();
    const logoutCleanup = new Samples();
    const errors = {};
    let renewed = 0;
    async function post(path, body, headers = {}) {
      return fetch(`http://127.0.0.1:${port}/api/auth/${path}`, {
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
    async function logout(slot) {
      const old = slot.client;
      const { username, token } = slot.credential;
      const loginStart = performance.now();
      const login = await post('login', JSON.stringify({ identifier: username, password: ' phase33 isolated benchmark ' }),
        { 'Content-Type': 'application/json' });
      assert.equal(login.status, 200);
      loginLatency.add(performance.now() - loginStart);
      const replacement = (await login.json()).accessToken;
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
      slot.credential = { token: replacement, username };
      await reconnect(slot);
      assert.notEqual(old.id, slot.client.id);
    }
    async function external(slot) {
      const old = slot.client;
      old.intentionalClose = true;
      const closed = timedClose(old);
      await db.query('UPDATE auth_sessions SET revoked_at=clock_timestamp() WHERE id=$1', [slot.credential.sessionId]);
      const began = performance.now();
      await closed;
      revocationLatency.add(performance.now() - began);
    }

    let databaseFault;
    if (scenario === 'stagger') await renew(slots, 37, true);
    else if (scenario === 'simultaneous') await renew(slots);
    else if (scenario === 'reconnect') await reconnectGroup(slots.slice(0, Math.ceil(slots.length / 4)));
    else if (scenario === 'logout') {
      await logout(slots[0]);
      await external(slots[1]);
    } else if (scenario === 'saturation') {
      const holding = worker.request('hold-db');
      await delay(125);
      await renew(slots.slice(0, 4));
      databaseFault = await holding;
    } else if (scenario === 'ws-outage') {
      for (const { client } of slots) client.intentionalClose = true;
      await worker.request('cut-db');
      const started = performance.now();
      await Promise.all(slots.map(async ({ client }) => {
        await timedClose(client);
        revocationLatency.add(performance.now() - started);
      }));
    } else if (scenario === 'soak') {
      for (let round = 0; round < 8; round++) {
        await delay(round === 0 ? 22_000 : 27_000);
        await renew(slots, 70);
        if (round === 2 || round === 5) await logout(slots[round]);
        if (round === 4) await reconnectGroup(slots.slice(0, 8));
      }
    }
    return {
      renewed, errors, databaseFault, renewMs: renewLatency.summary(), reconnectMs: reconnectLatency.summary(),
      revocationMs: revocationLatency.summary(), logoutNoticeMs: noticeLatency.summary(), logoutCleanupMs: logoutCleanup.summary(),
      httpLoginMs: loginLatency.summary(),
    };
  };
}

function gates(result) {
  const server = result.server;
  const full = server.samples.fullTickMs;
  const auth = result.client;
  return {
    tick: server.actualTickHz >= 59 && server.actualTickHz <= 61,
    snapshot: result.derived.snapshotHz >= 19 && result.derived.snapshotHz <= 21,
    tickP95: full.p95 < 10, tickP99: full.p99 < 16.67,
    overruns: server.counters.tickOverruns / server.actualTicks <= 0.001,
    healthyGap: result.cohorts.healthy.snapshotIntervalMs.p99 < 100,
    healthySockets: result.cohorts.healthy.unexpectedCloses === 0,
    cleanup: result.cleanup.ok,
    ...(result.config.auth ? {
      auth: auth.authHandshakeMs.p95 <= 250, initial: auth.authInitialMs.p95 <= 350,
    } : {}),
  };
}

try {
  const { rows: [target] } = await admin.query('SELECT current_database() AS name');
  assert.equal(target.name, new URL(dbConfig.connectionString).pathname.slice(1));
  await admin.query(`CREATE SCHEMA ${schemaIdentifier(schema)}`);
  try {
    await migrate(db);
    const counts = selection === 'smoke' ? [8] : selection === 'soak' || selection === 'compare' ? [64] : [8, 64];
    for (const count of counts) {
      for (let repeat = 1; repeat <= (selection === 'compare' ? 3 : 1); repeat++) {
        for (const scenario of scenarios) {
          const name = `${scenario}-${count}-${repeat}`;
          console.log(name);
          try {
            const result = await runBenchmark({
              mode: 'PVP', scenario: scenario === 'slow' ? 'slow' : 'pvp', traffic: 'pvp', instrumentation: 'on',
              clientCount: count, format: 'compact', seed: 33, warmup: 2,
              duration: selection === 'soak' ? 300 : selection === 'compare' ? 60 : scenario === 'ws-outage' ? 12 : 8,
              cooldown: 0.5, environment: environment(), slowClients: scenario === 'slow' ? 1 : 0, slowStart: 1, slowPause: 4,
              auth: scenario === 'guest' ? undefined : { gameplay: true, schema, origin, scenario },
            }, undefined, workload(scenario));
            await writeFile(join(output, name + '.json'), JSON.stringify({ ...result, gates: gates(result) }, null, 2));
          } catch (error) {
            await writeFile(join(output, name + '.failure.json'), JSON.stringify({ error: error.message }, null, 2));
            console.error(name + ' failed: ' + error.message);
            process.exitCode = 1;
          }
        }
      }
    }
  } finally {
    await db.close();
    await admin.query(`DROP SCHEMA ${schemaIdentifier(schema)} CASCADE`);
  }
} finally {
  await db.close();
  await admin.close();
}
