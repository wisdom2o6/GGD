import { readDatabaseConfig } from './config.ts';
import { createDatabase, DatabaseError } from './database.ts';
import { migrate } from './migrations.ts';

try {
  const action = process.argv[2];
  if (!['health', 'migrate', 'status'].includes(action)) throw Error('Expected health, migrate or status');
  const database = createDatabase(readDatabaseConfig(process.env));
  try {
    if (action === 'health') {
      const { rows: [health] } = await database.query<{ server_version: string }>(
        "SELECT current_setting('server_version') AS server_version",
      );
      console.log(health);
    } else {
      console.log(await migrate(database, { statusOnly: action === 'status' }));
    }
  } finally {
    await database.close();
  }
} catch (error) {
  console.error(error instanceof DatabaseError ? error.message :
    error instanceof Error && /^(DATABASE_URL|DB_|Expected health)/.test(error.message) ?
      error.message : 'Database command failed');
  process.exitCode = 1;
}
