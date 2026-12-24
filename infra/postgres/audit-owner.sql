-- The audit log belongs to its own role (issue 669): `audit_owner` (no login) owns audit_entry and
-- its five trigger and check functions; the app's login role keeps INSERT and SELECT only. So a
-- stolen app password or an SQL injection can no longer update, delete, truncate, disable the
-- triggers, replace the functions, or drop any of it.
--
-- Security reviews of PR 1446:
-- - the database and schema public belong to the superuser (the app keeps CONNECT, TEMPORARY and
--   CREATE on the database and USAGE and CREATE on public, so its migrations work), so the app can
--   drop only what it owns, and never the database;
-- - only a superuser may create or change schemas, and every function here has a fixed
--   search_path;
-- - nothing the app made while it owned things is adopted blindly: only the five known functions,
--   by exact signature, re-created from their expected definitions when they differ; the table's
--   triggers, rules, row security, defaults, constraints and indexes are checked, and anything
--   unexpected stops the setup (it changes nothing then: one transaction).
--
-- Run as a superuser on the Medusa database, after the migrations, by infra/scripts/deploy.sh on
-- every deploy (and by restore.sh after a restore), always with --single-transaction.
-- Idempotent, and changes nothing that is already right, so a normal deploy takes no lock. The
-- app role's name comes in the setting `technova.audit_app_role`
-- (PGOPTIONS='-c technova.audit_app_role=medusa -c search_path=pg_catalog').
-- Undo: audit-owner-release.sql. Runbook: docs/runbooks/audit-db-role.md.

SET LOCAL lock_timeout = '3s';
SET LOCAL search_path = pg_catalog, pg_temp;

-- 1. The database and schema public belong to the superuser; the app keeps what it needs.
DO $$
DECLARE
  app text := pg_catalog.current_setting('technova.audit_app_role', true);
  me oid := (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = current_user);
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
  -- The database owner may drop the database (no event trigger sees DROP DATABASE).
  IF (SELECT datdba FROM pg_catalog.pg_database WHERE datname = pg_catalog.current_database()) <> me THEN
    EXECUTE pg_catalog.format('ALTER DATABASE %I OWNER TO %I', pg_catalog.current_database(), current_user);
  END IF;
  -- CREATE on the database: Medusa's migrations create extensions (schemas stay refused, below).
  IF NOT pg_catalog.has_database_privilege(app, pg_catalog.current_database(), 'CONNECT')
     OR NOT pg_catalog.has_database_privilege(app, pg_catalog.current_database(), 'TEMPORARY')
     OR NOT pg_catalog.has_database_privilege(app, pg_catalog.current_database(), 'CREATE') THEN
    EXECUTE pg_catalog.format('GRANT CONNECT, TEMPORARY, CREATE ON DATABASE %I TO %I', pg_catalog.current_database(), app);
  END IF;
  IF (SELECT nspowner FROM pg_catalog.pg_namespace WHERE nspname = 'public') <> me THEN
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

