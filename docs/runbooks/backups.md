# Backups: checking they run, the missing-backup email, retention

Source: `infra/scripts/backup.sh`, `infra/scripts/backup-freshness.sh`, `infra/README.md` §2 and §4. Issue 27. Restoring is in [restore.md](restore.md).

## What runs

| When (server time, Asia/Dhaka) | What | Log in `/srv/<project>/` |
|---|---|---|
| 02:00 every night | `backup.sh <env-dir> nightly`: both databases and the env file, encrypted, to the backup bucket (`db/daily/`, `db/weekly/` on Sundays, `db/monthly/` on the 1st) | `backup.log` |
| Before every deploy | The same, to `db/predeploy-<version>/` | `deploy.log` |
| Minute 30 of every hour | `backup-freshness.sh <env-dir>`: emails `ALERT_EMAIL_TO` when the last successful **nightly** backup is older than 26 hours | `backup-freshness.log` |

- A nightly run that uploaded everything writes `/srv/<project>/backup.last-success`. That file's age is what the hourly check reads: the server's R2 token can only write, so it cannot list the bucket.
- A pre-deploy or manual backup does not count, so a nightly job that stopped is not hidden by a deploy.
- A new installation is not reported before its first night: with no `backup.last-success` yet, the 26 hours count from the check's first run.
- The backup key must be a **classic** age key: `BACKUP_AGE_RECIPIENT` starts with `age1`, not `age1pq1`. The servers' `age` cannot use the newer kind, and then no backup is made. How to make one: `infra/README.md` §2 step 3.
- One email per 24 hours while it stays stale. The mail goes the same way as the log alerts (`ALERT_*` in the env file, any SMTP account). Change the limit with `BACKUP_MAX_AGE_HOURS` in the env file.
- The check runs on the server, so it says nothing when the whole server is down. That case is caught from outside: the uptime probes ([monitoring.md](monitoring.md)) and, if set, the `HEARTBEAT_URL` dead-man switch that `backup.sh` pings after each success.

## Turning the check on

**New installation:** nothing to do. The first deploy installs the three cron lines.

**An installation that was deployed before this check existed** (the cron lines are only written on a first install). Once, on the host as the deploy user, after the clone in `~/tech-ecommerce` is on a release that has the script:

```sh
P=<project>                                   # the installation folder name under /srv
( crontab -l | grep -vF "backup-freshness.sh /srv/$P "
  echo "30 * * * * $HOME/tech-ecommerce/infra/scripts/backup-freshness.sh /srv/$P >> /srv/$P/backup-freshness.log 2>&1" ) | crontab -
crontab -l                                    # three lines for this installation: backup, log-alerts, backup-freshness
~/tech-ecommerce/infra/scripts/backup-freshness.sh /srv/$P; echo "exit $?"   # 0 = fresh (or the clock just started)
```

This only adds a cron line and reads files; it changes nothing in the shop. **Unverified on a host** (tested in CI with a made-up installation folder: `infra/scripts/test-alerts.sh`).

To see the email once: `BACKUP_MAX_AGE_HOURS=1` in the env file, wait for the next run after the backup is an hour old, then remove the line. Do this only when the owner expects the email.

## The email arrived: "no successful backup for N h"

1. `tail -50 /srv/<project>/backup.log`. The last lines say why the nightly run stopped. Usual causes:
   - `postgres of <project> is not running`: the stack was down at 02:00 ([incident.md](incident.md)).
   - an `rclone` error: the backup token was rotated or deleted, or the bucket name or endpoint in the env file is wrong ([rotate-secrets.md](rotate-secrets.md), `BACKUP_R2_*`).
   - an `age` error about the recipient: the key in `BACKUP_AGE_RECIPIENT` is not a classic one (it starts with `age1pq1`) or was copied wrongly. Make a new pair: [rotate-secrets.md](rotate-secrets.md), "Backup encryption".
   - `.env must be mode 600`: someone edited the env file and left other permissions (`chmod 600`).
   - nothing new in the log at all: the cron line is gone (`crontab -l`) or the host was off at 02:00.
2. Fix the cause, then take a backup by hand: `~/tech-ecommerce/infra/scripts/backup.sh /srv/<project> manual`. It must end with `✔ backup …`.
3. A manual backup does not clear the alert (only a nightly run does). Either wait for 02:00, or run the nightly kind by hand once: `~/tech-ecommerce/infra/scripts/backup.sh /srv/<project> nightly`. The next hourly check then logs `recovered`.
4. Write what happened in the launch log or the issue.

## Retention: R2 lifecycle rules (owner, Cloudflare dashboard)

`backup.sh` never deletes: its token cannot. Old backups are removed by **lifecycle rules on the backup bucket**, set once per installation in the client's Cloudflare account.

**Status: not set on any installation yet (24 Dec 2026).** Until they are, every backup is kept and the bucket grows. Tick this off in issue 27 when done, per installation.

Cloudflare dashboard → R2 → the backup bucket → Settings → Object lifecycle rules → Add rule (**menu names unverified**). One rule per row, action "Delete objects after":

| Rule name | Prefix | Delete after | Gives |
|---|---|---|---|
| daily | `<project>/db/daily/` | 7 days | 7 daily backups |
| weekly | `<project>/db/weekly/` | 28 days | 4 weekly backups |
| monthly | `<project>/db/monthly/` | 180 days | 6 monthly backups |
| predeploy | `<project>/db/predeploy-` | 30 days | pre-deploy snapshots of the last month |

- `<project>` is the installation folder name (`COMPOSE_PROJECT_NAME` in the env file). A prefix is plain text, with no wildcard.
- **No rule on `<project>/audit/`**: audit history is kept (it has its own bucket lock, `infra/README.md` §2).
- `<project>/env/` (encrypted copies of the env file, one per backup) has no agreed retention yet: leave it without a rule until the owner decides.
- If the bucket also has **bucket locks** on the `db/` prefixes (`infra/README.md` §2), each lock must be no longer than the rule for the same prefix, or the delete is refused until the lock ends.

**Check a week later:** in the bucket, `<project>/db/daily/` holds 7 or 8 timestamp folders, and none older than 8 days.

## Checking by hand that backups run

- On the host: `cat /srv/<project>/backup.last-success` (timestamp in UTC and the kind), `tail -5 /srv/<project>/backup.log`.
- In the bucket (Cloudflare dashboard, or an S3 client with a **read** token on your own machine, never on the server): a new folder under `<project>/db/daily/` every morning, holding `medusa.dump.age` and `payload.dump.age`.
- A backup only counts once a restore of it has worked: [restore.md](restore.md).
