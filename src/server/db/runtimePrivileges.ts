import { DatabaseError, type Database } from './database.ts';

export async function requireRestrictedRuntime(database: Database) {
  const { rows } = await database.query<{ restricted: boolean }>(`
    SELECT NOT (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR r.rolbypassrls)
      AND NOT has_database_privilege(current_database(), 'CREATE')
      AND NOT has_schema_privilege(current_schema(), 'CREATE')
      AND NOT EXISTS (
        SELECT 1 FROM pg_class c JOIN pg_namespace n ON c.relnamespace = n.oid
        WHERE n.nspname = current_schema() AND pg_has_role(c.relowner, 'MEMBER')
      )
      AND NOT has_table_privilege('schema_migrations', 'INSERT, UPDATE, DELETE, TRUNCATE')
      AND NOT has_any_column_privilege('schema_migrations', 'INSERT, UPDATE')
      AS restricted
    FROM pg_roles r WHERE r.rolname = current_user`);
  if (!rows[0]?.restricted) throw new DatabaseError('RUNTIME_PRIVILEGES');
}
