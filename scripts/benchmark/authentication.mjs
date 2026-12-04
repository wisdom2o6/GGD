import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { environment, runBenchmark } from './run.mjs';
import { readDatabaseConfig } from '../../src/server/db/config.ts';
import { createDatabase, schemaIdentifier } from '../../src/server/db/database.ts';
import { migrate } from '../../src/server/db/migrations.ts';
import { PasswordService } from '../../src/server/auth/password.ts';
import { Samples } from '../../src/server/metrics/ServerMetrics.ts';

const scenarios = ['idle', 'ordinary', 'failures', 'rotation', 'outage', 'saturation'];
const origin = 'http://127.0.0.1:5173';
const password = ' phase 3.2 benchmark 🦊 ';
const [outputDirectory, onlyScenario, onlyCount] = process.argv.slice(2);
assert(!onlyScenario || scenarios.includes(onlyScenario), 'Unknown authentication workload');
assert(!onlyCount || ['8', '64'].includes(onlyCount), 'Expected 8 or 64 WebSocket clients');
const output = resolve(outputDirectory ?? 'benchmarks/results/phase32');
const databaseConfig = readDatabaseConfig(process.env, true);
const schema = `ggd_bench_${randomUUID().replaceAll('-', '')}`;
const admin = createDatabase(databaseConfig);
const database = createDatabase(databaseConfig, schema);
await mkdir(output, { recursive: true });

async function hashBench(memoryCost, timeCost) {
  const hashes = new Samples();
  const verifies = new Samples();
  let sample = hashes;
  const service = new PasswordService({
    memoryCost, timeCost, parallelism: 1, hashConcurrency: 2, hashQueueMax: 8,
  }, ms => sample.add(ms));
  const encoded = await service.hash(password);
  for (let i = 0; i < 12; i++) await Promise.all([service.hash(password), service.hash(password)]);
  sample = verifies;
  for (let i = 0; i < 12; i++) {
    assert((await Promise.all([service.verify(encoded, password), service.verify(encoded, password)])).every(Boolean));
  }
  return { memoryCost, timeCost, parallelism: 1, hash: hashes.summary(), verify: verifies.summary() };
}

function exercise(scenario, run) {
  return async port => {
    async function post(path, data, cookie) {
      const headers = { Origin: origin };
      if (data) headers['Content-Type'] = 'application/json';
      if (cookie) headers.Cookie = cookie;
      const response = await fetch(`http://127.0.0.1:${port}/api/auth/${path}`, {
        method: 'POST', headers, body: data && JSON.stringify(data), signal: AbortSignal.timeout(4000),
      });
      await response.arrayBuffer();
      return { status: response.status, cookie: response.headers.get('set-cookie')?.split(';')[0] };
    }
    const login = (identifier, value = password) => post('login', { identifier, password: value });
    async function register(username) {
      const created = await post('register', {
        username, email: `${username}@example.test`, password, confirmPassword: password,
      });
      assert.equal(created.status, 201);
    }
    if (scenario === 'ordinary') {
      for (let i = 0; i < 5; i++) {
        const username = `ordinary_${run}_${i}`;
        await register(username);
        assert.equal((await login(username)).status, 200);
        await delay(650);
      }
    } else if (scenario === 'failures') {
      for (let batch = 0; batch < 6; batch++) {
        const results = await Promise.all(Array.from({ length: 4 }, (_, i) => login(`unknown_${batch}_${i}`)));
        assert(results.every(result => result.status === 401));
        await delay(700);
      }
    } else if (scenario === 'rotation') {
      const name = `rotation_${run}`;
      await register(name);
      let { cookie } = await login(name);
      assert(cookie);
      for (let i = 0; i < 20; i++) {
        const result = await post('refresh', undefined, cookie);
        assert.equal(result.status, 200);
        assert(result.cookie && result.cookie !== cookie);
        cookie = result.cookie;
        await delay(200);
      }
    } else if (scenario === 'outage') {
      for (let i = 0; i < 6; i++) {
        assert.equal((await login(`unavailable_${i}`)).status, 503);
        await delay(700);
      }
    } else if (scenario === 'saturation') {
      const results = await Promise.all(Array.from({ length: 24 }, (_, i) => login(`saturated_${i}`)));
      assert(results.every(result => result.status === 401 || result.status === 503));
      assert(results.some(result => result.status === 503), 'Expected bounded workload rejection');
    }
  };
}

try {
  const { rows: [target] } = await admin.query('SELECT current_database() AS name');
  assert.equal(target.name, new URL(databaseConfig.connectionString).pathname.slice(1));
  await admin.query(`CREATE SCHEMA ${schemaIdentifier(schema)}`);
  try {
    await migrate(database);
    const host = environment();
    const hash = [await hashBench(19456, 2), await hashBench(65536, 3)];
    await writeFile(join(output, 'hash.json'), JSON.stringify({ host, hash }, null, 2));
    for (const clientCount of onlyCount ? [Number(onlyCount)] : [8, 64]) {
      for (const scenario of onlyScenario ? [onlyScenario] : scenarios) {
        console.log(`${scenario} · ${clientCount} WebSocket clients`);
        const result = await runBenchmark({
          mode: 'PVE', scenario: 'pve', instrumentation: 'on', clientCount,
          seed: 32, warmup: 2, duration: 8, cooldown: 1, environment: host,
          auth: { schema, scenario, origin },
        }, undefined, exercise(scenario, clientCount));
        assert(result.cleanup.ok);
        await writeFile(join(output, `${scenario}-${clientCount}.json`), JSON.stringify(result, null, 2));
      }
    }
  } finally {
    await database.close();
    await admin.query(`DROP SCHEMA ${schemaIdentifier(schema)} CASCADE`);
  }
} finally {
  await database.close();
  await admin.close();
}
