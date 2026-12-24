-- What a database holds, as sorted text lines "<kind>|<name>|...", to compare the same database on
-- two Postgres versions after a move (infra/scripts/upgrade-postgres.sh). Read only. Run with
-- psql -AtqX -v ON_ERROR_STOP=1 -f - and
-- PGOPTIONS='-c search_path=pg_catalog -c default_transaction_read_only=on'.
-- Rows: the number of rows and the sum of a hash of every row, so a changed value shows as well as
-- a missing row. Passwords only as a hash of their stored hash. Rights are written out; a missing
-- list is the default it stands for. Not compared: version numbers of extensions, and NOT NULL as
-- a constraint (Postgres 18 started to store it as one; the column line has it).
-- Indexes and constraints: a varchar column compared with a list (state IN ('done', ...), Medusa's
-- workflow_execution) is printed as (ARRAY['done'::varchar, ...])::text[] where it was created, and
-- as ARRAY[('done'::varchar)::text, ...] after any restore, because the cast is then applied to each
-- value. Same meaning, so both are written without that cast; any other difference counts.
SET TimeZone = 'UTC';

SELECT 'database', datname, pg_encoding_to_char(encoding), datcollate, datctype, datlocprovider, datlocale,
  pg_get_userbyid(datdba), datconnlimit, datallowconn, datistemplate,
  (SELECT string_agg(concat_ws(':', coalesce(g.rolname, 'PUBLIC'), a.privilege_type, a.is_grantable), ',' ORDER BY g.rolname, a.privilege_type)
   FROM aclexplode(coalesce(datacl, acldefault('d', datdba))) a LEFT JOIN pg_roles g ON g.oid = a.grantee)
FROM pg_database WHERE datname = current_database() OR datname IN ('postgres', 'template1') ORDER BY datname COLLATE "C";

SELECT 'role', rolname, rolsuper, rolinherit, rolcreaterole, rolcreatedb, rolcanlogin, rolreplication, rolbypassrls,
  rolconnlimit, rolvaliduntil, md5(rolpassword)
FROM pg_authid WHERE rolname !~ '^pg_' ORDER BY rolname COLLATE "C";
SELECT 'member', r.rolname, m.rolname, a.admin_option, a.inherit_option, a.set_option
FROM pg_auth_members a JOIN pg_roles r ON r.oid = a.roleid JOIN pg_roles m ON m.oid = a.member
WHERE a.member >= 16384 ORDER BY r.rolname COLLATE "C", m.rolname COLLATE "C";
SELECT 'setting', d.datname, r.rolname, s.setconfig
FROM pg_db_role_setting s LEFT JOIN pg_database d ON d.oid = s.setdatabase LEFT JOIN pg_roles r ON r.oid = s.setrole
WHERE s.setdatabase = 0 OR d.datname = current_database() ORDER BY 2, 3;

SELECT 'extension', e.extname, n.nspname, pg_get_userbyid(e.extowner) FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace ORDER BY e.extname COLLATE "C";
SELECT 'schema', nspname, pg_get_userbyid(nspowner),
  (SELECT string_agg(concat_ws(':', coalesce(g.rolname, 'PUBLIC'), a.privilege_type, a.is_grantable), ',' ORDER BY g.rolname, a.privilege_type)
   FROM aclexplode(coalesce(nspacl, acldefault('n', nspowner))) a LEFT JOIN pg_roles g ON g.oid = a.grantee)
FROM pg_namespace WHERE nspname !~ '^pg_' AND nspname <> 'information_schema' ORDER BY nspname COLLATE "C";

SELECT 'relation', c.oid::regclass, c.relkind, pg_get_userbyid(c.relowner), c.relpersistence, c.relrowsecurity, c.relforcerowsecurity,
  c.relreplident, c.reloptions, CASE WHEN c.relkind IN ('v', 'm') THEN md5(pg_get_viewdef(c.oid)) END,
  (SELECT string_agg(concat_ws(':', coalesce(g.rolname, 'PUBLIC'), a.privilege_type, a.is_grantable), ',' ORDER BY g.rolname, a.privilege_type)
   FROM aclexplode(coalesce(c.relacl, acldefault((CASE c.relkind WHEN 'S' THEN 's' ELSE 'r' END)::"char", c.relowner))) a LEFT JOIN pg_roles g ON g.oid = a.grantee)
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' AND c.relkind NOT IN ('i', 'I', 't') ORDER BY c.oid::regclass::text COLLATE "C";
-- Columns in their order, without the gaps that dropped columns leave behind.
SELECT 'column', c.oid::regclass, row_number() OVER (PARTITION BY c.oid ORDER BY a.attnum), a.attname, format_type(a.atttypid, a.atttypmod),
  a.attnotnull, a.attidentity, a.attgenerated, pg_get_expr(d.adbin, d.adrelid), co.collname,
  (SELECT string_agg(concat_ws(':', coalesce(g.rolname, 'PUBLIC'), x.privilege_type, x.is_grantable), ',' ORDER BY g.rolname, x.privilege_type)
   FROM aclexplode(a.attacl) x LEFT JOIN pg_roles g ON g.oid = x.grantee)
FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum LEFT JOIN pg_collation co ON co.oid = a.attcollation
WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' AND c.relkind IN ('r', 'p', 'v', 'm', 'f') AND a.attnum > 0 AND NOT a.attisdropped
ORDER BY c.oid::regclass::text COLLATE "C", a.attnum;
SELECT 'constraint', conrelid::regclass, conname, contype, convalidated, regexp_replace(regexp_replace(pg_get_constraintdef(k.oid),
    '\((''[^'']*''::character varying)\)::text', '\1', 'g'), '\((ARRAY\[[^]]*\])\)::text\[\]', '\1', 'g')
FROM pg_constraint k JOIN pg_namespace n ON n.oid = k.connamespace
WHERE contype <> 'n' AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
ORDER BY conrelid::regclass::text COLLATE "C", conname COLLATE "C";
SELECT 'index', i.indexrelid::regclass, i.indisvalid, regexp_replace(regexp_replace(pg_get_indexdef(i.indexrelid),
    '\((''[^'']*''::character varying)\)::text', '\1', 'g'), '\((ARRAY\[[^]]*\])\)::text\[\]', '\1', 'g')
FROM pg_index i JOIN pg_class c ON c.oid = i.indrelid JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' ORDER BY i.indexrelid::regclass::text COLLATE "C";
SELECT 'trigger', tgrelid::regclass, tgname, tgenabled, pg_get_triggerdef(oid)
FROM pg_trigger WHERE NOT tgisinternal ORDER BY tgrelid::regclass::text COLLATE "C", tgname COLLATE "C";
SELECT 'event trigger', evtname, evtevent, evtenabled, evttags, evtfoid::regprocedure, pg_get_userbyid(evtowner)
FROM pg_event_trigger ORDER BY evtname COLLATE "C";
SELECT 'policy', polrelid::regclass, polname, polcmd, pg_get_expr(polqual, polrelid), pg_get_expr(polwithcheck, polrelid)
FROM pg_policy ORDER BY 2, 3;
-- Our own functions, and Postgres's own where payload-shop.sql takes a right away.
SELECT 'function', p.oid::regprocedure, pg_get_userbyid(p.proowner), p.prosecdef, p.provolatile, p.proconfig, md5(p.prosrc),
  (SELECT string_agg(concat_ws(':', coalesce(g.rolname, 'PUBLIC'), a.privilege_type, a.is_grantable), ',' ORDER BY g.rolname, a.privilege_type)
   FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a LEFT JOIN pg_roles g ON g.oid = a.grantee)
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname <> 'information_schema'
  AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
  AND (n.nspname !~ '^pg_' OR p.proname IN ('lo_creat', 'lo_create', 'lo_from_bytea'))
ORDER BY p.oid::regprocedure::text COLLATE "C";
SELECT 'type', t.oid::regtype, t.typtype, pg_get_userbyid(t.typowner),
  (SELECT string_agg(e.enumlabel, ',' ORDER BY e.enumsortorder) FROM pg_enum e WHERE e.enumtypid = t.oid)
FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' AND t.typtype IN ('e', 'd', 'r') ORDER BY t.oid::regtype::text COLLATE "C";
SELECT 'default rights', pg_get_userbyid(defaclrole), defaclnamespace::regnamespace, defaclobjtype, defaclacl FROM pg_default_acl ORDER BY 2, 3, 4;
SELECT 'large objects', count(*) FROM pg_largeobject_metadata;
-- How the database really sorts, not only the collation's name.
SELECT 'sort order', string_agg(word, ' ' ORDER BY word)
FROM unnest(ARRAY['ক্যামেরা', 'কেবল', 'খাতা', 'অ্যাডাপ্টার', 'আইপি', 'ডিভিআর', 'ড্রাইভ', 'য', 'র', '৪', '১০', '4', '10', 'camera', 'Camera', 'DVR', 'dvr-4', 'dvr 4']) word;
-- The activity log's chain, calculated again: what it finds must be the same on both sides.
SELECT $$SELECT 'audit chain', count(*), md5(coalesce(string_agg(v::text, ',' ORDER BY v.seq, v.problem), '')) FROM public.audit_entry_verify_chain() v$$
WHERE to_regprocedure('public.audit_entry_verify_chain()') IS NOT NULL
\gexec

SELECT format('SELECT %L, %L, s.last_value, s.is_called, q.seqstart, q.seqincrement, q.seqmin, q.seqmax, q.seqcache, q.seqcycle FROM %s s, pg_sequence q WHERE q.seqrelid = %s',
  'sequence', c.oid::regclass, c.oid::regclass, c.oid)
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind = 'S' AND n.nspname !~ '^pg_' ORDER BY c.oid::regclass::text COLLATE "C"
\gexec
-- The alias is a name no column has: a column called like it would be read instead of the row.
SELECT format('SELECT %L, %L, count(*), coalesce(sum(hashtextextended(whole_row_of_table::text, 0)::numeric), 0) FROM ONLY %s whole_row_of_table',
  'rows', c.oid::regclass, c.oid::regclass)
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind IN ('r', 'm') AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' ORDER BY c.oid::regclass::text COLLATE "C"
\gexec
