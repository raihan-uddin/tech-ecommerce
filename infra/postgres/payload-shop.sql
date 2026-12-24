-- The shop's own way into the CMS database (issue 586): the login role `payload_shop` reads the
-- published content and nothing else. The shop never gets the CMS's own role.
--
-- It may: connect to this database and SELECT from the tables listed below.
-- It may not: read accounts, sessions, preferences, locks, jobs or the text of a draft of a
-- published document (the version tables), write anything, or connect to another database.
-- What it can read beyond the published text: documents that were never published, or no longer
-- are. They are rows of the same tables; the shop's queries leave them out. So: nothing
-- confidential in the CMS (docs/staff-guide).
--
-- Run as a superuser on the CMS database, after the CMS's migrations, by infra/scripts/deploy.sh on
-- every deploy and by restore.sh after a restore (it restores without privileges), always with
-- --single-transaction, -v ON_ERROR_STOP=1 and PGOPTIONS='-c search_path=pg_catalog'. Idempotent:
-- all rights are taken away and given again in one transaction, so readers never see a gap. Any
-- error changes nothing. Settings:
--   technova.cms_role       the CMS's role, owner of this database (payload)
--   technova.shop_password  the shop's password, sent on stdin before this file, each ' doubled:
--                           SET LOCAL log_min_error_statement = 'panic';
--                           SET LOCAL technova.shop_password = '…';  empty or missing = no login
--                           (the first line keeps a broken second one out of Postgres's log)
--   technova.shop_role      payload_shop unless set (tests: t586_…)

SET LOCAL lock_timeout = '3s';
SET LOCAL search_path = pg_catalog, pg_temp;
-- A failing statement must not take the password into Postgres's log.
SET LOCAL log_min_error_statement = 'panic';

-- 1. The role itself.
DO $$
DECLARE
  cms text := pg_catalog.current_setting('technova.cms_role', true);
  shop text := coalesce(nullif(pg_catalog.current_setting('technova.shop_role', true), ''), 'payload_shop');
  pw text := coalesce(pg_catalog.current_setting('technova.shop_password', true), '');
  shop_oid oid;
BEGIN
  IF cms IS NULL OR cms !~ '^[a-z_][a-z0-9_]{0,62}$' OR shop !~ '^[a-z_][a-z0-9_]{0,62}$' OR shop = cms THEN
    RAISE EXCEPTION 'set technova.cms_role to the role of the CMS (e.g. payload)';
  END IF;
  -- Another role would lose all its rights here (DROP OWNED, below).
  IF shop <> 'payload_shop' AND shop !~ '^t586_' THEN
    RAISE EXCEPTION 'technova.shop_role must be payload_shop, not %', shop;
  END IF;
  -- The wrong database would give the shop's role a way into it.
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_database d JOIN pg_catalog.pg_roles r ON r.oid = d.datdba
    WHERE d.datname = pg_catalog.current_database() AND r.rolname = cms AND NOT r.rolsuper
  ) THEN
    RAISE EXCEPTION 'database % does not belong to %: not the CMS database', pg_catalog.current_database(), cms;
  END IF;
  IF pw <> '' AND (length(pw) < 32 OR pw ~* '^change-me') THEN
    RAISE EXCEPTION 'the password of % needs at least 32 random characters', shop;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = shop) THEN
    EXECUTE pg_catalog.format('CREATE ROLE %I NOLOGIN', shop);
  END IF;
  SELECT oid INTO shop_oid FROM pg_catalog.pg_roles WHERE rolname = shop;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members WHERE member = shop_oid OR roleid = shop_oid) THEN
    RAISE EXCEPTION 'role % must not be a member of another role, or have members', shop;
  END IF;
  -- It owns nothing. Checked first: DROP OWNED (below) would drop it.
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_shdepend
             WHERE refclassid = 'pg_catalog.pg_authid'::regclass AND refobjid = shop_oid AND deptype = 'o') THEN
    RAISE EXCEPTION 'role % owns a database object: look at it before running this again', shop;
  END IF;

  EXECUTE pg_catalog.format(
    'ALTER ROLE %I NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 8',
    shop);
  -- Not the protection (a session can switch it off): the grants are.
  EXECUTE pg_catalog.format('ALTER ROLE %I SET default_transaction_read_only = on', shop);
  EXECUTE pg_catalog.format('ALTER ROLE %I SET statement_timeout = ''5s''', shop);
  BEGIN
    IF pw = '' THEN
      EXECUTE pg_catalog.format('ALTER ROLE %I NOLOGIN PASSWORD NULL', shop);
    ELSE
      EXECUTE pg_catalog.format('ALTER ROLE %I LOGIN PASSWORD %L', shop, pw);
    END IF;
  EXCEPTION WHEN OTHERS THEN
    -- Without the statement, which has the password in it.
    RAISE EXCEPTION 'the login of % could not be set (%)', shop, SQLSTATE;
  END;

  -- The CMS cannot use up Postgres's 60 connections (its pool has 5; during a
  -- deploy the old container, the new one and a migration run each have one).
  EXECUTE pg_catalog.format('ALTER ROLE %I CONNECTION LIMIT 15', cms);
END $$;

