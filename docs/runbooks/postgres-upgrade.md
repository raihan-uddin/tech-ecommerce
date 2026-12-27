# Move a shop to a newer Postgres

Source: `infra/scripts/upgrade-postgres.sh`, `infra/postgres/fingerprint.sql`. For whoever deploys the shop, once per installation. Production needs the owner's approval first.

Postgres 18 cannot open the files of Postgres 17. A release that brings a new major version of Postgres is therefore installed with `upgrade-postgres.sh` instead of `deploy.sh`. `deploy.sh` notices this before it changes anything, stops, and prints the command. After the upgrade, releases are deployed with `deploy.sh` as before.

**Why 18 and not 19 (Dec 2026):** 19.0 is five weeks old and has had no bugfix release yet, and our database driver is not tested against it. Version 18 is supported until November 2030.

## What the shop notices

- **Closed for about 2 to 8 minutes; plan for 15.** Visitors see the "back in a few minutes" page, and for the last part of it Cloudflare's own error page. `api.` and `admin.` answer with an error. Payment companies and couriers send their messages again later.
- Do it at a quiet hour, but **not between 01:45 and 02:30 Asia/Dhaka**: the nightly backup runs at 02:00.
- Nobody should work in the admin or the CMS while it runs. What was typed but not saved is lost.

Measured in the rehearsal (made-up data: 21,892 orders, 1,200 products, databases of 107 MB together), on a developer's computer that was also doing other heavy work. **No server has been measured yet.**

| Shop closed for | Computer | What happened |
|---|---|---|
| 79 to 136 s (nine runs) | calm; three of them on a virtual server with 4 cores and 8 GB | upgrade |
| 172 and 189 s | busy | upgrade |
| 429 to 469 s (three runs) | very busy | upgrade |
| 107 to 183 s (eight runs) | calm | connection lost or Docker restarted during the migrations; smoke test failed; the new volume could not be marked. It went back by itself |
| 79 to 443 s (seven runs), 820 s (one) | busy to hardly moving | something failed on purpose, and it went back by itself |
| 294 s | busy | a real fault, repaired since: the new Postgres needed longer to stop than Docker waited. It went back by itself |
| 46 to 212 s (eleven runs, the whole command) | calm to very busy | `--back` later |

Most of the time goes into stopping and starting the programs, the migrations and the smoke test. Copying the data took 7 to 23 s (89 s in the first run), comparing it 14 to 90 s. Only these two grow with the shop's data.

**Disk:** twice the size of the databases plus 1 GB (1.3 GB for the shop above), and the new images. The old data stays until somebody deletes it.

## Before you start

- The shop runs normally and the last `deploy.sh` ended with ✔.
- `age-keygen` is on the server (`command -v age-keygen`; it comes with the `age` package). The script uses it to open its own backup again.
- Free disk: the script needs twice the size of the databases plus 1 GB, and checks this itself. The new images come on top, as with any release.
- `~/tech-ecommerce` is on the newest `main`. **Never deploy from an older clone after this:** the older `deploy.sh` does not know the check.

## The upgrade

Run it in `tmux`. Without it, a lost SSH connection stops the upgrade: it then goes back by itself (tested at three points), but the shop was closed for nothing. When the release is just starting, it first waits for that to end.

```sh
tmux new -s postgres
cd ~/tech-ecommerce && git fetch --tags && git checkout main && git pull
infra/scripts/upgrade-postgres.sh /srv/<client>-prod <version>
```

It stops at once when data from before a restore is still there: delete that first ([restore.md](restore.md), step 9).

What it does:

