\set ON_ERROR_STOP on
BEGIN;

-- Run as the object owner or administrator after provisioning a fresh runtime login.
SELECT current_database() = :'expected_db'
 AND EXISTS (
  SELECT 1 FROM pg_roles r
  WHERE r.rolname = :'runtime' AND r.rolcanlogin AND NOT r.rolsuper
  AND NOT r.rolcreatedb AND NOT r.rolcreaterole AND NOT r.rolreplication AND NOT r.rolbypassrls
  AND NOT EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member = r.oid)
  AND NOT has_database_privilege(r.oid, current_database(), 'CREATE')
  AND NOT has_schema_privilege(r.oid, :'schema_name', 'CREATE')
  AND NOT EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = :'schema_name' AND c.relowner = r.oid
  )
 ) AS safe_target \gset
\if :safe_target
\else
  \echo 'Refusing grants: expected database and non-owner runtime login with no elevated privileges.'
  SELECT 1 / 0;
\endif

GRANT CONNECT ON DATABASE :"expected_db" TO :"runtime";
GRANT USAGE ON SCHEMA :"schema_name" TO :"runtime";

GRANT SELECT ON :"schema_name".accounts, :"schema_name".auth_sessions,
  :"schema_name".character_classes, :"schema_name".realms, :"schema_name".maps,
  :"schema_name".characters, :"schema_name".character_stats TO :"runtime";
GRANT SELECT (version, name, checksum) ON :"schema_name".schema_migrations TO :"runtime";

GRANT INSERT (id, username, email, password_hash) ON :"schema_name".accounts TO :"runtime";
GRANT INSERT (id, account_id, refresh_token_hash, expires_at) ON :"schema_name".auth_sessions TO :"runtime";
GRANT INSERT (id, account_id, class_id, realm_id, map_id, name, realm_stage, experience, saved_x, saved_y)
  ON :"schema_name".characters TO :"runtime";
GRANT INSERT (character_id, base_hp, base_mp, base_attack, base_defense, move_speed, critical_rate, critical_damage)
  ON :"schema_name".character_stats TO :"runtime";

GRANT UPDATE (refresh_token_hash, revoked_at) ON :"schema_name".auth_sessions TO :"runtime";
GRANT UPDATE (saved_x, saved_y, version, updated_at) ON :"schema_name".characters TO :"runtime";

-- PostgreSQL row-locking reads require UPDATE on a column of each locked table.
-- Limit these grants to metadata columns outside the gameplay and authorization invariants.
GRANT UPDATE (updated_at) ON :"schema_name".accounts TO :"runtime";
GRANT UPDATE (description) ON :"schema_name".character_classes TO :"runtime";
GRANT UPDATE (name) ON :"schema_name".realms TO :"runtime";
GRANT UPDATE (name) ON :"schema_name".maps TO :"runtime";

COMMIT;
