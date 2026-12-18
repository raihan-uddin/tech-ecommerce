-- Undo audit-owner.sql (issue 669): the app role owns the audit log again, schema public belongs
-- to the database owner again (the Postgres default), and the drop and schema guards are removed.
-- The append-only triggers, the hash chain and the functions' fixed search_path stay. Used by
-- restore.sh before a restore (pg_restore --clean must drop and recreate the table as the app
-- role), for a migration that changes audit_entry, and as the rollback. The next deploy (or
-- audit-owner.sql by hand) protects the audit log again.
--
-- Run as a superuser on the Medusa database, with PGOPTIONS='-c technova.audit_app_role=medusa'.
-- Idempotent. Runbook: docs/runbooks/audit-db-role.md.

SET LOCAL lock_timeout = '3s';
SET LOCAL search_path = pg_catalog, pg_temp;

DROP EVENT TRIGGER IF EXISTS technova_audit_no_drop;
DROP EVENT TRIGGER IF EXISTS technova_no_schema_ddl;
DROP SCHEMA IF EXISTS technova_guard CASCADE;

DO $$
DECLARE
  app text := pg_catalog.current_setting('technova.audit_app_role', true);
  fn regprocedure;
BEGIN
  IF app IS NULL OR app !~ '^[a-z_][a-z0-9_]{0,62}$' THEN
    RAISE EXCEPTION 'set technova.audit_app_role to the app''s database role (e.g. medusa)';
  END IF;
  ALTER SCHEMA public OWNER TO pg_database_owner;
  IF pg_catalog.to_regclass('public.audit_entry') IS NULL THEN
    RETURN;
  END IF;
  EXECUTE pg_catalog.format('ALTER TABLE public.audit_entry OWNER TO %I', app);
  FOR fn IN
    SELECT p.oid::regprocedure FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname LIKE 'audit\_entry\_%'
  LOOP
    EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', fn, app);
  END LOOP;
  -- The owner's own rights (revoked by audit-owner.sql) come back with the ownership; grant them
  -- explicitly too, as a table created by the app always had them.
  EXECUTE pg_catalog.format('GRANT ALL ON TABLE public.audit_entry TO %I', app);
END $$;
