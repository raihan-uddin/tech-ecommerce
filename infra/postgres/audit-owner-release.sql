-- Undo audit-owner.sql (issue 669): the app role owns the database, the audit log and its five
-- functions again, schema public belongs to the database owner again (the Postgres default), and
-- the drop and schema guards are removed. The append-only triggers, the hash chain and the
-- functions' fixed search_path stay. Used by restore.sh before a restore (pg_restore --clean must
-- drop and recreate the table as the app role), for a migration that changes audit_entry, and as
-- the rollback. The next deploy (or audit-owner.sql by hand) protects the audit log again, and
-- checks everything the app may have changed in between before it adopts anything.
--
-- Run as a superuser on the Medusa database, with --single-transaction and
-- PGOPTIONS='-c technova.audit_app_role=medusa -c search_path=pg_catalog'.
-- Idempotent. Runbook: docs/runbooks/audit-db-role.md.

SET LOCAL lock_timeout = '3s';
SET LOCAL search_path = pg_catalog, pg_temp;

DROP EVENT TRIGGER IF EXISTS technova_audit_no_drop;
DROP EVENT TRIGGER IF EXISTS technova_no_schema_ddl;
DROP SCHEMA IF EXISTS technova_guard CASCADE;

DO $$
DECLARE
  app text := pg_catalog.current_setting('technova.audit_app_role', true);
  sig text;
  fn regprocedure;
BEGIN
  IF app IS NULL OR app !~ '^[a-z_][a-z0-9_]{0,62}$' THEN
    RAISE EXCEPTION 'set technova.audit_app_role to the app''s database role (e.g. medusa)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = app) THEN
    RAISE EXCEPTION 'app role % does not exist', app;
  END IF;
  EXECUTE pg_catalog.format('ALTER DATABASE %I OWNER TO %I', pg_catalog.current_database(), app);
  ALTER SCHEMA public OWNER TO pg_database_owner;
  IF pg_catalog.to_regclass('public.audit_entry') IS NULL THEN
    RETURN;
  END IF;
  EXECUTE pg_catalog.format('ALTER TABLE public.audit_entry OWNER TO %I', app);
  -- Only the five known functions, by exact signature.
  FOREACH sig IN ARRAY ARRAY[
    'public.audit_entry_append_only()', 'public.audit_entry_no_truncate()',
    'public.audit_entry_row_hash(text, public.audit_entry)', 'public.audit_entry_chain()',
    'public.audit_entry_verify_chain()'] LOOP
    fn := pg_catalog.to_regprocedure(sig);
    IF fn IS NOT NULL THEN
      EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', fn, app);
    END IF;
  END LOOP;
  -- The owner's own rights (revoked by audit-owner.sql) come back with the ownership; grant them
  -- explicitly too, as a table created by the app always had them.
  EXECUTE pg_catalog.format('GRANT ALL ON TABLE public.audit_entry TO %I', app);
END $$;
