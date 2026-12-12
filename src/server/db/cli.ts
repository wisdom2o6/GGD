import { readDatabaseConfig, readMigrationDatabaseConfig } from './config.ts';
import { createDatabase, DatabaseError } from './database.ts';
import { migrate } from './migrations.ts';

try {
  const action = process.argv[2];
  if (!['health', 'migrate', 'status'].includes(action)) throw Error('Expected health, migrate or status');
  const database = createDatabase(action === 'migrate'
    ? readMigrationDatabaseConfig(process.env) : readDatabaseConfig(process.env));
  try {
    if (action === 'health') {
      const { rows: [health] } = await database.query<{ server_version: string }>(
        "SELECT current_setting('server_version') AS server_version",
      );
      console.log(health);
    } else {
      if (action === 'migrate') {
        const { rows: [permissions] } = await database.query<{ migrate: boolean }>(`
          SELECT has_schema_privilege(current_schema(), 'CREATE')
            AND COALESCE((SELECT pg_has_role(c.relowner, 'USAGE') FROM pg_class c
                          WHERE c.oid = to_regclass('schema_migrations')), true) AS migrate`);
        if (!permissions?.migrate) throw new DatabaseError('MIGRATOR_PRIVILEGES');
      }
      console.log(await migrate(database, { statusOnly: action === 'status' }));
    }
  } finally {
    await database.close();
  }
} catch (error) {
  console.error(error instanceof DatabaseError ? error.message :
    error instanceof Error && /^(DATABASE_URL|MIGRATION_DATABASE_URL|DB_|Expected health)/.test(error.message) ?
      error.message : 'Database command failed');
  process.exitCode = 1;
}
