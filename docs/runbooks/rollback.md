# Roll back a release

Source: `infra/README.md` §3, `infra/scripts/deploy.sh`.

`deploy.sh` rolls back by itself when containers are unhealthy, the smoke test fails, or the API answered 200 from outside before the release and still answers 404 or 5xx a minute after it. Any other answer from outside, or none, is only a warning ("MANUAL CHECK NEEDED"): open the shop in a browser then. Use this runbook when a release passed those checks but is still bad (wrong prices shown, checkout broken, errors for customers).

**Decide first: is the database the problem?**
- **Code only** (a bug, a broken page): roll the code back. Orders placed meanwhile are kept. Do this.
- **Data damaged** by the release (a migration or script changed rows wrongly): rolling the code back does not repair it. You need [restore.md](restore.md), which **loses every order and change made since the pre-deploy backup**. That is the owner's decision.

## Roll the code back
```sh
cat /srv/tmebd-prod/previous-release          # the version before this one
~/tech-ecommerce/infra/scripts/deploy.sh /srv/tmebd-prod "$(cat /srv/tmebd-prod/previous-release)"
```
This is a normal deploy of the older version: it backs up first, runs that version's migrations (nothing new to apply), starts it and smoke-tests it.

Then check the shop and the admin by hand, and tell the team which version is live (`cat /srv/tmebd-prod/current-release`).

**The shop answers on the server but not from outside** (Cloudflare error 502 or 1033): look at the tunnel first. In Cloudflare → Zero Trust → Networks → Tunnels → Public hostnames, every hostname must go to `http://caddy:8080`, the only container the tunnel reaches (issue 1846). `dc logs cloudflared` says whether it is connected. A roll back to a release from before that network needs nothing extra: `TUNNEL_NET` in the env file is then not used, and the empty network that stays behind does no harm.

**The older release has an older Postgres** (`deploy.sh` stops and says so): it would start with the data from before the move. Take a release that has the same Postgres, or read "Going back" in [postgres-upgrade.md](postgres-upgrade.md): that loses orders.

**The shop goes offline after a server restart, weeks after a release** (cloudflared 2026.12 and newer): at every start, not only at a deploy, it looks up in DNS whether to fetch settings from `https://api.cftunnel.com` first. Cloudflare has this off (24 Dec 2026). If they switch it on and the server cannot reach that address, `dc logs cloudflared` shows it trying again and again, and `deploy.sh` is not running, so nothing rolls back by itself. Allow outgoing HTTPS to that address, or deploy a release that has cloudflared 2026.11.2. From 2026.12 on it also needs TLS 1.3 to Cloudflare: a firewall that opens or limits TLS must let that through.

## If the bad release changed the database schema
The older code now runs against a newer schema. Often that works (new columns are ignored). If it does not:
1. Stay on the old version.
2. Restore the pre-deploy dump of the bad release: R2 `tmebd-prod/db/predeploy-<bad version>/<timestamp>/`, following [restore.md](restore.md).
3. Orders placed between the bad deploy and the restore are gone from the database. Before restoring, note them down from the admin or from the staff order-alert emails so they can be entered again by hand.

Rolling back one module's migration by hand (`npx medusa db:rollback <module>`, `apps/backend/README.md`) exists for our own modules. **Unverified** in the production image; do not try it on production first.

**Security builder packages (issue 609).** A release from before them cannot read a saved, shared or quoted door package. Before you go back to one, follow [security-builder.md](security-builder.md).

**Emails people stopped (`email_opt_out`, issues 1738, 1718).** Once anyone has used a stop link or the account switch:
- Never run the `down` of `Migration20261224233000` (module `shipping`, issue 483) to go back a release: it deletes every parcel update and note staff entered. An older release runs with the table there.
- Never run the `down` of `Migration20261224190000` (module `email_change`): it deletes the table, and with it every person's choice.
- Do not leave a release running that is older than the one that checks the table before alert and review request emails (issue 1718, part 2): it ignores the stops. If such a roll back cannot be avoided, first switch off email for back in stock, price drop and review request (admin → Settings → Notifications) and keep it off until the newer release is back.

**Switched-off CMS accounts (`users.disabled`, issue 580).** A normal roll back starts the older release on the newer schema and never runs a `down`. A release from before the account switch does not know it. Before you roll back to one:
1. List the switched-off accounts. In the CMS: Staff accounts, "Account switched off" ticked. If the older release is already running, its CMS does not show the switch; ask the database, with `dc` from [README.md](README.md):
   ```sh
   dc exec -T postgres psql -U postgres -d payload -Atc 'select email from public.users where disabled'
   ```
   Do not copy the addresses into `deploy.log` or an issue.
2. First unschedule the publishes those people have waiting: the older release would run them. This lists them; delete each one in the "Schedule publish" drawer of its article or page (or schedule it again in your own name):
   ```sh
   dc exec -T postgres psql -U postgres -d payload -c "select j.wait_until, j.input->'doc'->>'relationTo' as type, j.input->'doc'->>'value' as id from public.payload_jobs j join public.users u on u.id::text = j.input->'user'->>'value' where u.disabled and j.completed_at is null"
   ```
3. Set a new password on each of them, or block those people in Cloudflare Access ([cloudflare-access.md](cloudflare-access.md)).
4. Do not change CMS roles until the newer release is back: the older one does not save the change.

The stored values stay in the database and count again as soon as the newer release runs. When `deploy.sh` rolls back by itself and an account is switched off, it prints a reminder after the older release has started: do steps 1 to 3 right away.

**The shop's CMS pages (issue 586).** Only with the CMS on and `CMS_SHOP_DB_PASSWORD` set: a release from before the shop could read the CMS shows the texts and menus of its own release, **also pages that staff unpublished**. `deploy.sh` lists them in its last lines ("VISIBLE AGAIN"). A release from issue 1893 on keeps them 404. If one of them must not be public (withdrawn terms, an old refund rule), do not stay on that release.

## Afterwards
- `previous-release` now names the bad version. Do not "roll back" again without reading both files.
- Open an issue for the fix. The next release gets a new tag; never move a tag.