-- 2. Its rights: everything away, then this list.
DO $$
DECLARE
  shop text := coalesce(nullif(pg_catalog.current_setting('technova.shop_role', true), ''), 'payload_shop');
  -- Written out, never a pattern: a new table stays closed until somebody adds it here
  -- (apps/storefront/test/cms-shop-role.test.ts fails for a table that is in neither list).
  readable constant text[] := ARRAY[
    'authors', 'authors_expertise', 'authors_expertise_locales', 'authors_locales',
    'media', 'media_locales',
    'menus', 'menus_footer_columns', 'menus_footer_columns_links',
    'menus_footer_columns_links_locales', 'menus_footer_columns_locales', 'menus_mega_items',
    'menus_mega_items_columns', 'menus_mega_items_columns_links',
    'menus_mega_items_columns_links_locales', 'menus_mega_items_columns_locales',
    'menus_mega_items_locales',
    'pages', 'pages_blocks_in_short', 'pages_blocks_in_short_items', 'pages_blocks_section',
    'pages_locales',
    'posts', 'posts_faqs', 'posts_locales', 'posts_related_products',
    -- Slug, status and dates of the versions, no text: "was this page ever published?"
    '_pages_v'
  ];
  tbl text;
  db record;
  fn record;
  extra text;
BEGIN
  -- Every right the role has in this database, and on any database.
  EXECUTE pg_catalog.format('DROP OWNED BY %I', shop);
  EXECUTE pg_catalog.format('GRANT CONNECT ON DATABASE %I TO %I', pg_catalog.current_database(), shop);
  EXECUTE pg_catalog.format('GRANT USAGE ON SCHEMA public TO %I', shop);
  FOREACH tbl IN ARRAY readable LOOP
    EXECUTE pg_catalog.format('GRANT SELECT ON TABLE public.%I TO %I', tbl, shop);
  END LOOP;

  -- What Postgres gives everybody: the maintenance databases, where any role could connect and
  -- fill the disk with temporary tables, and large objects, which any role could write here. No
  -- app uses either; superusers keep both. Only where still open: a REVOKE rewrites the row each
  -- time.
  FOR db IN
    SELECT d.datname FROM pg_catalog.pg_database d
    WHERE d.datname IN ('postgres', 'template1')
      AND pg_catalog.has_database_privilege('public', d.oid, 'CONNECT, TEMPORARY')
  LOOP
    EXECUTE pg_catalog.format('REVOKE CONNECT, TEMPORARY ON DATABASE %I FROM PUBLIC', db.datname);
  END LOOP;
  FOR fn IN
    SELECT p.oid::regprocedure AS sig FROM pg_catalog.pg_proc p
    WHERE p.oid IN ('pg_catalog.lo_creat(integer)'::regprocedure, 'pg_catalog.lo_create(oid)'::regprocedure,
                    'pg_catalog.lo_from_bytea(oid, bytea)'::regprocedure)
      AND pg_catalog.has_function_privilege('public', p.oid, 'EXECUTE')
  LOOP
    EXECUTE pg_catalog.format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', fn.sig);
  END LOOP;

  -- 3. The result, as Postgres sees it: also what comes through PUBLIC, which the CMS's role could
  -- grant on its own tables.
  SELECT string_agg(what, ', ' ORDER BY what) INTO extra FROM (
    SELECT pg_catalog.format('%s on %I.%I', p.priv, n.nspname, c.relname) AS what
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN pg_catalog.unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN']) AS p(priv)
    WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f') AND n.nspname <> 'information_schema' AND n.nspname !~ '^pg_'
      AND (pg_catalog.has_table_privilege(shop, c.oid, p.priv)
        OR (p.priv IN ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES')
            AND pg_catalog.has_any_column_privilege(shop, c.oid, p.priv)))
      AND NOT (p.priv = 'SELECT' AND n.nspname = 'public' AND c.relname = ANY (readable))
    UNION ALL
    SELECT pg_catalog.format('sequence %I.%I', n.nspname, c.relname)
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    -- CASE: Postgres may test the right first, which is an error for anything but a sequence.
    WHERE CASE WHEN c.relkind = 'S' AND n.nspname !~ '^pg_'
      THEN pg_catalog.has_sequence_privilege(shop, c.oid, 'USAGE, SELECT, UPDATE') ELSE false END
    UNION ALL
    -- Such a function reads with its owner's rights.
    SELECT pg_catalog.format('SECURITY DEFINER function %s', p.oid::regprocedure)
    FROM pg_catalog.pg_proc p
    WHERE p.prosecdef AND p.pronamespace <> 'pg_catalog'::regnamespace
      AND pg_catalog.has_function_privilege(shop, p.oid, 'EXECUTE')
    UNION ALL
    SELECT pg_catalog.format('CREATE on schema %I', n.nspname) FROM pg_catalog.pg_namespace n
    WHERE pg_catalog.has_schema_privilege(shop, n.oid, 'CREATE')
    UNION ALL
    SELECT pg_catalog.format('CONNECT, CREATE or TEMPORARY on database %I', d.datname) FROM pg_catalog.pg_database d
    WHERE CASE d.datname
      WHEN pg_catalog.current_database() THEN pg_catalog.has_database_privilege(shop, d.oid, 'CREATE, TEMPORARY')
      WHEN 'medusa' THEN pg_catalog.has_database_privilege(shop, d.oid, 'CONNECT, CREATE, TEMPORARY')
      ELSE false END
  ) found;
  IF extra IS NOT NULL THEN
    RAISE EXCEPTION 'role % would have more rights than it should: %', shop, extra;
  END IF;
  -- Any other database, such as a restore test: said loudly, but it must not keep a new CMS table
  -- from its grant.
  FOR db IN
    SELECT d.datname FROM pg_catalog.pg_database d
    WHERE d.datallowconn AND d.datname NOT IN (pg_catalog.current_database(), 'medusa')
      AND pg_catalog.has_database_privilege(shop, d.oid, 'CONNECT, CREATE, TEMPORARY')
  LOOP
    RAISE WARNING 'role % can also connect to database %: REVOKE ALL ON DATABASE % FROM PUBLIC',
      shop, db.datname, pg_catalog.quote_ident(db.datname);
  END LOOP;
END $$;