-- 3. The guard functions, (re)written only when missing or different, so a rerun changes nothing.
-- audit_entry_no_drop: any DROP that touches the audit log is rolled back (event triggers:
-- superuser only). no_schema_ddl: only a superuser creates or changes schemas, since a schema
-- named after a superuser (e.g. "postgres") would come first in that superuser's default
-- search_path ("$user", public).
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
        AND NOT p.prosecdef AND p.proconfig = ARRAY['search_path=pg_catalog, pg_temp']
        AND p.proowner = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = current_user)
    ) THEN
      EXECUTE pg_catalog.format(
        'CREATE OR REPLACE FUNCTION technova_guard.%I() RETURNS event_trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS %L',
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

-- 4. The audit log itself.
DO $do$
DECLARE
  app text := pg_catalog.current_setting('technova.audit_app_role', true);
  tbl oid := pg_catalog.to_regclass('public.audit_entry');
  owner_oid oid;
  -- The five functions the migrations create, by exact signature, with their expected
  -- definitions (Migration20261203100008 and Migration20261219090000), compared exactly (a body
  -- with its whitespace moved can mean something else); re-created from these when they differ.
  fns text[][] := ARRAY[
    ARRAY['public.audit_entry_append_only()', 'RETURNS trigger LANGUAGE plpgsql VOLATILE',
      $b$ begin raise exception 'audit_entry is append-only'; end; $b$],
    ARRAY['public.audit_entry_no_truncate()', 'RETURNS trigger LANGUAGE plpgsql VOLATILE',
      $b$ begin if current_setting('technova.audit_allow_truncate', true) = 'on' then return null; end if; raise exception 'audit_entry is append-only'; end; $b$],
    ARRAY['public.audit_entry_row_hash(text, public.audit_entry)', 'RETURNS text LANGUAGE sql STABLE',
      $b$
  select pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(coalesce(prev, '') || '|' || pg_catalog.jsonb_build_array(
    e.chain_seq, e.id, e.actor_user_id, e.actor_email, e.actor_role, e.breakglass, e.action,
    e.entity_type, e.entity_id, e.before, e.after, e.ip, e.user_agent, e.source,
    pg_catalog.to_char(e.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
  )::text, 'UTF8')), 'hex')
$b$],
    ARRAY['public.audit_entry_chain()', 'RETURNS trigger LANGUAGE plpgsql VOLATILE',
      $b$
declare
  last_seq bigint;
  last_hash text;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('technova.audit_entry_chain'));
  select a."chain_seq", a."hash" into last_seq, last_hash from public."audit_entry" a
    where a."chain_seq" is not null order by a."chain_seq" desc limit 1;
  new."chain_seq" := coalesce(last_seq, 0) + 1;
  new."prev_hash" := last_hash;
  new."hash" := public."audit_entry_row_hash"(last_hash, new);
  return new;
end $b$],
    ARRAY['public.audit_entry_verify_chain()', 'RETURNS TABLE(seq bigint, entry_id text, problem text) LANGUAGE plpgsql STABLE',
      $b$
declare
  r public."audit_entry";
  prev text := null;
  expect bigint := 1;
begin
  for r in select * from public."audit_entry" a where a."chain_seq" is not null order by a."chain_seq", a."id" loop
    if r."chain_seq" <> expect then
      seq := r."chain_seq"; entry_id := r."id";
      problem := case when r."chain_seq" < expect then 'duplicate position' else 'rows missing before this one' end;
      return next;
    end if;
    if r."prev_hash" is distinct from prev then
      seq := r."chain_seq"; entry_id := r."id"; problem := 'link to the previous row does not match'; return next;
    end if;
    if r."hash" is distinct from public."audit_entry_row_hash"(r."prev_hash", r) then
      seq := r."chain_seq"; entry_id := r."id"; problem := 'row changed after it was written'; return next;
    end if;
    prev := r."hash";
    expect := r."chain_seq" + 1;
  end loop;
end $b$]
  ];
  known oid[] := '{}';
  fn oid;
  i int;
  bad text;
