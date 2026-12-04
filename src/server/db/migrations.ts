import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseError } from './database.ts';
import type { Database } from './database.ts';

const migrationDir = fileURLToPath(new URL('../../../db/migrations/', import.meta.url));

interface HistoryRow {
  version: number;
  name: string;
  checksum: string;
}

export async function migrate(database: Database, options: { statusOnly?: boolean; directory?: string } = {}) {
  const directory = options.directory ?? migrationDir;
  const files = (await readdir(directory)).filter(name => name.endsWith('.sql')).sort();
  if (!files.length || files.some((name, index) => !/^\d{3}_[a-z0-9_]+\.sql$/.test(name) ||
      Number(name.slice(0, 3)) !== index + 1)) throw new DatabaseError('MIGRATION_ORDER');
  const migrations = await Promise.all(files.map(async (name, index) => {
    const sql = (await readFile(join(directory, name), 'utf8')).replaceAll('\r\n', '\n');
    return { version: index + 1, name, sql, checksum: createHash('sha256').update(sql).digest('hex') };
  }));

  return database.transaction(async client => {
    // A database-local transaction lock serializes checks and writes across processes.
    const { rows: [{ locked }] } = await client.query<{ locked: boolean }>(
      'SELECT pg_try_advisory_xact_lock(1915724001, 31) AS locked',
    );
    if (!locked) throw new DatabaseError('MIGRATION_BUSY');
    const { rows: [{ exists }] } = await client.query<{ exists: boolean }>(
      "SELECT to_regclass('schema_migrations') IS NOT NULL AS exists",
    );
    const history = exists ? (await client.query<HistoryRow>(
      'SELECT version, name, checksum FROM schema_migrations ORDER BY version',
    )).rows : [];
    for (const [index, row] of history.entries()) {
      const expected = migrations[index];
      if (!expected || row.version !== expected.version || row.name !== expected.name || row.checksum !== expected.checksum) {
        throw new DatabaseError('MIGRATION_DRIFT', `Migration history differs at version ${row.version}`);
      }
    }
    const pending = migrations.slice(history.length);
    if (options.statusOnly) return { applied: history.map(row => row.name), pending: pending.map(row => row.name) };
    if (!exists) await client.query(`
      CREATE TABLE schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        checksum TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    for (const { version, name, sql, checksum } of pending) {
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (version, name, checksum) VALUES ($1, $2, $3)',
          [version, name, checksum]);
      } catch (error) {
        const code = (error as { code?: string }).code ?? 'MIGRATION_FAILED';
        throw new DatabaseError(code, `Migration ${name} failed`);
      }
    }
    return { applied: files, pending: [], newlyApplied: pending.map(row => row.name) };
  });
}
