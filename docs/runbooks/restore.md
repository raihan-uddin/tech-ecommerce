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
   The host decrypts with its own `age`, so the key must be a classic one (`AGE-SECRET-KEY-1…`, not `AGE-SECRET-KEY-PQ-1…`). A backup made for the other kind can only be decrypted with `age` 1.3.0 or newer.
3. **On the host, stop the apps** (helper `dc`: [README.md](README.md)):
   ```sh
   dc stop medusa-server medusa-worker storefront
   ```
4. **Restore.** The script asks you to type the project name before it does anything:
   ```sh
   ~/tech-ecommerce/infra/scripts/restore.sh /srv/tmebd-staging medusa /tmp/medusa.dump.age /tmp/owner.key
   ```
   Use `payload` instead of `medusa` for the CMS database (stop `storefront-cms` too). A restore removes the rights of the shop's read-only role, so the script gives them again; if it says `the shop CANNOT read the CMS`, step 6 does it. It ends with `✔ restored medusa from …`.
   Work in `tmux`. The backup goes into a new database beside the live one. Only when it is complete do the two change names, in one step. Until then the live data is not touched, also after Ctrl+C or a lost connection.
   - The script refuses to start while the apps run: orders placed during the restore would be lost.
   - It names what earlier restores left behind, and how to delete it.
   - It needs free disk: twice the database plus the unpacked backup. It checks this itself.
   - Look at the line `newest migration`. If the backup and the live database differ, see "The dump must fit the code" below.
   - **The last lines say which data the shop has now** and what to do next. They are also in `/srv/tmebd-staging/deploy.log`. `✖ NOT restored` means: the old data is still live, start the shop again (step 6) or repair the cause and try again.
5. **Delete the key and the dump from the host:** `rm /tmp/owner.key /tmp/medusa.dump.age`
6. **Start the apps** by deploying the current version again (this also runs the smoke test):
   ```sh
   ~/tech-ecommerce/infra/scripts/deploy.sh /srv/tmebd-staging "$(cat /srv/tmebd-staging/current-release)"
   ```
7. **Rebuild search:** [search-reindex.md](search-reindex.md). The index still describes the data from before the restore.
8. **Check:** sign in to the admin, open a recent order, open a product on the shop, place a test order (staging).
9. **Delete the old data.** It is still there as the database `medusa_before_<time>`. It holds customer data, and a customer who is erased later stays in it ([personal-data-requests.md](personal-data-requests.md)). Once everything is checked, **after a few days at the latest**, run the `DROP DATABASE` command that the script printed (also in `deploy.log`). This cannot be undone.

**Wrong backup?** Until step 9 the old data can come back: stop the apps and run the `ALTER DATABASE` command that the script printed, then step 6. Orders placed after the restore are then in the other database (`medusa_restore_<time>`): note them down first, and delete that database too. For the CMS (`payload`), the shop cannot read it from then on until the deploy of step 6 has run.

**Images of the CMS (`payload`).** A restore does not touch the image files in the bucket. Images added after the backup have files there, but no entry in the restored database. The CMS keeps these files while the old database `payload_before_<time>` (or `payload_restore_<time>`) exists. **After step 9 they are deleted for good:** the daily check names them in the log first and deletes them a day later. Upload the images you still need again before step 9.

## Things to know
- The dump must fit the code. A dump taken before a schema change needs the older release (deploy that version in step 6), or the newer release whose migrations then bring it forward.
- Step 6 makes a pre-deploy backup of the freshly restored database. That is harmless.
- **Unverified:** the storefront's page cache after a restore. If pages show data from before the restore, `dc restart storefront` and purge the Cloudflare cache for the zone.
- Losing the whole host: create a new one (`infra/README.md` §1–§2), restore the env file from `<project>/env/` (decrypt with the owner's key), run the first-install deploy, then restore both databases as above. **Unverified end to end.**
