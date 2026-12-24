# Restore a database from backup

Source: `infra/README.md` §4, `infra/scripts/backup.sh`, `infra/scripts/restore.sh`.

**A restore replaces the whole database.** Everything written after the backup is gone: orders, customers, stock changes, settings. On production it needs the owner's go-ahead, every time. A backup only counts once a restore of it has worked: **run this on staging before launch** (restore drill, #28) and note the date here.

- Restore drill on staging: **not done yet**.

## What exists
- `backup.sh` runs nightly at 02:00 (cron, installed by the first deploy) and before every deploy. It dumps `medusa` and `payload` with `pg_dump -Fc`, encrypts them with `age` to the owner's public key and uploads to the backup bucket:
  `<project>/db/daily|weekly|monthly/<timestamp>/medusa.dump.age` (and `payload.dump.age`), `<project>/db/predeploy-<version>/<timestamp>/…`
- The env file is backed up to `<project>/env/<timestamp>.env.age`; new audit rows to `<project>/audit/<yyyy>/<mm>/`.
- The server can only **write** backups. Reading them needs a read-only R2 token, and decrypting needs the owner's age private key. Neither is on the server.
- Meilisearch and Redis are not backed up. Search is rebuilt from Postgres.

Take a fresh backup by hand at any time: `~/tech-ecommerce/infra/scripts/backup.sh /srv/tmebd-staging manual`

## Steps
1. **On your own machine:** download the dump you need from the backup bucket with a read-only R2 token (Cloudflare dashboard or any S3 client). Pick by timestamp (UTC).
2. Copy the `.dump.age` file and the owner's age key file to the host **for the duration of the restore only**:
   `scp medusa.dump.age owner.key deploy@<host>:/tmp/`
3. **On the host, stop the apps** (helper `dc`: [README.md](README.md)):
   ```sh
   dc stop medusa-server medusa-worker storefront
   ```
4. **Restore.** The script asks you to type the project name before it does anything:
   ```sh
   ~/tech-ecommerce/infra/scripts/restore.sh /srv/tmebd-staging medusa /tmp/medusa.dump.age /tmp/owner.key
   ```
   Use `payload` instead of `medusa` for the CMS database (stop `storefront-cms` too). A restore removes the rights of the shop's read-only role, so the script gives them again; if it says `the shop CANNOT read the CMS`, step 6 does it. It ends with `✔ restored medusa from …`.
   Before it replaces anything it checks that the backup can be read to its end, is not from a newer Postgres, and that the shop's role owns the extensions. The restore is one transaction. If it says `Nothing was changed`, the database still has its old data.
5. **Delete the key and the dump from the host:** `rm /tmp/owner.key /tmp/medusa.dump.age`
6. **Start the apps** by deploying the current version again (this also runs the smoke test):
   ```sh
   ~/tech-ecommerce/infra/scripts/deploy.sh /srv/tmebd-staging "$(cat /srv/tmebd-staging/current-release)"
   ```
7. **Rebuild search:** [search-reindex.md](search-reindex.md). The index still describes the data from before the restore.
8. **Check:** sign in to the admin, open a recent order, open a product on the shop, place a test order (staging).

## Things to know
- The dump must fit the code. A dump taken before a schema change needs the older release (deploy that version in step 6), or the newer release whose migrations then bring it forward.
- Step 6 makes a pre-deploy backup of the freshly restored database. That is harmless.
- **Unverified:** the storefront's page cache after a restore. If pages show data from before the restore, `dc restart storefront` and purge the Cloudflare cache for the zone.
- Losing the whole host: create a new one (`infra/README.md` §1–§2), restore the env file from `<project>/env/` (decrypt with the owner's key), run the first-install deploy, then restore both databases as above. **Unverified end to end.**