BEGIN
  IF tbl IS NULL THEN
    RAISE NOTICE 'audit_entry does not exist yet: nothing to do';
    RETURN;
  END IF;
  IF pg_catalog.to_regprocedure('public.audit_entry_row_hash(text, public.audit_entry)') IS NULL THEN
    RAISE EXCEPTION 'the audit log''s hash-chain migration has not run: run the Medusa migrations first';
  END IF;

  -- 4a. The five known functions: missing, or not as expected (body, SECURITY DEFINER, settings,
  -- language, volatility) = re-created from the expected definition.
  FOR i IN 1 .. pg_catalog.array_length(fns, 1) LOOP
    fn := pg_catalog.to_regprocedure(fns[i][1]);
    IF fn IS NULL OR NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_language l ON l.oid = p.prolang
      WHERE p.oid = fn AND NOT p.prosecdef AND NOT p.proleakproof
        AND p.proconfig = ARRAY['search_path=pg_catalog, public, pg_temp']
        AND p.prosrc = fns[i][3]
        AND l.lanname = CASE WHEN fns[i][2] LIKE '%LANGUAGE sql%' THEN 'sql' ELSE 'plpgsql' END
        AND p.provolatile = CASE WHEN fns[i][2] LIKE '%STABLE' THEN 's' ELSE 'v' END
    ) THEN
      RAISE WARNING 'audit log: % was missing or not as expected; re-created from its expected definition', fns[i][1];
      EXECUTE pg_catalog.format(
        'CREATE OR REPLACE FUNCTION %s %s SECURITY INVOKER NOT LEAKPROOF SET search_path = pg_catalog, public, pg_temp AS %L',
        fns[i][1], fns[i][2], fns[i][3]);
      fn := pg_catalog.to_regprocedure(fns[i][1]);
    END IF;
    known := known || fn;
  END LOOP;

  -- 4b. Nothing else named like the audit log's functions in public.
  SELECT pg_catalog.string_agg(p.oid::regprocedure::text, ', ') INTO bad
  FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname LIKE 'audit\_entry\_%' AND NOT (p.oid = ANY (known));
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'audit log: unexpected functions %: remove them (they are not the migrations'')', bad;
  END IF;

  -- 4c. The table's shape: exactly the three known triggers, enabled, on the known functions; no
  -- rules, no row security, no foreign keys; defaults, constraints and indexes use only built-ins.
  SELECT pg_catalog.string_agg(t.tgname || ' (' || t.tgfoid::regprocedure::text || ', ' || t.tgenabled::text || ', ' || t.tgtype::text || ')', '; ') INTO bad
  FROM pg_catalog.pg_trigger t
  WHERE t.tgrelid = tbl AND NOT t.tgisinternal
    AND NOT (
      (t.tgname, t.tgfoid, t.tgtype) IN (
        ('audit_entry_append_only', known[1], 27::int2),
        ('audit_entry_no_truncate', known[2], 34::int2),
        ('audit_entry_chain', known[4], 7::int2))
      AND t.tgenabled = 'O' AND t.tgqual IS NULL AND t.tgattr = ''::int2vector);
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'audit log: unexpected or changed triggers: %', bad;
  END IF;
  IF (SELECT count(*) FROM pg_catalog.pg_trigger t WHERE t.tgrelid = tbl AND NOT t.tgisinternal) <> 3 THEN
    RAISE EXCEPTION 'audit log: a known trigger is missing (expected audit_entry_append_only, audit_entry_no_truncate, audit_entry_chain)';
  END IF;
  -- A plain table: not a partition, no parent, no children (rows in a child table would sit
  -- outside its rights and triggers).
  IF (SELECT relkind <> 'r' OR relispartition FROM pg_catalog.pg_class WHERE oid = tbl)
     OR EXISTS (SELECT 1 FROM pg_catalog.pg_inherits WHERE inhrelid = tbl OR inhparent = tbl) THEN
    RAISE EXCEPTION 'audit log: the table is not a plain table (partition or inheritance)';
  END IF;
  -- Every column a built-in type (no domain or type the app made, with its own checks or casts).
  SELECT pg_catalog.string_agg(a.attname || ' ' || pg_catalog.format_type(a.atttypid, a.atttypmod), ', ') INTO bad
  FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_type ty ON ty.oid = a.atttypid
  WHERE a.attrelid = tbl AND a.attnum > 0 AND NOT a.attisdropped
    AND ty.typnamespace <> 'pg_catalog'::regnamespace;
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'audit log: columns of non-built-in types: %', bad;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_rewrite WHERE ev_class = tbl) THEN
    RAISE EXCEPTION 'audit log: the table has rewrite rules';
  END IF;
  IF (SELECT relrowsecurity OR relforcerowsecurity FROM pg_catalog.pg_class WHERE oid = tbl)
     OR EXISTS (SELECT 1 FROM pg_catalog.pg_policy WHERE polrelid = tbl) THEN
    RAISE EXCEPTION 'audit log: the table has row security or policies';
  END IF;
  -- 'n': Postgres 18 stores NOT NULL as a constraint too; it runs no code.
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid = tbl AND contype NOT IN ('p', 'c', 'u', 'n')) THEN
    RAISE EXCEPTION 'audit log: the table has foreign-key, exclusion or trigger constraints';
  END IF;
  SELECT pg_catalog.string_agg(DISTINCT pg_catalog.pg_describe_object(d.refclassid, d.refobjid, 0), ', ') INTO bad
  FROM pg_catalog.pg_depend d
  WHERE ((d.classid = 'pg_catalog.pg_attrdef'::regclass AND d.objid IN (SELECT oid FROM pg_catalog.pg_attrdef WHERE adrelid = tbl))
      OR (d.classid = 'pg_catalog.pg_constraint'::regclass AND d.objid IN (SELECT oid FROM pg_catalog.pg_constraint WHERE conrelid = tbl))
      OR (d.classid = 'pg_catalog.pg_class'::regclass AND d.objid IN (SELECT indexrelid FROM pg_catalog.pg_index WHERE indrelid = tbl)))
    AND ((d.refclassid = 'pg_catalog.pg_proc'::regclass
          AND (SELECT pronamespace FROM pg_catalog.pg_proc WHERE oid = d.refobjid) <> 'pg_catalog'::regnamespace)
      OR (d.refclassid = 'pg_catalog.pg_operator'::regclass
          AND (SELECT oprnamespace FROM pg_catalog.pg_operator WHERE oid = d.refobjid) <> 'pg_catalog'::regnamespace));
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'audit log: defaults, constraints or indexes use non-built-in functions or operators: %', bad;
  END IF;

  -- 4d. Ownership: the table and the five functions, nothing else.
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'audit_owner') THEN
    CREATE ROLE audit_owner NOLOGIN;
  END IF;
  owner_oid := (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'audit_owner');
  IF (SELECT relowner FROM pg_catalog.pg_class WHERE oid = tbl) <> owner_oid THEN
    ALTER TABLE public.audit_entry OWNER TO audit_owner;
  END IF;
  FOREACH fn IN ARRAY known LOOP
    IF (SELECT proowner FROM pg_catalog.pg_proc WHERE oid = fn) <> owner_oid THEN
      EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO audit_owner', fn::regprocedure);
    END IF;
  END LOOP;
  SELECT pg_catalog.string_agg(p.oid::regprocedure::text, ', ') INTO bad
  FROM pg_catalog.pg_proc p WHERE p.proowner = owner_oid AND (p.prosecdef OR NOT (p.oid = ANY (known)));
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'audit log: audit_owner owns other or SECURITY DEFINER functions: %', bad;
  END IF;

  -- 4e. EXECUTE: nobody calls the trigger functions directly (triggers need no EXECUTE right);
  -- the app's inserts call audit_entry_row_hash, and the check may be run by the app too.
  FOREACH fn IN ARRAY known LOOP
    IF pg_catalog.has_function_privilege('public', fn, 'EXECUTE') THEN
      EXECUTE pg_catalog.format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', fn::regprocedure);
    END IF;
  END LOOP;
  FOR i IN 1 .. 5 LOOP
    fn := known[i];
    IF i IN (3, 5) AND NOT pg_catalog.has_function_privilege(app, fn, 'EXECUTE') THEN
      EXECUTE pg_catalog.format('GRANT EXECUTE ON FUNCTION %s TO %I', fn::regprocedure, app);
    ELSIF i NOT IN (3, 5) AND pg_catalog.has_function_privilege(app, fn, 'EXECUTE') THEN
      EXECUTE pg_catalog.format('REVOKE EXECUTE ON FUNCTION %s FROM %I', fn::regprocedure, app);
    END IF;
  END LOOP;

  -- 4f. The table: the app role INSERT and SELECT only.
  IF NOT pg_catalog.has_table_privilege(app, 'public.audit_entry', 'INSERT')
     OR NOT pg_catalog.has_table_privilege(app, 'public.audit_entry', 'SELECT')
     OR pg_catalog.has_table_privilege(app, 'public.audit_entry', 'UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
     OR pg_catalog.has_table_privilege('public', 'public.audit_entry', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') THEN
    EXECUTE pg_catalog.format('REVOKE ALL ON TABLE public.audit_entry FROM PUBLIC, %I', app);
    EXECUTE pg_catalog.format('GRANT SELECT, INSERT ON TABLE public.audit_entry TO %I', app);
  END IF;
END $do$;