1. **Shop open:** checks the versions (Docker's too), the free disk space, that everything runs, that nothing is in the database which it would not carry over, that no published product would disappear from the shop ([medusa-upgrade.md](medusa-upgrade.md)), and with `ADMIN_ACCESS=off` that all staff have two-factor and the CMS has an account. Then it asks for the project name.
2. **Shop open:** makes a backup as before every deploy, opens it again and reads it to the end. Starts the new Postgres beside the old one, on a **new volume** (`<project>_postgres-data-18`).
3. **Shop closed:** stops everything that writes, copies the data, and compares both sides: the rows of every table (number and content), sequences, extensions, roles and their rights (the CMS role and the audit owner too), settings and collation.
4. **Shop closed:** starts the release on the new Postgres and runs the smoke test. Medusa's worker and the CMS's scheduled publishing stay off, so no email goes out and no job is taken from the queue. The old tunnel runs, with the "back in a few minutes" page, until the new release's own containers are made; it is stopped before they start, so no visitor reaches them.
5. **Opens the shop**: marks the new volume as the shop's data, starts the tunnel, the worker and the CMS's jobs, checks it from outside, and checks half a minute later that the worker keeps running and that the database, Redis and the shop's address answer.

It ends with `✔ <project> runs <version> on Postgres 18; the shop was closed for … s`.

**If anything fails before step 5, it goes back by itself** and says so: the old version starts again on the old volume, which was only read. Nothing is lost: nobody could order in between, and waiting jobs are still in the queue. Read the line with ✖ in `/srv/<client>-prod/deploy.log`, repair the cause, run it again. 

**From step 5 on it never goes back by itself**, because orders, payments and emails may already be on the new version. If something fails then, it starts what is missing, stays on Postgres 18 and says so. Look at the shop first; `--back` is your decision.

Before the old version starts, the script removes every program of the shop that is still alive, a migration after a lost connection for example: it would go on in the old database. If one cannot be removed, the shop **stays closed**, and the script says which one and what to do. It stays closed too when the mark that says which volume is the shop's cannot be written or read (a full disk): the line in `deploy.log` has the next command.

**If only Docker restarted**, wait: the script notices it and goes back by itself.

**If the server itself went down in the middle**, nothing goes back by itself. The shop stays closed after the restart: the old programs do not start again. First remove what may be left of the new release, then start the version that has the shop's data:

```sh
DIR=/srv/<client>-prod
P=<project>
docker ps -aq -f label=com.docker.compose.project=$P -f label=com.docker.compose.oneoff=True | xargs -r docker rm -f
for s in medusa-server medusa-worker storefront storefront-cms cloudflared; do
  docker ps -aq -f label=com.docker.compose.project=$P -f label=com.docker.compose.service=$s
done | xargs -r docker rm -f
docker rm -f $P-postgres-upgrade   # "No such container" is fine
~/tech-ecommerce/infra/scripts/deploy.sh $DIR "$(cat $DIR/current-release)"
```

This takes one to two and a half minutes. `deploy.log` can end with "THE SHOP STAYS CLOSED: programs of the shop could not be removed" when the server was restarted in the normal way: the same commands are the answer. Tried on 27 Dec 2026 on a virtual server: the power cut while copying, during the migrations, right at the opening and 8 s after it, and a normal restart during the migrations. No order was lost, and the waiting jobs ran afterwards.

If `deploy.sh` stops and says that the data is in Postgres 18, the opening had begun: deploy the new version instead. If that one fails, the shop stays closed: the old version is not started on the old data. Repair the cause and deploy the new version again.

If it stops with `Failed to acquire lock for key "migration-scripts-running"`, the server went down during the migrations: Medusa's lock stays in Redis for up to 60 minutes. What to check and how to delete it: [deploy.md](deploy.md), the entry with that message.

## Afterwards

- Open the shop, search for a product, place a test order, log in to the admin and the CMS.
- Look at the "background jobs" and order emails of the last hour: a job that was running when the shop closed runs again.
- The first nightly backup after it: check that it arrived ([backups.md](backups.md)).

## Going back

**Within the script** nothing is lost. **Later, after the shop was open on the new version**, going back means the data from before the upgrade:

> **Lost for the shop:** every order, payment, customer account, stock and price change, setting, review and CMS text made since the upgrade. A backup of them is made, but they do not come back into the shop by themselves.

So first ask whether it is needed at all. A fault in the shop's code is repaired by an older release that also has Postgres 18, without losing anything ([rollback.md](rollback.md)). Going back to Postgres 17 is for a fault in the database itself, and it is the owner's decision.

```sh
infra/scripts/upgrade-postgres.sh /srv/<client>-prod --back
```

It says how many orders would be lost and asks for the project name. Then it closes the shop, writes the numbers of those orders to `orders-since-postgres-upgrade-<time>.txt`, makes a backup and starts the old release on the old volume. Then:

1. Rebuild search ([search-reindex.md](search-reindex.md)): it still has the newer products and prices.
2. Enter the orders again by hand from the list and the staff order emails. Compare the payments with the bKash, Nagad and SSLCOMMERZ accounts, and the parcels with the couriers: those companies still have them. New orders get the same numbers a second time, so tell customers which number counts.
3. Redis is not taken back: jobs from the time on the new version still wait there. They can name an order that the old data does not have; such a job fails and is logged, for up to 7 days. Medusa's lock on migrations stays there too: an upgrade tried again soon after an interrupted one can stop with "Failed to acquire lock" for up to 60 minutes ([deploy.md](deploy.md)).
4. The audit log's chain ends earlier than the last backup noted ([audit-db-role.md](audit-db-role.md)). That is expected here; write down the date and the reason.

To try the upgrade again later, first delete the volume that was left (next section).

## Deleting the old data

Keep it for about two weeks. It needs the space of the old database. Then:

```sh
infra/scripts/upgrade-postgres.sh /srv/<client>-prod --remove-unused
```

It shows which volumes the shop does not use and deletes one only after you typed its full name. After that there is no `--back` any more, only the backups. The old volume also holds customer data, so do not keep it for longer than needed.

## "Two Postgres volumes … nothing says which one the shop uses"

A volume of the new version exists that this script did not make, for example because a release was started by hand with `docker compose up`. Do not guess and do not delete anything. Look into both (`docker volume ls`, the newest orders in each) and ask the lead.

## Developers: the local database

`compose.yaml` has Postgres 18 with a volume of its own (`postgres-data-18`), so `docker compose up -d` starts an **empty** database, and the old one stays in `postgres-data`. Either seed again (README), or bring your data along. Before you pull this change, with the old container still running:

```sh
docker compose exec -T postgres pg_dumpall -U technova > ~/technova-17.sql   # a private file, not in the repo
```

After pulling:

```sh
docker compose up -d postgres
docker compose exec -T postgres psql -U technova -d postgres < ~/technova-17.sql
```

"already exists" for the role `technova` and the databases the first start made is fine. The old volume can go when you no longer need it: `docker volume rm technova_postgres-data`.
