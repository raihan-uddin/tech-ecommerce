# Audit log: its own DB role, the drop guard and the hash chain (#669)

Background: `docs/architecture/environments.md` §5.1. In short: `audit_owner` (no login) owns `audit_entry` and its trigger functions, the app role (`medusa`) may only INSERT and SELECT, an event trigger stops anyone but a superuser dropping it, and each new row is hash-chained.

All commands run on the server as the deploy user, in the installation's env dir (`/srv/<project>`). `dc` below means:

```bash
dc() { docker compose -p <project> -f releases/$(cat current-release)/infra/compose.prod.yaml --env-file .env "$@"; }
```

## It happens by itself

`deploy.sh` runs `infra/postgres/audit-owner.sql` after the migrations on every deploy. It is idempotent: it creates `audit_owner` only when missing, and does nothing before the audit table exists. If it fails, the deploy goes on (the app works either way) and the log shows:

```
⚠⚠⚠ audit log owner setup FAILED: …
```

Then fix the cause and run it by hand (next section).

## Run the setup by hand

```bash
dc exec -T -e PGOPTIONS="-c technova.audit_app_role=medusa" postgres \
  psql -U postgres -d medusa -v ON_ERROR_STOP=1 --single-transaction -q -f - \
  < releases/$(cat current-release)/infra/postgres/audit-owner.sql
```

`medusa` is the user part of `DATABASE_URL`. A notice `schema "technova_guard" already exists, skipping` on a repeat run is normal.

## Check

```bash
dc exec -T postgres psql -U postgres -d medusa -Atc "
  select pg_get_userbyid(relowner) from pg_class where oid = 'public.audit_entry'::regclass;
  select string_agg(privilege_type, ',' order by privilege_type) from information_schema.role_table_grants
    where table_name = 'audit_entry' and grantee = 'medusa';
  select evtenabled from pg_event_trigger where evtname = 'technova_audit_no_drop';
  select count(*) from audit_entry_verify_chain();"
```

Expected, line by line: `audit_owner`, `INSERT,SELECT`, `O` (enabled), `0` (chain intact).

## The hash chain reports a break

`select * from audit_entry_verify_chain();` lists each break: `row changed after it was written`, `rows missing before this one`, `link to the previous row does not match`, or `duplicate position`. None of these happen in normal use: only the Postgres superuser can change the table.

1. Do not "repair" anything. Note the rows (`seq`, `entry_id`) and the time.
2. Compare those rows with the nightly R2 export (`<project>/audit/<yyyy>/<mm>/`, age-encrypted JSON lines with the same `hash` values; the owner holds the age key).
3. Treat it as a security incident (`docs/runbooks/incident.md`): who had superuser access to the server since the last good check.

## A migration that changes `audit_entry`

The app role is no longer the table's owner, so such a migration fails with `must be owner of table audit_entry`. The deploy stops before the new release starts; the old release keeps running.

1. Give the table back to the app role (keeps the triggers and the chain):

   ```bash
   dc exec -T -e PGOPTIONS="-c technova.audit_app_role=medusa" postgres \
     psql -U postgres -d medusa -v ON_ERROR_STOP=1 --single-transaction -q -f - \
     < releases/<new-version>/infra/postgres/audit-owner-release.sql
   ```

2. Run the deploy again. It migrates, then runs the setup, which protects the log again.
3. Run **Check** above.

## Restore

`infra/scripts/restore.sh` handles it: it runs `audit-owner-release.sql` before `pg_restore --clean`, leaves the superuser-only drop guard out of the restore, and runs `audit-owner.sql` afterwards. Run **Check** after the restore.

## Rollback (undo the protection)

Only if the setup itself causes a problem. Run `audit-owner-release.sql` as in "A migration that changes `audit_entry`", step 1. The app role owns the audit log again, as before #669; the append-only triggers and the hash chain stay.

**Note:** the next deploy protects the log again. To keep it off, the setup step in `infra/scripts/deploy.sh` must be removed in a release first.

The `audit_owner` role can stay; it has no login and owns nothing once released. To remove it as well:

```bash
dc exec -T postgres psql -U postgres -d medusa -c "drop role if exists audit_owner"
```
