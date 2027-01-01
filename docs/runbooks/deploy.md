# Deploy a release

Source: `infra/README.md` §3, `infra/scripts/deploy.sh`. First install of a new host or installation: `infra/README.md` §1–§2 (not repeated here).

**Before you start**

- The change is merged to `main` and CI is green.
- For production: the owner has approved this version, and it has been checked on staging.
- Docker on the server is new enough: `docker compose version` says **5.0.2 or newer** and `docker version --format '{{.Server.Version}}'` says **25 or newer**. Older ones report a good release as failed, or cannot read the compose file, so `deploy.sh` stops before it changes anything. Going back to an older release is not stopped, but with an old Compose it will probably fail and start the newer release again: update Docker first. Update: `sudo apt-get update && sudo apt-get install docker-compose-plugin docker-ce docker-ce-cli` (a newer engine restarts every container).
- **The shop is away for one to two minutes** at the switch, all of it: every container is replaced, one after the other (rehearsed on 24 Dec 2026: 55 to 80 s). Deploy when the shop is quiet.
- A lost SSH connection (or Ctrl+C) does not stop `deploy.sh`: it goes on to the end, also with a roll back. Sign in again and read `deploy.log`; everything it printed is in `deploy-output.log`. Run it inside `tmux` anyway (`tmux new -s deploy`, later `tmux attach -t deploy`), so that you keep the screen. A second deploy at the same time is refused.
- **Stop a deploy** on purpose: `deploy.sh` prints the command at its start, `pkill -TERM -s <number>`, and again at Ctrl+C. It is also in `deploy.log`. Use it only while the last line of `deploy.log` is not `deploy.sh ended …`: later the number can belong to another program. The shop may then be off or half new: run `deploy.sh` with the version in `current-release` at once.
- **After every stop** the last line with an arrow (`→`) says what runs now and what to do, on the screen and in `deploy.log`.
- `deploy.log` ends with `deploy.sh ended, exit code 0` for a good deploy, any other number for a failed one. No such line: it is still running, or was stopped.
- If the server itself stopped in the middle, the shop can stay off: run `deploy.sh` again with the version in `current-release`.

## Steps

