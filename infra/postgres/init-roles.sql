-- init-roles.sql
-- Separates DDL migration owner (tlc_migrator) from non-superuser runtime role (tlc_app_runtime NOBYPASSRLS)
-- so PostgreSQL 17 FORCE ROW LEVEL SECURITY is strictly enforced on every runtime transaction.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tlc_migrator') THEN
    CREATE ROLE tlc_migrator LOGIN PASSWORD 'tlc_migrator_local_dev' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tlc_app_runtime') THEN
    CREATE ROLE tlc_app_runtime LOGIN PASSWORD 'tlc_runtime_local_dev' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
$$;

GRANT CONNECT ON DATABASE timeline_calendar TO tlc_migrator, tlc_app_runtime;
GRANT USAGE, CREATE ON SCHEMA public TO tlc_migrator;
GRANT USAGE ON SCHEMA public TO tlc_app_runtime;
