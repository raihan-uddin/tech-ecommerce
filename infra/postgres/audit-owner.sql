-- The audit log belongs to its own role (issue 669): `audit_owner` (no login) owns audit_entry and
-- its trigger functions; the app's login role keeps INSERT and SELECT only. So a stolen app
-- password or an SQL injection can no longer update, delete, truncate, disable the triggers,
-- replace the trigger functions, or (through the event trigger below) drop any of it.
--
-- Run as a superuser on the Medusa database, after the migrations, by infra/scripts/deploy.sh on
-- every deploy (and by restore.sh after a restore). Idempotent: safe when the role and the
-- guard already exist, and a no-op before the audit table exists. The app role's name comes in
-- the setting `technova.audit_app_role` (PGOPTIONS='-c technova.audit_app_role=medusa').
-- Undo: audit-owner-release.sql. Runbook: docs/runbooks/audit-db-role.md.

DO $$
DECLARE
  app text := current_setting('technova.audit_app_role', true);
  fn regprocedure;
BEGIN
  IF app IS NULL OR app !~ '^[a-z_][a-z0-9_]{0,62}$' THEN
    RAISE EXCEPTION 'set technova.audit_app_role to the app''s database role (e.g. medusa)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = app) THEN
    RAISE EXCEPTION 'app role % does not exist', app;
  END IF;
  IF (SELECT rolsuper FROM pg_roles WHERE rolname = app) THEN
    RAISE EXCEPTION 'app role % is a superuser: the audit log cannot be protected from it', app;
  END IF;
  IF to_regclass('public.audit_entry') IS NULL THEN
    RAISE NOTICE 'audit_entry does not exist yet: nothing to do';
    RETURN;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'audit_owner') THEN
    CREATE ROLE audit_owner NOLOGIN;
  END IF;

  ALTER TABLE public.audit_entry OWNER TO audit_owner;
  -- The trigger functions too: their owner could replace them and empty the triggers.
  FOR fn IN
    SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname LIKE 'audit\_entry\_%'
  LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO audit_owner', fn);
  END LOOP;

  EXECUTE format('REVOKE ALL ON TABLE public.audit_entry FROM PUBLIC, %I', app);
  EXECUTE format('GRANT SELECT, INSERT ON TABLE public.audit_entry TO %I', app);
END $$;

-- The app role owns the database, which makes it the owner of schema `public`, and a schema
-- owner may DROP any table or function in it. This event trigger (only a superuser can create,
-- change or disable one) rolls back any DROP that touches the audit log. Its function lives in a
-- schema the app cannot change.
CREATE SCHEMA IF NOT EXISTS technova_guard;
ALTER SCHEMA technova_guard OWNER TO CURRENT_USER;
REVOKE ALL ON SCHEMA technova_guard FROM PUBLIC;

CREATE OR REPLACE FUNCTION technova_guard.audit_entry_no_drop() RETURNS event_trigger
LANGUAGE plpgsql AS $$
DECLARE
  obj record;
BEGIN
  FOR obj IN SELECT * FROM pg_event_trigger_dropped_objects() LOOP
    IF obj.object_identity ILIKE '%audit\_entry%' THEN
      RAISE EXCEPTION 'the audit log cannot be dropped (%: %)', obj.object_type, obj.object_identity;
    END IF;
  END LOOP;
END $$;
ALTER FUNCTION technova_guard.audit_entry_no_drop() OWNER TO CURRENT_USER;

DO $$
BEGIN
  IF to_regclass('public.audit_entry') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_event_trigger WHERE evtname = 'technova_audit_no_drop') THEN
    CREATE EVENT TRIGGER technova_audit_no_drop ON sql_drop
      EXECUTE FUNCTION technova_guard.audit_entry_no_drop();
  END IF;
  -- A trigger someone disabled (ALTER EVENT TRIGGER … DISABLE, superuser only) is switched on.
  IF EXISTS (SELECT 1 FROM pg_event_trigger WHERE evtname = 'technova_audit_no_drop' AND evtenabled = 'D') THEN
    ALTER EVENT TRIGGER technova_audit_no_drop ENABLE;
  END IF;
END $$;