1. **Tag the release.** Pick the number by the rule in [RELEASE.md § Versions](../RELEASE.md#versions) (new feature or migration → MINOR, fixes only → PATCH). On `main`: `git tag vX.Y.Z && git push origin vX.Y.Z`. The tag starts `.github/workflows/release.yml`, which builds the images and pushes them to GHCR. Wait until it has finished (`gh run watch`); arm64 images are slow.
   If a changed release workflow itself fails, no revert is needed: `gh workflow run release.yml --ref v0.35.2 -f tag=<new tag>` builds the new tag with the workflow file of `v0.35.2`, which is known to work (not tried yet).
2. **Staging.** On the host as the deploy user:
   ```sh
   ~/tech-ecommerce/infra/scripts/deploy.sh /srv/tmebd-staging vX.Y.Z
   ```
   The script takes the `infra/` folder from the tag, pulls the images, backs up both databases to R2 (`db/predeploy-vX.Y.Z/`), starts the release's Postgres, Redis and Meilisearch (the database is away for some seconds), runs the Medusa migrations, starts everything and runs the smoke test. If containers are not healthy or the smoke test fails, it starts the previous release again and exits non-zero.
3. **Check staging by hand:** home page, one category, one product, add to cart, a test order, sign in to the admin. Check `dc ps` shows every service healthy.
4. **Production, after the owner's yes:** first check that an Owner can sign in to the live admin. From the release with support access (issue 291) on, our support can sign in only after an Owner has given it access there.
   ```sh
   ~/tech-ecommerce/infra/scripts/deploy.sh /srv/tmebd-prod vX.Y.Z
   ```
5. **After the deploy**
   - The last line must read `✔ vX.Y.Z is live on tmebd-prod`. The log is `/srv/tmebd-prod/deploy.log`.
   - Reindex search if the release changed products, attributes or the indexed document: [search-reindex.md](search-reindex.md). Changed search settings are applied by the worker itself within five minutes.
   - **Launch check:** the storefront container must have `MEILISEARCH_HOST` and `MEILISEARCH_SEARCH_KEY` set (compose sets the host; the key comes from `MEILI_SEARCH_KEY` in the env file). Without them category pages silently use the Store API fallback and the spec facets (Resolution, Audio, price range) do not show. Check: open a camera category on the live shop and confirm the Resolution filter shows.
   - **Once per shop, after the first release with #1845 and #1921:** run the two read-only queries for cash orders ([half-cancelled-orders.md](half-cancelled-orders.md), sections 3 and 4) and send **both results to the Owner**, also when a list is empty. They change nothing. The results hold order numbers and amounts: do not put them on GitHub.
   - **Once per shop, after the first release with "cash is recorded once" (#1921):** run the read-only query in [half-cancelled-orders.md](half-cancelled-orders.md), section 6, **right after the deploy, before staff record any cash**, in the same way.
   - Open the shop and the admin once. If error tracking is on, watch for new errors for 15 minutes.
   - **No internal headers** (Caddy strips them, `infra/caddy/Caddyfile`; CI checks Caddy alone, this checks the whole path). From any machine, through Cloudflare:
     ```sh
     for u in https://<domain>/ https://<domain>/no-such-page-xyz https://api.<domain>/health; do
       curl -s -o /dev/null -D - "$u" | grep -iE '^(via|x-powered-by|x-middleware-rewrite|x-nextjs-[a-z-]+):' && echo "LEAK on $u"
     done
     ```
     It must print nothing. `cache-control`, `vary`, `etag`, `content-security-policy` and `strict-transport-security` must still be there (`curl -sI https://<domain>/`). Then click through two pages and submit one form on the shop: navigation and forms must work as before (Next's router still gets the `x-nextjs-*` headers it reads on its own `RSC` and `Next-Action` requests).

## If it fails

- The script has already started the previous release again. Read the last lines of `deploy.log` and `dc logs`.
- **Migrations may already have run.** The old code then runs against the new schema. If the shop works, leave it and fix forward. If it does not, see [rollback.md](rollback.md).
- Running the same deploy twice is safe: it only restarts containers whose configuration changed.

## Notes

- A stopping backend container gets 20 s (`stop_grace_period`) to finish open requests and to send the last Cloudflare purges; Docker's own limit is 10 s. Usually it needs less than 8 s, so a deploy is at most 10 s longer than before, and only when something hangs.
- An env-file change (a new key, a rotated secret) takes effect with the next deploy of the same version.
- **Default staff roles (issue 2023).** When a release changes the rights of a default role, a step in the migration brings the change to the shop once.
  - **Output:** one line per changed role, such as `[roles] 2026-12-17-media-library: writer: added media.edit, media.view`. `[roles] …: nothing to change` means the shop already had it. Each change is also in the activity log (`role.defaults_update`, by the system).
  - **What a step touches:** only the rights it names, and only in default roles; roles the shop made itself are never changed. A right the step does not name stays as the shop has it. A right the step names is added to a role that lacks it, also when somebody took it away directly in the database before (the admin cannot take rights from a default role).
  - **A new shop** runs the steps before its store set-up: they find no roles and count as finished, and the set-up writes today's rights.
  - **Staff** have the new rights at once; menu entries appear after they reload the admin.
  - **A step fails:** the migration and the deploy stop before the switch and the running release stays. The step runs again with the next deploy.
  - **`Failed to acquire lock for key "migration-scripts-running"`:** a migration that was killed during the steps (not one that failed) leaves Medusa's lock in Redis for up to 60 minutes, and every deploy in that time stops with this message (tried on 25 Dec 2026 with a real Redis). First make sure no migration is still running: `docker ps --filter "name=$P-medusa-server-run" --format '{{.Names}} {{.Status}}'` prints nothing, and `deploy.log` ends with `deploy.sh ended`. Then wait, or delete the lock and deploy again: `dc exec -T redis redis-cli del medusa_lock:migration-scripts-running` (prints `1`).
  - **Rule for a step that removes a right:** the step runs before the switch, while the old release still serves, and stays done after a roll back. So remove a right only in the release after the one whose code stopped needing it.
    - `2026-12-25-support-access` (issue 291) is an exception and may run in its own release: it takes two rights (`settings.edit`, `integrations.keys.edit`) only from the Developer role, our support account, which is off in normal use. No other role loses anything. Until the switch, and after a roll back, support cannot save settings or integration keys; the Owner can.
  - **Never change, rename or reuse a released step file;** add a new one. Medusa remembers finished steps by file name.
  - `2027-01-01-sales-reports` (issue 452, file `20270101-default-roles-sales-reports.ts`) adds `reports.view` (Insights sales reports) to Owner, Manager and Accounts. It only adds: a role that has it already is left as it is, a second run prints `nothing to change`, and no right is taken away.
  - To see what a shop has stored (role keys, number of staff and right keys; no names), with `dc` from [README.md](README.md):
    ```sh
    dc exec -T -e PGOPTIONS="-c default_transaction_read_only=on" postgres psql -U postgres -d medusa -Atc "select r.key, r.is_default, (select count(*) from public.staff_user_role u where u.role_id = r.id and u.deleted_at is null), coalesce(string_agg(p.permission_key, ',' order by p.permission_key), '') from public.staff_role r left join public.staff_role_permission p on p.role_id = r.id and p.deleted_at is null where r.deleted_at is null group by r.id order by r.created_at"
    ```
- **One live account per mobile number (issue 2387).** The migration step `20270102-customer-phone-unique.ts` adds the unique index `IDX_customer_phone_account_unique` on `customer(phone)` for live accounts with a number (guests may share one).
  - **It stops** with `[customers] N mobile number(s) belong to more than one live account (customer ids …)` while two live accounts have the same stored number: nothing is changed and the running release stays. The owner decides each group (staff change one account's number), then deploy again. The message has customer ids only, no numbers.
  - While it fails, the migration steps after it (later releases' default-role steps and others) do not run either. So settle the listed groups before the next release that brings a migration step.
  - A lock that does not come within 5 seconds (a long write on `customer`) also stops it; deploy again.
  - **Undo** (the app's guards keep checking without it): `dc exec -T postgres psql -U postgres -d medusa -c 'DROP INDEX IF EXISTS "IDX_customer_phone_account_unique";'`
    - The index does not come back by itself: Medusa remembers the step as finished. To add it again: `dc exec -T postgres psql -U postgres -d medusa -c "delete from script_migrations where script_name like '20270102-customer-phone-unique%';"`, then run `db:migrate` (or deploy).
- **The CMS (Payload, issue 1303)** runs as the `storefront-cms` service, only with `COMPOSE_PROFILES=storefront,cms` in the env file. Before the first deploy with it: set `PAYLOAD_SECRET` (`openssl rand -hex 32`), `PAYLOAD_OWNER_EMAIL` and the five `PAYLOAD_S3_*` values (the CMS's own R2 bucket and token, `docs/sprints/cms-payload-plan.md` §9). Its migrations run when `storefront-cms` starts (after `deploy.sh`'s backup of `payload`). Then the owner opens `https://admin.<domain>/cms` and registers with `PAYLOAD_OWNER_EMAIL` **before** writers are added to the Access policy. A weak secret or a wrong setting keeps `/cms` a 404 and logs `CMS is off: …` in `dc logs storefront-cms`.
  - **Image storage:** all five `PAYLOAD_S3_*` values must be set. If one is missing, the CMS still starts, but new images are saved inside its container and are **lost at the next deploy** (or do not show, when only `PAYLOAD_S3_FILE_URL` is missing). `dc logs storefront-cms` then has one line `CMS image storage: …` at the start, and the deploy ends with `THE IMAGE STORAGE OF THE CMS IS NOT SET UP`. Both name the missing values. Add no images until they are set and the same version is deployed again. Images added before that must be uploaded again.
  - **The image storage fails or does not answer** (up to about 47 s: three tries of 15 s). The editor sees "The image was not deleted. Try again later." or "The image was not saved. …", and the entry stays as it was; trying again is safe. A failed upload can leave new files that no entry uses: `dc logs storefront-cms` names them in a line `CMS images: not saved, some may be in the storage: …`. The job of the next point deletes them after five minutes. They stay when the line `CMS images: these files stay there` follows (the database did not answer either). They also stay, without any line, when the CMS container was killed in the middle of an upload, or when the database failed at the very end of a save. Nothing links to such files. The CMS looks for them when it starts and then once a day (issue 2170). It first names files older than a day in a line `CMS images: no image uses these files, the check in a day deletes them: …`. The next check, a day later, deletes those that still have no image: `CMS images: deleted, no image used them: …`. After a restart it starts again with naming them.
  - **The bucket is only for the CMS.** A file that somebody puts into it by hand has no image either, and is deleted in the same way.
  - **A line that ends with `Nothing was deleted.`** The daily check stopped, for one of three reasons that the line gives:
    - `Is this the right database and bucket?`: more files in the bucket have no image than have one. Compare the CMS's database and the `PAYLOAD_S3_*` values with this installation's own.
    - `more than 20 at once`: the line names the files. When they are really not needed, delete them by hand in Cloudflare → R2 → the CMS's bucket.
    - `of a restore is still there`: the old database of a restore ([restore.md](restore.md), step 9). The check goes on once that database is gone.
  - **Old files of a replaced or cropped image** stay in R2 for one hour, because pages with their addresses can be at Cloudflare for some more minutes. Then a job in the CMS deletes them, never a file that an image still uses. When that fails it is tried again after 5, 10, 20, 40 and 80 minutes, and each time a line `CMS images: not deleted, still in the storage: …` names the files. After that it is tried once a day. If the line keeps coming, delete the named files by hand.
    - **The jobs run only in the `storefront-cms` container.** While it is stopped or the CMS is off, old files wait, and stay public; nothing is lost, and they are deleted within minutes after it is back. The same after a rollback to a release without this job: they wait until a newer release runs. Deleting an image with that older release does not delete its waiting old files.
  - **Deleting an image for privacy or legal reasons.** Deleting it in the CMS deletes the image, its sizes and its waiting old files from R2, or says that it did not. The shop's resized copies are kept up to 30 days at Cloudflare, so do **every** step, every time. (Not yet tried on a real server: part of the staging run, `docs/sprints/cms-payload-plan.md` §9.)
    - **To show a corrected picture instead** (a face or number plate made unreadable): do not crop or replace the image, the old file would stay public for an hour. Upload the corrected picture as a **new** image, put it in every article and author, then delete the old image with the steps below.
    1. Before deleting, write down the image's address and those of its smaller sizes (open them from the image's page in the CMS).
    2. Remove the image from every article, page and author, then delete it in the CMS.
    3. Check: Cloudflare dashboard → R2 → the CMS's bucket, search for the start of the image's name (up to `-v` and six characters). Nothing of this image may be left.
    4. Drop the shop's resized copies: `dc up -d --no-deps --force-recreate storefront` (the shop is away for some seconds).
    5. Caching → Configuration → Purge Cache → Custom Purge → Hostname: the image domain (`PAYLOAD_S3_FILE_URL`) and `<DOMAIN>`.
    6. Open each old address, and `https://<DOMAIN>/_next/image?url=<old address, URL-encoded>&w=640&q=75`, in a private window. None may show the image. If one does, repeat steps 3 to 5.
- `deploy.sh` itself is the copy in `~/tech-ecommerce` on the host; only the `infra/` folder it deploys comes from the tag. Before each deploy, put the clone on the release tag: `git -C ~/tech-ecommerce fetch -q --tags origin && git -C ~/tech-ecommerce checkout -q vX.Y.Z` (the clone sits on a tag, so `git pull` fails with "You are not currently on a branch"; seen 14 Dec 2026).
- Scripts run in the container take positional arguments: `docker compose exec -T medusa-server medusa exec ./src/scripts/<name>.js apply`. `medusa exec` rejects flags such as `--apply`.
- `deploy.sh` first checks the release's Compose file (`docker compose config`) and stops before touching anything if it is not valid. It also refuses a `DATABASE_URL` without `?sslmode=disable` (the migration would fail with "Knex: Timeout acquiring a connection").
- Before anything changes, `deploy.sh` looks (read only) for published products that are in no sales channel of the shop and stops when there are any, naming them; switched-off subcategories only give a warning ([medusa-upgrade.md](medusa-upgrade.md)).
- The steps of a first install, the smoke test and the catalogue load were run on 12 Dec 2026 in the full stack on a laptop (arm64, `infra/README.md` §8), not yet on a host.
- Releases tagged before the fix for #814 carry a Compose file that Docker Compose refuses (`mapping key "STOREFRONT_URL" already defined`). Deploy a tag cut after that fix. CI now checks the file on every pull request.

## The shop reads the CMS (issue 586)

Off until two things are in the env file: `COMPOSE_PROFILES=storefront,cms` and `CMS_SHOP_DB_PASSWORD` (`openssl rand -hex 32`, also in the vault; letters and digits only). Then the shop shows the guides, info pages and menus that are published in the CMS. An info page that was never published there still shows the text of the release. Set `CMS_REVALIDATE_SECRET` too.

`deploy.sh` then does this, in this order. Every failure is only a warning (`⚠⚠⚠` in the output and `deploy.log`), and the shop starts anyway:

1. It starts `storefront-cms` and waits up to 120 s for its newest migration.
2. It sets up `payload_shop`, the shop's own database role (`infra/postgres/payload-shop.sql`): it can read the published content and nothing else, with at most 8 connections. A table added later stays closed until it is in that file's list.
3. It logs in as that role, up to 5 times. If that keeps failing, the shop starts with CMS reading off: it shows the info pages and menus of the release. Pages that staff unpublished in the CMS **stay 404** and leave the menus and the sitemap. The last lines of the deploy then name the pages that differ and the command to run after the cause is fixed. The env file is not changed, so the next deploy tries again.
4. It starts the rest, sends the shop one signal to drop CMS pages from before, and opens every info page once.

| Message                                                     | What to do                                                                                                                                                             |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CMS database is not ready`                                 | `dc logs storefront-cms`; when it runs, deploy the same version again                                                                                                  |
| `CMS role could NOT be set up`                              | read the `ERROR` line above it. The rights stay as they were. `would have more rights than it should` names what is open: `REVOKE` it from `PUBLIC`, then deploy again |
| `WARNING: role payload_shop can also connect to database …` | somebody made a database by hand and it is open to every role: `REVOKE ALL ON DATABASE <name> FROM PUBLIC;`                                                            |
| `THE SHOP DOES NOT SHOW THE CMS` (last lines)               | the messages further up say why. Fix that, then run the command it names                                                                                               |
| `signal did not reach the shop`                             | nothing: after 10 minutes the shop refreshes by itself                                                                                                                 |

- The role setup also closes the databases `postgres` and `template1` to every role but the superuser. A new login for monitoring needs its own `GRANT CONNECT`. Install extensions such as `pg_stat_statements` in another database than `payload`.
- **CMS database down:** the shop keeps the last guides, pages and menus it has read. It does not go back to the release's text, so an unpublished page stays away. One rare case: a page unpublished just before the database went down can stay visible until it is back, if the shop had not read the CMS again.
- **The shop restarts while the CMS database is down:** it has nothing in memory, so until the database is back the info pages answer 500, and `/sitemaps/pages.xml` and `/sitemaps/bn.xml` answer 503 (search engines come back later). Then they work again by themselves. The home page, header and footer work, with the release's menus.
- **Switch it off:** empty `CMS_SHOP_DB_PASSWORD` and deploy. The shop shows the release's info pages again. Pages unpublished in the CMS stay 404: `deploy.sh` reads their list from the CMS's database at each deploy, also with the `cms` profile off. A page that staff unpublish or publish later counts from the next deploy. If `deploy.sh` warns that the list could not be read, their old text is visible: fix that and deploy again.
- **Switch the CMS itself off:** also take `cms` out of `COMPOSE_PROFILES`. The next deploy stops the `storefront-cms` container, also for after a reboot; its database stays, and so do pictures in an R2 bucket. To have it back, add `cms` again and deploy. **Without an R2 bucket** the pictures are in the container: they survive only if you switch the CMS on again with the same version.

## Database versions

A Postgres of one major version (17) cannot open the files of another (18, 19), and Meilisearch opens only files of exactly its own version. `deploy.sh` compares the files on the server with the images of the release **before it changes anything** and stops with one sentence when they do not fit; the shop keeps running. A new version of Postgres (first number) or Meilisearch (any number) is therefore never just a new tag in `infra/compose.prod.yaml`: the files have to be moved too. For Postgres that is `upgrade-postgres.sh`, run once per installation: [postgres-upgrade.md](postgres-upgrade.md). The check is in the `deploy.sh` that you run, so do not go back to an older clone in `~/tech-ecommerce` to deploy an older release.

## AVIF photos (issue 22)

Off by default: the image optimiser answers WebP. A switch per installation turns AVIF on for browsers that accept it (WebP for the rest). It is **fixed when the storefront image is built**, not read from the env file, because the image carries the Next.js config it was built with.

**When to turn it on.** AVIF photos are about a third smaller than WebP (Arvex hero banner at 1920 px: 29.6 KB against 44.0 KB). The cost is on the server, the first time each size of each photo is asked for: an encode takes 0.2 to 1 s against 0.03 to 0.2 s for WebP, and up to about 120 MB of memory against 26 MB; four can run at once (about 440 MB). The optimiser's cache is empty after every deploy, so these come in a burst. Leave it off on a host with 2 shared cores or no free memory. Measurements: `docs/qa/lighthouse-2026-12-24.md`.

**Turn it on (or off):**

1. GitHub → Settings → Secrets and variables → Actions → Variables: set `IMAGE_AVIF_CLIENTS` to the client ids that should have it, separated by spaces (for example the id of one client folder). Empty or missing = off for everyone.
2. Tag a release and deploy it as usual. Only the storefront image of the listed clients changes.

**After the deploy, check:**

- `curl -s -o /dev/null -D - -H 'Accept: image/avif,image/webp' 'https://<domain>/_next/image?url=<a photo URL from the page>&w=640&q=75'` shows `content-type: image/avif` (and `image/webp` with `-H 'Accept: image/webp'`). Use a GET, not `curl -I`.
- The same request a second time shows `cf-cache-status: HIT`.
- For the first hour: `docker stats` for the storefront container stays well under its memory limit (`STOREFRONT_MEM_LIMIT`, 1,536 MB by default) and the host is not swapping; the shop's pages still answer quickly while photos load for the first time. If not, clear the variable, release and deploy again: browsers and the edge fall back to WebP by themselves.

Locally and in CI (`next start`), the same switch is the environment variable `IMAGE_AVIF=on` at start.
