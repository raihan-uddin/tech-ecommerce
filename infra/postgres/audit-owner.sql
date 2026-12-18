-- The audit log belongs to its own role (issue 669): `audit_owner` (no login) owns audit_entry and
-- its trigger functions; the app's login role keeps INSERT and SELECT only. So a stolen app
-- password or an SQL injection can no longer update, delete, truncate, disable the triggers,
-- replace the trigger functions, or drop any of it.
--
-- Also (security review of PR 1446): schema public belongs to the superuser (the app keeps USAGE
-- and CREATE, so its migrations work, but it can no longer drop what it does not own), only a
-- superuser may create or change schemas (a schema named after a superuser would come first in
-- that superuser's search_path), and every function here has a fixed search_path.
--
-- Run as a superuser on the Medusa database, after the migrations, by infra/scripts/deploy.sh on
-- every deploy (and by restore.sh after a restore). Idempotent, and changes nothing that is
-- already right, so a normal deploy takes no lock. The app role's name comes in the setting
-- `technova.audit_app_role` (PGOPTIONS='-c technova.audit_app_role=medusa').
-- Undo: audit-owner-release.sql. Runbook: docs/runbooks/audit-db-role.md.

SET LOCAL lock_timeout = '3s';
SET LOCAL search_path = pg_catalog, pg_temp;

-- 1. Schema public and the app role's rights in it.
DO $$
DECLARE
  app text := pg_catalog.current_setting('technova.audit_app_role', true);
BEGIN
  IF app IS NULL OR app !~ '^[a-z_][a-z0-9_]{0,62}$' THEN
    RAISE EXCEPTION 'set technova.audit_app_role to the app''s database role (e.g. medusa)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = app) THEN
    RAISE EXCEPTION 'app role % does not exist', app;
  END IF;
  IF (SELECT rolsuper FROM pg_catalog.pg_roles WHERE rolname = app) THEN
    RAISE EXCEPTION 'app role % is a superuser: the audit log cannot be protected from it', app;
  END IF;
  IF (SELECT nspowner FROM pg_catalog.pg_namespace WHERE nspname = 'public')
     <> (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = current_user) THEN
    EXECUTE pg_catalog.format('ALTER SCHEMA public OWNER TO %I', current_user);
  END IF;
  IF NOT pg_catalog.has_schema_privilege(app, 'public', 'USAGE')
     OR NOT pg_catalog.has_schema_privilege(app, 'public', 'CREATE') THEN
    EXECUTE pg_catalog.format('GRANT USAGE, CREATE ON SCHEMA public TO %I', app);
  END IF;
END $$;

-- 2. The guards' own schema: only the superuser can change it.
CREATE SCHEMA IF NOT EXISTS technova_guard;
DO $$
BEGIN
  IF (SELECT nspowner FROM pg_catalog.pg_namespace WHERE nspname = 'technova_guard')
     <> (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = current_user) THEN
    EXECUTE pg_catalog.format('ALTER SCHEMA technova_guard OWNER TO %I', current_user);
  END IF;
  IF pg_catalog.has_schema_privilege('public', 'technova_guard', 'USAGE')
     OR pg_catalog.has_schema_privilege('public', 'technova_guard', 'CREATE') THEN
    REVOKE ALL ON SCHEMA technova_guard FROM PUBLIC;
  END IF;
END $$;

-- The guard functions are (re)written only when missing or different, so a rerun changes nothing.
-- 3. audit_entry_no_drop: any DROP that touches the audit log is rolled back (event triggers:
--    superuser only).
-- 4. no_schema_ddl: only a superuser creates or changes schemas, since a schema named after a
--    superuser (e.g. "postgres") would come first in that superuser's default search_path
--    ("$user", public).
DO $do$
DECLARE
  fns text[][] := ARRAY[
    ARRAY['audit_entry_no_drop', $body$
DECLARE
  obj record;
BEGIN
  FOR obj IN SELECT * FROM pg_catalog.pg_event_trigger_dropped_objects() LOOP
    IF pg_catalog.strpos(pg_catalog.lower(obj.object_identity), 'audit_entry') > 0 THEN
      RAISE EXCEPTION 'the audit log cannot be dropped (%: %)', obj.object_type, obj.object_identity;
    END IF;
  END LOOP;
END $body$],
    ARRAY['no_schema_ddl', $body$
BEGIN
  IF NOT coalesce((SELECT r.rolsuper FROM pg_catalog.pg_roles r WHERE r.rolname = current_user), false) THEN
    RAISE EXCEPTION 'only a superuser may create or change schemas in this database (%)', tg_tag;
  END IF;
END $body$]
  ];
  i int;
BEGIN
  FOR i IN 1 .. pg_catalog.array_length(fns, 1) LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'technova_guard' AND p.proname = fns[i][1] AND p.prosrc = fns[i][2]
        AND p.proconfig = ARRAY['search_path=pg_catalog, pg_temp']
        AND p.proowner = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = current_user)
    ) THEN
      EXECUTE pg_catalog.format(
        'CREATE OR REPLACE FUNCTION technova_guard.%I() RETURNS event_trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS %L',
        fns[i][1], fns[i][2]);
    END IF;
  END LOOP;
