import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { cp, mkdtempDisposable, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { WORLD_SIZE } from '../../src/shared/config.ts';
import { readDatabaseConfig } from '../../src/server/db/config.ts';
import { createDatabase, schemaIdentifier } from '../../src/server/db/database.ts';
import { migrate } from '../../src/server/db/migrations.ts';
import {
  createAccountRepository, createAuthSessionRepository, createCatalogRepository, createCharacterRepository,
} from '../../src/server/db/repositories.ts';

const files = [
  '001_accounts.sql', '002_catalogs.sql', '003_auth_sessions.sql',
  '004_characters.sql', '005_character_stats.sql', '006_reference_catalogs.sql', '007_rpg_world.sql', '008_character_quests.sql',
  '009_inventory_loot.sql', '010_class_weapons.sql', '011_world_regions.sql',
];
const migrationDir = new URL('../../db/migrations/', import.meta.url);
const guardedUrl = 'postgresql://test:example@127.0.0.1/ggd_test';

test('configuration fails closed and bounds settings without disclosing the supplied URL', () => {
  assert.throws(() => readDatabaseConfig({}), /DATABASE_URL/);
  assert.throws(() => readDatabaseConfig({ DATABASE_URL: guardedUrl }, true), /TEST_DATABASE_URL/);
  assert.throws(() => readDatabaseConfig({
    TEST_DATABASE_URL: guardedUrl, DATABASE_URL: 'postgresql://other@localhost/ggd_test',
  }, true), /distinct names/);
  assert.throws(() => readDatabaseConfig({ TEST_DATABASE_URL: 'postgresql://test@localhost/live' }, true), /local ggd_/);
  assert.throws(() => readDatabaseConfig({ TEST_DATABASE_URL: 'postgresql://test@192.0.2.18/ggd_test' }, true), /local ggd_/);
  assert.throws(() => readDatabaseConfig({ DATABASE_URL: guardedUrl, DB_POOL_MAX: '99' }), /DB_POOL_MAX/);
  assert.throws(() => readDatabaseConfig({ DATABASE_URL: guardedUrl + '?password=private-example' }),
    error => error instanceof Error && !error.message.includes('private-example'));
  assert.equal(readDatabaseConfig({ TEST_DATABASE_URL: guardedUrl }, true).max, 4);
});

test('PostgreSQL foundation in disposable schemas', async t => {
  const config = readDatabaseConfig(process.env, true);
  const admin = createDatabase(config);
  const cleanups: Array<() => Promise<void>> = [];
  t.after(async () => {
    try {
      for (const cleanup of cleanups.reverse()) await cleanup();
    } finally {
      await admin.close();
    }
  });
  const { rows: [server] } = await admin.query<{ db: string; version: string; encoding: string }>(
    "SELECT current_database() AS db, current_setting('server_version') AS version, current_setting('server_encoding') AS encoding",
  );
  assert.equal(server.db, new URL(config.connectionString).pathname.slice(1));
  assert.equal(server.encoding, 'UTF8');
  t.diagnostic(`PostgreSQL ${server.version}`);

  async function isolated() {
    const schema = `ggd_it_${randomUUID().replaceAll('-', '')}`;
    const quoted = schemaIdentifier(schema);
    await admin.query(`CREATE SCHEMA ${quoted}`);
    const database = createDatabase(config, schema);
    cleanups.push(async () => {
      try { await database.close(); } finally { await admin.query(`DROP SCHEMA ${quoted} CASCADE`); }
    });
    return { schema, database };
  }

  const { schema, database } = await isolated();
  await t.test('fresh, status and repeat migrations, source schema, indexes and catalog stability', async () => {
    assert.deepEqual(await migrate(database, { statusOnly: true }), { applied: [], pending: files });
    assert.deepEqual((await migrate(database)).newlyApplied, files);
    assert.deepEqual((await migrate(database)).newlyApplied, []);
    assert.deepEqual((await migrate(database, { statusOnly: true })).applied, files);

    const { rows: columns } = await database.query<{
      table_name: string; column_name: string; data_type: string; is_nullable: string; column_default: string | null;
      character_maximum_length: number | null; numeric_precision: number | null; numeric_scale: number | null;
    }>(`
      SELECT table_name, column_name, data_type, is_nullable, column_default,
        character_maximum_length, numeric_precision, numeric_scale
      FROM information_schema.columns WHERE table_schema = $1 AND table_name NOT IN ('schema_migrations', 'character_experience_rewards', 'character_quests', 'item_definitions',
        'inventory_items', 'character_wallets', 'character_loot_drops', 'character_inventory_operations')
      ORDER BY table_name, ordinal_position`, [schema]);
    const dictionary = (await readFile(new URL('../../docs/design/ACADEMIC_SOURCE_REFERENCE.md', import.meta.url), 'utf8'))
      .replaceAll('\r\n', '\n');
    const business = [
      'accounts', 'auth_sessions', 'character_classes', 'character_stats', 'characters', 'maps', 'realms',
    ];
    assert.deepEqual([...new Set(columns.map(column => column.table_name))], business);
    const expected = business.flatMap(table => {
      const section = dictionary.split(`### ${table}\n`)[1]?.split('\n### ')[0];
      assert.ok(section);
      return section.split('\n').filter(line => line.startsWith('| ')).slice(2)
        .map(line => ({ table, fields: line.split('|').slice(1, 4).map(field => field.trim()) }));
    });
    assert.equal(expected.length, 51); // The seven source tables include both characters timestamps.
    assert.equal(columns.length, expected.length);
    const types: Record<string, string> = { UUID: 'uuid', VARCHAR: 'character varying', TEXT: 'text',
      TIMESTAMPTZ: 'timestamp with time zone', INTEGER: 'integer', BIGINT: 'bigint',
      'DOUBLE PRECISION': 'double precision', NUMERIC: 'numeric', BOOLEAN: 'boolean' };
    for (const { table, fields: [name, type, constraint] } of expected) {
      const col = columns.find(column => column.table_name === table && column.column_name === name);
      assert.ok(col, `${table}.${name}`);
      assert.equal(col.data_type, types[type.split('(')[0]], `${table}.${name}`);
      const args = type.match(/\((\d+)(?:,(\d+))?\)/);
      if (args?.[2]) assert.deepEqual([col.numeric_precision, col.numeric_scale], [+args[1], +args[2]]);
      else if (args) assert.equal(col.character_maximum_length, +args[1]);
      if (/\b(NN|PK)\b/.test(constraint)) assert.equal(col.is_nullable, 'NO');
      if (/DEFAULT/.test(constraint)) {
        const value = constraint.replace(/^.*DEFAULT /, '').split(',')[0];
        assert.ok(col.column_default?.toLowerCase().includes(value.toLowerCase()), `${table}.${name} default`);
      }
    }
    const { rows: indexes } = await database.query<{ indexname: string; indexdef: string }>(
      'SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = $1', [schema],
    );
    for (const name of ['auth_sessions_account_id_idx', 'characters_account_id_idx'])
      assert.match(indexes.find(index => index.indexname === name)?.indexdef ?? '', /\(account_id\)/);
    const { rows: foreign } = await database.query<{ src: string; dest: string; action: string }>(`
      SELECT conrelid::regclass::text AS src, confrelid::regclass::text AS dest, confdeltype AS action
      FROM pg_constraint WHERE contype = 'f' AND connamespace = $1::regnamespace ORDER BY src, dest`, [schema]);
    assert.deepEqual(foreign.map(row => [row.src, row.dest, row.action]), [
      ['auth_sessions', 'accounts', 'r'], ['character_experience_rewards', 'characters', 'c'],
      ['character_inventory_operations', 'characters', 'c'], ['character_loot_drops', 'character_experience_rewards', 'c'],
      ['character_loot_drops', 'characters', 'c'], ['character_loot_drops', 'item_definitions', 'a'],
      ['character_loot_drops', 'maps', 'r'], ['character_quests', 'characters', 'c'], ['character_stats', 'characters', 'r'],
      ['character_wallets', 'characters', 'c'],
      ['characters', 'accounts', 'r'], ['characters', 'character_classes', 'r'],
      ['characters', 'maps', 'r'], ['characters', 'realms', 'r'], ['inventory_items', 'characters', 'c'],
      ['inventory_items', 'item_definitions', 'a'], ['inventory_items', 'item_definitions', 'a'],
    ]);
    const catalog = createCatalogRepository(database);
    assert.deepEqual((await catalog.listClasses()).map(row => [row.id, row.name]),
      [[1, 'Kiếm Tu'], [2, 'Pháp Tu'], [3, 'Trận Sư']]);
    assert.deepEqual((await catalog.listRealms()).map(row => [row.rank_order, row.name, row.max_stage]),
      [[1, 'Luyện Khí', 9], [2, 'Trúc Cơ', 9], [3, 'Kim Đan', 9]]);
    const map = await catalog.findMapByCode('COMBAT_ARENA');
    assert.ok(map);
    assert.deepEqual([map.width, map.height], [WORLD_SIZE.width, WORLD_SIZE.height]);
    assert.equal((await catalog.findMapById(map.id))?.id, map.id);
    assert.equal((await catalog.findClassById(1))?.code, 'SWORD_CULTIVATOR');
    assert.equal((await catalog.findClassByCode('SPELL_CULTIVATOR'))?.id, 2);
    assert.equal((await catalog.findRealmById(3))?.code, 'GOLDEN_CORE');
    assert.equal((await catalog.findRealmByCode('QI_REFINING'))?.id, 1);
    await database.query("UPDATE character_classes SET description = 'custom' WHERE id = 1");
    assert.deepEqual((await migrate(database)).newlyApplied, []);
    assert.equal((await catalog.findClassById(1))?.description, 'custom');
  });

  await t.test('migration rollback, checksum drift and competing transaction lock', async () => {
    const scratch = await isolated();
    await using temp = await mkdtempDisposable(join(tmpdir(), 'ggd-db-migrations-'));
    await cp(migrationDir, temp.path, { recursive: true });
    await writeFile(join(temp.path, '012_invalid.sql'), 'CREATE TABLE partial(id int); SELECT missing_column;');
    await assert.rejects(migrate(scratch.database, { directory: temp.path }), { code: '42703' });
    const { rows } = await scratch.database.query(
      'SELECT table_name FROM information_schema.tables WHERE table_schema = $1', [scratch.schema],
    );
    assert.deepEqual(rows, []);
    await assert.rejects(migrate(database, { directory: temp.path }), { code: '42703' });
    assert.deepEqual((await migrate(database, { statusOnly: true })).applied, files);
    assert.deepEqual((await database.query("SELECT to_regclass('partial') AS partial")).rows, [{ partial: null }]);
    await writeFile(join(temp.path, files[0]), 'SELECT 1;');
    await assert.rejects(migrate(database, { directory: temp.path }), { code: 'MIGRATION_DRIFT' });
    await admin.transaction(async client => {
      await client.query('SELECT pg_advisory_xact_lock(1915724001, 31)');
      await assert.rejects(migrate(database), { code: 'MIGRATION_BUSY' });
    });
    assert.deepEqual((await migrate(database)).newlyApplied, []);
  });

  const accounts = createAccountRepository(database);
  const sessions = createAuthSessionRepository(database);
  const catalog = createCatalogRepository(database);
  const characters = createCharacterRepository(database);
  const account = await accounts.create({ username: 'Fixture', email: 'FIXTURE@example.invalid', passwordHash: 'fixture-hash' });
  const other = await accounts.create({ username: 'other', email: 'other@example.invalid', passwordHash: 'fixture-hash' });
  const map = await catalog.findMapByCode('COMBAT_ARENA');
  assert.ok(map);
  const fixture = {
    accountId: account.id, classId: 1, realmId: 1, mapId: map.id, name: 'Kiếm Thử', x: 100, y: 200,
    experience: '9007199254740993',
    stats: { base_hp: 10, base_mp: 0, base_defense: 0, base_attack: 1, move_speed: 5, critical_rate: '0.1250' },
  };

  await t.test('accounts and sessions enforce uniqueness, scope, timestamps and revocation', async () => {
    assert.equal((await accounts.findById(account.id))?.status, 'ACTIVE');
    assert.equal((await accounts.findByUsername('FIXTURE'))?.id, account.id);
    assert.equal((await accounts.findByEmail('Fixture@Example.Invalid'))?.id, account.id);
    assert.equal(await accounts.findByUsername("' OR true --"), null);
    await assert.rejects(accounts.create({ username: 'FIXTURE', email: 'new@example.invalid', passwordHash: 'x' }), { code: '23505' });
    await assert.rejects(accounts.create({ username: 'new', email: 'fixture@EXAMPLE.invalid', passwordHash: 'x' }), { code: '23505' });
    await assert.rejects(database.query('INSERT INTO accounts(id, email, password_hash) VALUES ($1,$2,$3)',
      [randomUUID(), 'missing@example.invalid', 'x']), { code: '23502' });
    const duplicates = await Promise.allSettled([1, 2].map(() =>
      accounts.create({ username: 'race', email: 'race@example.invalid', passwordHash: 'fixture-hash' })));
    assert.equal(duplicates.filter(result => result.status === 'fulfilled').length, 1);
    const rejected = duplicates.find(result => result.status === 'rejected');
    assert.equal(rejected?.reason.code, '23505');
    const expiresAt = new Date('2030-01-02T00:00:00Z');
    const session = await sessions.create({ accountId: account.id, expiresAt, refreshTokenHash: 'fixture-refresh' });
    assert.deepEqual(session.expires_at, expiresAt);
    assert.equal(session.revoked_at, null);
    assert.equal(await sessions.findById(session.id, other.id), null);
    assert.equal(await sessions.revoke(session.id, other.id), null);
    const revoked = await sessions.revoke(session.id, account.id);
    assert.ok(revoked?.revoked_at instanceof Date);
    assert.deepEqual((await sessions.revoke(session.id, account.id))?.revoked_at, revoked.revoked_at);
    await assert.rejects(sessions.create({ accountId: other.id, expiresAt, refreshTokenHash: 'fixture-refresh' }), { code: '23505' });
    await assert.rejects(sessions.create({ accountId: randomUUID(), expiresAt, refreshTokenHash: 'invalid-fk' }), { code: '23503' });
  });

  await t.test('scoped character projection, exact decimals and atomic stats/foreign keys', async () => {
    const { character, stats } = await characters.create(fixture);
    assert.equal(character.experience, fixture.experience);
    assert.equal(stats.critical_rate, '0.1250');
    assert.equal(stats.critical_damage, '1.500');
    assert.equal(character.version, 0);
    assert.deepEqual(await characters.load(character.id, account.id), { character, stats });
    assert.equal(await characters.load(character.id, other.id), null);
    assert.equal(await characters.findByOwner(character.id, other.id), null);
    assert.deepEqual(await characters.listByAccount(other.id), []);
    await assert.rejects(characters.create({ ...fixture, name: fixture.name.normalize('NFD'), accountId: other.id }),
      { code: '23505' });
    for (const override of [{ accountId: randomUUID() }, { classId: 999 }, { realmId: 999 }, { mapId: randomUUID() }]) {
      await assert.rejects(characters.create({ ...fixture, name: 'Sai FK', ...override }), { code: '23503' });
    }
    await assert.rejects(characters.create({ ...fixture, name: 'Sai tầng', stage: 10 }), { code: 'INVALID_REALM_STAGE' });
    await assert.rejects(async () => characters.create({ ...fixture, name: 'Sai tọa độ', x: NaN }), { code: 'INVALID_POSITION' });
    await assert.rejects(async () => characters.create({ ...fixture, stats: undefined! }), { code: 'STATS_REQUIRED' });
    await assert.rejects(characters.create({ ...fixture, name: 'Rollback', stats: { ...fixture.stats, base_hp: 0 } }),
      { code: '23514' });
    assert.deepEqual((await characters.listByAccount(account.id)).map(row => row.name), [fixture.name]);
    await assert.rejects(database.query('UPDATE characters SET saved_x = $1 WHERE id = $2', [Infinity, character.id]),
      { code: '23514' });
    const insertStats = 'INSERT INTO character_stats(character_id,base_hp,base_mp,base_attack,base_defense,move_speed) VALUES ($1,1,0,0,0,1)';
    await assert.rejects(database.query(insertStats, [randomUUID()]), { code: '23503' });
    await assert.rejects(database.query(insertStats, [character.id]), { code: '23505' });
  });

  await t.test('optimistic concurrency produces exactly one winner and conflicts never write', async () => {
    const { character } = await characters.create({ ...fixture, name: 'CAS' });
    const update = { id: character.id, accountId: account.id, expectedVersion: 0, x: 300, y: 400 };
    const first = await Promise.all([characters.updatePosition(update), characters.updatePosition({ ...update, x: 500 })]);
    assert.equal(first.filter(result => result.status === 'updated').length, 1);
    assert.ok(first.some(result => result.status === 'updated' && result.version === 1));
    assert.deepEqual(await characters.updatePosition(update), { status: 'conflict' });
    assert.deepEqual(await characters.updatePosition({ ...update, expectedVersion: 1, accountId: other.id }), { status: 'conflict' });
    const before = await characters.findByOwner(character.id, account.id);
    assert.equal(before?.saved_x, first[0].status === 'updated' ? 300 : 500);
    assert.equal(before?.version, 1);
    await assert.rejects(database.transaction(async client => {
      await client.query('UPDATE characters SET version = 2 WHERE id = $1', [character.id]);
      await client.query('UPDATE characters SET version = -1 WHERE id = $1', [character.id]);
    }), { code: '23514' });
    assert.deepEqual(await characters.findByOwner(character.id, account.id), before);
    await assert.rejects(database.transaction(async client => {
      await client.query('UPDATE characters SET version = 2 WHERE id = $1', [character.id]);
      await client.query('UPDATE characters SET version = -1 WHERE id = $1', [character.id]).catch(() => {});
    }), { code: 'TRANSACTION_ABORTED' });
    assert.deepEqual(await characters.findByOwner(character.id, account.id), before);
  });

  await t.test('statement and acquisition deadlines, bounded admission, close and failed connectivity', async () => {
    const limited = createDatabase({
      ...config, max: 1, queueMax: 1, connectionTimeoutMillis: 1000, statementTimeoutMillis: 1800,
    }, schema);
    try {
      await limited.query('SELECT 1');
      const slow = assert.rejects(limited.query('SELECT pg_sleep(5)'), { code: '57014' });
      const queued = assert.rejects(limited.query('SELECT 1'), { code: 'DATABASE_IO' });
      await assert.rejects(limited.query('SELECT 1'), { code: 'DB_BUSY' });
      await Promise.all([slow, queued]);
      await limited.query('SELECT 1');
      assert.equal(limited.close(), limited.close());
      await assert.rejects(limited.query('SELECT 1'), { code: 'DB_CLOSED' });
    } finally {
      await limited.close();
    }
    const endpoint = createServer(socket => socket.destroy());
    await new Promise<void>(resolve => endpoint.listen(0, '127.0.0.1', resolve));
    try {
      const address = endpoint.address();
      assert.ok(address && typeof address !== 'string');
      const url = new URL(config.connectionString);
      url.hostname = '127.0.0.1';
      url.port = String(address.port);
      const dead = createDatabase({ ...config, connectionString: url.href, connectionTimeoutMillis: 100 });
      try {
        await assert.rejects(dead.query('SELECT 1'), { name: 'Error' });
      } finally {
        await dead.close();
      }
    } finally {
      await new Promise<void>(resolve => endpoint.close(() => resolve()));
    }
  });
});
