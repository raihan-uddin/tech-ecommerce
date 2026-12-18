# Audit log: its own DB role, the guards and the hash chain (#669)

Background: `docs/architecture/environments.md` §5.1. In short:

- `audit_owner` (no login) owns `audit_entry` and its trigger functions; the app role (`medusa`) may only INSERT and SELECT.
- Schema `public` belongs to the Postgres superuser; the app role keeps USAGE and CREATE (its migrations work) but cannot drop what it does not own.
- Two event triggers: one stops anyone but a superuser dropping the audit log, the other stops anyone but a superuser creating or changing schemas.
- Each new row is hash-chained.

All commands run on the server as the deploy user, in the installation's env dir (`/srv/<project>`). `dc` below means:

```bash
dc() { docker compose -p <project> -f releases/$(cat current-release)/infra/compose.prod.yaml --env-file .env "$@"; }
```

**Every superuser `psql` in this runbook sets `search_path=pg_catalog` and names objects with their schema** (`public.audit_entry`, `public.audit_entry_verify_chain()`), so nothing the app role created can stand in for them.

## It happens by itself

`deploy.sh` runs `infra/postgres/audit-owner.sql` after the migrations on every deploy. It is idempotent and changes nothing that is already right, so a normal deploy takes no lock; it waits at most 3 s for a lock (`lock_timeout`). If it fails, the deploy goes on (the app works either way) and the log shows:

```
⚠⚠⚠ audit log owner setup FAILED: …
```

Then fix the cause and run it by hand (next section). The deploy log also records the newest chain link:

```
  audit chain head: seq=1234 hash=…
```

## Run the setup by hand

```bash
dc exec -T -e PGOPTIONS="-c technova.audit_app_role=medusa -c search_path=pg_catalog" postgres \
  psql -U postgres -d medusa -v ON_ERROR_STOP=1 --single-transaction -q -f - \
  < releases/$(cat current-release)/infra/postgres/audit-owner.sql
```

`medusa` is the user part of `DATABASE_URL`. A notice `schema "technova_guard" already exists, skipping` on a repeat run is normal.

## Check

```bash
dc exec -T -e PGOPTIONS="-c search_path=pg_catalog" postgres psql -U postgres -d medusa -Atc "
  select pg_catalog.pg_get_userbyid(relowner) from pg_catalog.pg_class where oid = 'public.audit_entry'::regclass;
  select pg_catalog.string_agg(privilege_type, ',' order by privilege_type) from information_schema.role_table_grants
    where table_schema = 'public' and table_name = 'audit_entry' and grantee = 'medusa';
  select pg_catalog.pg_get_userbyid(nspowner) from pg_catalog.pg_namespace where nspname = 'public';
  select pg_catalog.string_agg(evtname || '=' || evtenabled, ',' order by evtname) from pg_catalog.pg_event_trigger;
  select count(*) from public.audit_entry_verify_chain();
  select coalesce((select 'seq=' || chain_seq || ' hash=' || hash from public.audit_entry where chain_seq is not null order by chain_seq desc limit 1), 'none');"
```

Expected, line by line:

1. `audit_owner`
2. `INSERT,SELECT`
3. `postgres`
4. `technova_audit_no_drop=O,technova_no_schema_ddl=O`
5. `0` (chain intact)
6. the newest link, e.g. `seq=1234 hash=…`

## Compare the chain with what already left the server

The nightly backup writes the newest link next to the audit export in R2: `<project>/audit/<yyyy>/<mm>/<stamp>.head` (plain text: `<stamp> seq=<n> hash=<sha256>`). The deploy log has the same line at each deploy.

Once a month, and after any security incident:

1. Download the newest `.head` file (read-only token, as for a restore).
2. Look its `seq` up on the server:

   ```bash
   dc exec -T -e PGOPTIONS="-c search_path=pg_catalog" postgres psql -U postgres -d medusa -Atc \
     "select hash from public.audit_entry where chain_seq = <seq>"
   ```

3. The hash must be the same, and `count(*) from public.audit_entry_verify_chain()` must be `0`. A different hash means the chain on the server was rebuilt after that backup: treat it as below.

## The hash chain reports a break

`select * from public.audit_entry_verify_chain();` lists each break: `row changed after it was written`, `rows missing before this one`, `link to the previous row does not match`, or `duplicate position`. None of these happen in normal use: only the Postgres superuser can change the table.

1. Do not "repair" anything. Note the rows (`seq`, `entry_id`) and the time.
2. Compare those rows with the nightly R2 export (`<project>/audit/<yyyy>/<mm>/`, age-encrypted JSON lines with the same `hash` values; the owner holds the age key) and the `.head` files.
3. Treat it as a security incident (`docs/runbooks/incident.md`): who had superuser access to the server since the last good check.

## A migration that changes `audit_entry`

The app role is no longer the table's owner, so such a migration fails with `must be owner of table audit_entry`. The deploy stops before the new release starts; the old release keeps running. A migration that tries to create or change a schema fails the same way (`only a superuser may create or change schemas`); Medusa's own migrations do neither (checked on a fresh database, 19 Dec 2026).

1. Give the table back to the app role (keeps the triggers, the chain and the functions' fixed search_path):

   ```bash
   dc exec -T -e PGOPTIONS="-c technova.audit_app_role=medusa -c search_path=pg_catalog" postgres \
     psql -U postgres -d medusa -v ON_ERROR_STOP=1 --single-transaction -q -f - \
     < releases/<new-version>/infra/postgres/audit-owner-release.sql
   ```

2. Run the deploy again. It migrates, then runs the setup, which protects the log again.
3. Run **Check** above.

## Restore

`infra/scripts/restore.sh` handles it:

- It runs `audit-owner-release.sql` before `pg_restore --clean`.
- It leaves the superuser-only guards out of the restore.
- It runs `audit-owner.sql` again on exit, whether the restore worked or not. If that fails it prints `⚠⚠⚠ the audit log is NOT protected`: run **Run the setup by hand**.

Run **Check** after the restore.

## Rollback (undo the protection)

Only if the setup itself causes a problem. Run `audit-owner-release.sql` as in "A migration that changes `audit_entry`", step 1. Afterwards:

- The app role owns the audit log again, as before #669.
- Schema `public` belongs to the database owner again (the Postgres default).
- The guards are gone.
- The append-only triggers, the hash chain and the functions' fixed search_path stay.

**Note:** the next deploy protects the log again. To keep it off, the setup step in `infra/scripts/deploy.sh` must be removed in a release first.

The `audit_owner` role can stay; it has no login and owns nothing once released. To remove it as well:

```bash
dc exec -T -e PGOPTIONS="-c search_path=pg_catalog" postgres psql -U postgres -d medusa -c "drop role if exists audit_owner"
```