END $do$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_event_trigger WHERE evtname = 'technova_audit_no_drop') THEN
    CREATE EVENT TRIGGER technova_audit_no_drop ON sql_drop
      EXECUTE FUNCTION technova_guard.audit_entry_no_drop();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_event_trigger WHERE evtname = 'technova_no_schema_ddl') THEN
    CREATE EVENT TRIGGER technova_no_schema_ddl ON ddl_command_start
      WHEN TAG IN ('CREATE SCHEMA', 'ALTER SCHEMA')
      EXECUTE FUNCTION technova_guard.no_schema_ddl();
  END IF;
  -- A trigger someone disabled (superuser only) is switched on again.
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_event_trigger WHERE evtname = 'technova_audit_no_drop' AND evtenabled <> 'O') THEN
    ALTER EVENT TRIGGER technova_audit_no_drop ENABLE;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_event_trigger WHERE evtname = 'technova_no_schema_ddl' AND evtenabled <> 'O') THEN
    ALTER EVENT TRIGGER technova_no_schema_ddl ENABLE;
  END IF;
END $$;

-- 5. The audit log itself: owned by audit_owner, the app role INSERT and SELECT only.
DO $$
DECLARE
  app text := pg_catalog.current_setting('technova.audit_app_role', true);
  owner_oid oid;
  fn regprocedure;
BEGIN
  IF pg_catalog.to_regclass('public.audit_entry') IS NULL THEN
    RAISE NOTICE 'audit_entry does not exist yet: nothing to do';
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'audit_owner') THEN
    CREATE ROLE audit_owner NOLOGIN;
  END IF;
  owner_oid := (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'audit_owner');

  IF (SELECT relowner FROM pg_catalog.pg_class WHERE oid = 'public.audit_entry'::regclass) <> owner_oid THEN
    ALTER TABLE public.audit_entry OWNER TO audit_owner;
  END IF;
  -- The trigger functions too: their owner could replace them and empty the triggers.
  FOR fn IN
    SELECT p.oid::regprocedure FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname LIKE 'audit\_entry\_%' AND p.proowner <> owner_oid
  LOOP
    EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO audit_owner', fn);
  END LOOP;

  IF NOT pg_catalog.has_table_privilege(app, 'public.audit_entry', 'INSERT')
     OR NOT pg_catalog.has_table_privilege(app, 'public.audit_entry', 'SELECT')
     OR pg_catalog.has_table_privilege(app, 'public.audit_entry', 'UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
     OR pg_catalog.has_table_privilege('public', 'public.audit_entry', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') THEN
    EXECUTE pg_catalog.format('REVOKE ALL ON TABLE public.audit_entry FROM PUBLIC, %I', app);
    EXECUTE pg_catalog.format('GRANT SELECT, INSERT ON TABLE public.audit_entry TO %I', app);
  END IF;
END $$;
