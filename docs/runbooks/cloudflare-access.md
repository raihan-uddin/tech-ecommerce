# Cloudflare Access (who can reach the admin)

Source: `docs/HANDOFF.md` §2 (owner decisions), `infra/README.md` §2, `infra/caddy/Caddyfile`, `infra/scripts/deploy.sh` (smoke test).

## What it does
- `admin.<domain>` (Medusa admin at `/app`, the content admin at `/cms`) sits behind Cloudflare Access. On **staging, every hostname** does, so the public never sees it.
- A person must pass two doors: **Access** (a one-time code sent to their email address) and then the **admin's own login** with their role. Access decides who may see the login page at all.
- The origin double-checks: Caddy answers **403** to any `admin.` request (including `/cms`) that did not come through Access. The deploy smoke test checks this on every release.
- The free plan covers up to 50 users. The Cloudflare account is the client's; we work in it with delegated access.
- **`panel.<domain>` (the new admin, issue 2308) is NOT behind Access** (owner decision, 31 Dec 2026): staff go straight to its own sign-in. Do not add `panel.<domain>` to the Access application; it is protected by the app's sign-in, Turnstile, account lockout and rate limits ([new-admin.md](new-admin.md)). On **staging** it is covered like every other hostname.
- **The check can be switched off** per installation with `ADMIN_ACCESS=off` in the env file (owner decision, 19 Dec 2026). See "Turning Access off" below for what that costs and the exact order.

The dashboard steps below are written from the design, not from a session in the dashboard: **menu names are unverified.**

## Automatic staff sync (owner, 18 Dec 2026)
Staff invited in the admin are let through Access by the shop itself. Switching an account off, deleting it or cancelling an invite takes the email out again, and a nightly job (04:15 Dhaka) removes invites that expired. The sync only removes emails it added itself: addresses typed into Cloudflare by hand (for example the owner's own) and every other rule stay as they are, and it never empties the group.

**One-time setup** (about 5 minutes, in the client's Cloudflare account; menu names unverified):
1. Zero Trust → Access → **Access groups** → Add a group: name `Shop staff`, rule *Include → Emails* → add the owner's own email (so the group is never empty) → Save. Open the group and copy its **ID** (a UUID).
2. Access → Applications → the application for `admin.<domain>` → its **Allow** policy → *Include → Access groups* → `Shop staff`. Keep any emails already there.
3. My Profile → API Tokens → Create token → Custom token: permission **Account · Access: Organizations, Identity Providers, and Groups · Edit (Write)**, account resources: this account only → Create. Copy the token (shown once).
4. Copy the **Account ID** (Zero Trust or the account home page, right side).
5. As the **Owner** (other roles see this card read-only): Admin → Settings → Business & legal → Integrations → **Cloudflare Access (staff sync)**: paste the account ID, the group ID and the token → Save. The admin runs a sync at once and says *"Staff emails are in step with Cloudflare Access"*, or that Cloudflare refused (check the three values and the token permission).

After that, invite people in the admin only. The audit log shows each sync as `staff.access_sync` (counts only). If the token is ever leaked: delete it in Cloudflare and save a new one ([rotate-secrets.md](rotate-secrets.md)).

## Give someone access (by hand, without the sync)
1. The owner (or the client's owner) confirms the person, their email address and their role.
2. Cloudflare dashboard → Zero Trust → Access → Applications → the application for `admin.<domain>` → its policy → add the email address. Content writers need it too (for `/cms`); it also shows them the Medusa login page, where they have no account.
3. Create their admin user with the right role (Owner does this in the admin; `apps/backend/README.md` "Staff roles").
4. Ask them to open `https://admin.<domain>`, enter their email, type the code from the email, then sign in.

Use the person's own address, never a shared mailbox: the Access log is the record of who came in.

## Remove someone (same day they leave)
With the sync set up, step 3 (switch the account off) also does step 1.

1. Remove their address from the Access policy of every application.
2. Zero Trust → the user → revoke their sessions, so an open browser stops working. **Unverified.**
3. Switch their admin account off (the Owner, in the admin). Removing Access alone leaves a working account behind it.
4. If they had server, vault, GitHub or Cloudflare account access: [rotate-secrets.md](rotate-secrets.md).

## When staff cannot get in
| What they see | Cause | Fix |
|---|---|---|
| Cloudflare page says the address is not allowed, or no code arrives | Address not in the policy, typed differently (alias, typo), or the email is in spam | Check the policy entry letter by letter; look in spam; codes expire quickly, ask for a new one |
| Plain `403` with no Cloudflare page | The request reached Caddy without passing Access: the hostname is not covered by an Access application, or the tunnel route changed | Check the application's hostname and the tunnel's public hostnames (`infra/README.md` §2). **Do not** remove the Caddy check to "fix" it |
| Access passes, then the admin says not allowed | Role or switched-off account | The Owner checks the user's role and that the account is on |
| Asked for a code again and again | Browser blocks Cloudflare's cookie, or the session length is very short | Allow cookies for the domain; check the application's session duration |
| Everyone is locked out | Access or Cloudflare outage, or the policy was emptied | Check Cloudflare's status page and the policy. The shop itself is not behind Access and keeps selling |

## Do not
- Do not add "everyone" or a whole email domain to the production policy.
- Do not add a bypass rule for an IP address to make something work; ask the lead.
- Do not publish any port on the host to reach the admin directly. The only way in is the tunnel.

## The origin checks the token (issue 676)
Caddy passes an `admin.` request on only after the `access-verify` service has verified its Access token: signature against the team's keys, issuer, AUD tag and expiry (`infra/README.md` §5a). It needs `CF_ACCESS_TEAM_DOMAIN` and `CF_ACCESS_AUD` in the env file.
- **Adding an Access application** for these hosts (or replacing one): add its AUD tag to `CF_ACCESS_AUD` (comma separated) and run `dc up -d access-verify` **before** staff need it; until then its tokens are refused.
- **Staff get a plain "Forbidden" page after the Access login:** `dc logs --since 15m access-verify`. `audience` = the AUD tag in the env file is not this application's; `issuer` = wrong team; `unknown key` = the team's keys could not be fetched (if it lasts, check outbound HTTPS from the host to `<team>.cloudflareaccess.com`: `dc exec access-verify node -e "fetch('https://<team>.cloudflareaccess.com/cdn-cgi/access/certs').then(r=>console.log(r.status))"`); `expired` = the clock on the host is wrong or the session ended (sign in again).
- **Every admin request answers 502:** the verifier is down (`dc ps access-verify`, `dc logs access-verify`). The admin stays closed until it is back: that is intended.

## Also make the tunnel check Access (security review L1, optional second layer)
On top of the origin check above, Cloudflare's tunnel can verify the token too. Switch on Access validation in the tunnel for `admin.<domain>`. `cloudflared` then refuses any request for those hostnames whose token is missing, expired, forged, or issued for another application, before it reaches Caddy.

The setting is `originRequest.access` on each of the two hostnames:

```yaml
ingress:
  - hostname: admin.<domain>
    service: http://caddy:8080
    originRequest:
      access:
        required: true
        teamName: <team>            # the Zero Trust team name: <team>.cloudflareaccess.com
        audTag:
          - <AUD tag of the Access application for admin.<domain>>
```

**Where it lives.** Not in this repository. `infra/compose.prod.yaml` runs `cloudflared` with a tunnel token (`CLOUDFLARED_TOKEN`), which makes it a remotely managed tunnel: its hostname list and these options are stored at Cloudflare. Set them in the dashboard (Zero Trust → Networks → Tunnels → the tunnel → Public hostname → edit `admin.<domain>` → Additional application settings → Access: on, then pick the Access application) or through the tunnel configuration API with the same fields. The AUD tag is on the Access application's overview page. The team name and AUD tags are identifiers, not secrets, but keep them with the installation's notes in the vault, not in git.

Do the shop host and `api.` **not** get this setting: they are public.

After changing it, on the host: `dc logs --since 5m cloudflared` must show the new configuration version without errors. Then run the check below. **Unverified: no tunnel exists yet; dashboard labels may differ.** Do this on staging first: with a wrong AUD tag every admin request is refused.

## Check after any change
From a browser that is **not** signed in: `https://admin.<domain>/app` must show the Access login, never the admin. On the host, the deploy smoke test covers the origin side (`admin.<domain>/app` and `admin.<domain>/cms` → 403 without a token and with a well-formed fake one).

## Turning Access off (owner decision, 19 Dec 2026)
The owner found the emailed one-time code too much friction and chose to take Access away from **Medusa's admin** (`admin.<domain>/app`). **The CMS (`/cms`) stays behind Access in every mode:** Payload has no second factor (security review of #1474). With `ADMIN_ACCESS=off`, Caddy still checks the Access token on `/cms`, `/cms/*` and `/_next/*`.

**What it costs.** Without Access, anyone on the internet can open Medusa's login page and try passwords. Its own login, with two-factor for every staff account, becomes the door. What stays in place, in both modes:
- Staff sign-in per IP (an IPv6 client counts by its /64): `POST /auth/user/emailpass` and `POST /auth/session` each allow 10 a minute and 40 an hour (any answer; never below the failed-login limit; on `/auth/session` only requests with a token count, core refuses the rest first).
- Failed staff logins: 10 per IP in 15 minutes (then 429). The lockout (issue 288): 5 wrong passwords for one email **from one network** (IPv4 /24, IPv6 /64) in 15 minutes lock that email for that network for 15 minutes; 50 from all networks together lock it everywhere for 15 minutes. So someone failing on purpose from elsewhere cannot lock the owner out from the shop's own connection. A locked sign-in is answered exactly like a wrong password (never "locked"). The numbers are the Owner-only setting `staff_login`; an Owner sees and clears a lock in Roles & staff (**Unlock**).
- Two-factor (`POST /auth/mfa/*`): 5 a minute and 20 an hour per IP. Medusa voids a sign-in's two-factor challenge after 5 wrong codes and after 5 minutes (pinned in `apps/backend/medusa-config.ts`).
- "Forgot password" (`POST /auth/user/emailpass/reset-password`): 10 per IP and 3 per email in 15 minutes. Creating a sign-in (`POST /auth/user/emailpass/register`, used when accepting an invite): 5 per IP an hour. `POST /auth/verification/*`: 10 per IP in 15 minutes. All in `apps/backend/src/api/middlewares.ts`.
- CMS (behind Access anyway): login 5 a minute and 20 an hour per IP, "Forgot password" 10 per IP and 3 per email in 15 minutes (`apps/storefront/src/payload/login-limit.ts`), plus Payload's lock of an account after 5 failed attempts.
- The admin stays on its own host: `api.` and the shop host answer 404 for `/app`, `/admin/*`, `/auth/user/*`, `/auth/session` and `/cms*`, as before.
- `admin.<domain>` is never indexed: `X-Robots-Tag: noindex, nofollow` on every answer and a `robots.txt` that disallows everything.

**Two-factor for every staff account (do this first).** Medusa 2.23 has staff two-factor sign-in (an authenticator app, TOTP). Each person sets it up; the Owner can require it per role (Settings → Roles & staff → *Two-factor required*, off at first). The check in step 3 counts everyone, whatever their role requires.
1. Put `AUTH_MFA_ENCRYPTION_KEY` in the env file (`openssl rand -hex 32`, kept in the vault) and deploy. **Never change it afterwards**: the codes from the app of enrolled staff stop working, and only their recovery codes still let them in. Changed by mistake: put the old key back and deploy. `deploy.sh` refuses `ADMIN_ACCESS=off` without it.
2. Every staff member enrols in the admin (their profile → **Two-factor authentication** → **Enable**) and keeps the recovery codes.
3. `deploy.sh` refuses `ADMIN_ACCESS=off` while any staff account has no two-factor (or the count cannot be read), naming how many. Enrol them, or switch off or delete the accounts. Only the owner may override it, with `ADMIN_ACCESS_ALLOW_NO_MFA=yes` in the env file; every deploy then logs `⚠⚠⚠ ADMIN_ACCESS_ALLOW_NO_MFA=yes: admin. is open to the internet while N staff account(s) have no two-factor sign-in`. Remove the line once everyone has enrolled.

**Owner checklist before switching off.**
- [ ] Every staff account has a long, unique password (a password manager; never reused elsewhere).
- [ ] Unused accounts are switched off or deleted (Admin → Settings → Staff), waiting invites that are not needed are cancelled.
- [ ] Every staff account has two-factor (above).
- [ ] The CMS has the owner's account (`deploy.sh` refuses `ADMIN_ACCESS=off` while the CMS runs with no account: its first visitor could create the owner).
- [ ] The zone's one Cloudflare rate limiting rule is set exactly as in `infra/README.md` §5b (it covers search, the public API and the sign-in paths together: 50 requests in 10 seconds per IP → Block for 10 seconds). It is a first line against a flood in front of our own, stricter limits; the Free plan has no room for a second rule:
      `(http.request.uri.path wildcard "/search") or (http.request.uri.path wildcard "/bn/search") or (http.request.uri.path wildcard "/store/*") or (http.request.uri.path wildcard "/auth/*")`

**Order (do not change it: the wrong order locks everyone out, or leaves the admin open without warning).**
1. **Deploy a release that has the switch** (this change) with `AUTH_MFA_ENCRYPTION_KEY` set. Nothing changes yet: `ADMIN_ACCESS` defaults to `on`. Staff enrol two-factor (through Access, as today).
2. **Owner, in the Cloudflare dashboard:** make sure an Access application covers **`admin.<domain>/cms`** on its own (a path-scoped application; its AUD tag in `CF_ACCESS_AUD` in the env file, comma separated with the existing one). Without it, the CMS stops working once step 4 removes the host-wide application.
3. **Owner or lead, on the server:** add `ADMIN_ACCESS=off` to `/srv/<project>/.env` (mode 600 stays) and run the deploy again for the same version (`infra/scripts/deploy.sh /srv/<project> <current version>`). Production deploys need the owner's approval. Caddy reads `ADMIN_ACCESS` when its container starts: the deploy recreates it (by hand: `dc up -d caddy`; a `caddy reload` is **not** enough). The smoke test now expects Medusa's login page (`/app`) and `robots.txt`, still expects 403 on `/cms` (with and without a forged token), and logs `⚠⚠⚠ ADMIN_ACCESS=off: admin.<domain>/app is NOT behind Cloudflare Access` on **every** deploy while it is off. While the host-wide Access application still exists, staff keep seeing the code page; nothing breaks.
4. **Only then, owner, in the Cloudflare dashboard:** Zero Trust → Access → Applications → the host-wide application for `admin.<domain>` → delete or disable it. **Keep the `/cms` one** (step 2) and any **shop** application (pre-launch lock). If the tunnel's own Access validation is on for `admin.<domain>` ("Also make the tunnel check Access" above), switch it off in the same sitting, or `cloudflared` keeps refusing every admin request.
5. Check from a browser that is not signed in: `https://admin.<domain>/app` shows Medusa's login directly; `https://admin.<domain>/cms` shows the Access code page; `https://admin.<domain>/robots.txt` says `Disallow: /`.

Keep `CF_ACCESS_TEAM_DOMAIN` and `CF_ACCESS_AUD` in the env file: the CMS still needs them, the deploy still checks them, and turning Access back on is one line.

**The staff sync (#1416) keeps running:** it keeps the **Shop staff** group in step with staff and invites (the `/cms` application can keep using that group) and logs `cloudflare access sync: ADMIN_ACCESS=off …` on each run. Leave it configured.

**The Owner's sign-in is locked (issue 288).** Anyone who knows a staff email can lock that email for their own network by typing five wrong passwords, and for every network with 50 (from many networks, since one address is stopped after 10). Accepted by the lead on 24 Dec 2026: it costs the Owner at most 15 minutes, the same as the limits before it. The ways out, quickest first:

1. Wait 15 minutes: the lock ends on its own and attempts made meanwhile do not extend it.
2. A second Owner (or anyone with `staff.manage`) clicks **Unlock** in Roles & staff. Keep two Owner accounts for this.
3. "Forgot password" on the sign-in page: the reset link works while the sign-in is locked and clears the lock. **It needs the email connector**: with no connector saved (Settings → Integrations → Email) or email switched off, no mail is sent and this way is closed.
4. On the server: `infra/scripts/clear-staff-lock.sh` (below).

**When the owner (or anyone) is locked out by the limits.** The counters end on their own: 15 minutes for failed logins, at most an hour for the sign-in limits. A sign-in lock (issue 288) is cleared by any Owner who can still sign in: Roles & staff → **Unlock**. When nobody can, the locks are the rows of the table `staff_login_lock` with `account_key = <digest>`, where `<digest>` is the first 32 hex characters of HMAC-SHA256 of the lower-cased email, keyed with SHA-256 of `technova:rate-limit:<COOKIE_SECRET>` (`digest` in `apps/backend/src/lib/rate-limit.ts`). To clear them for one account, on the server:

```sh
~/tech-ecommerce/infra/scripts/clear-staff-lock.sh /srv/<project> owner@<domain>
```

It computes the digest inside the backend container (which has the secret), then deletes that account's `staff_login_lock` rows (every network) and the Redis key `rl:staff-reset:id:<digest>` ("Forgot password"). The per-IP counters end within 15 minutes, or clear every staff counter in Redis at once: `dc exec redis sh -c "redis-cli --scan --pattern 'rl:staff-*' | xargs -r redis-cli del"` (customers' counters are not touched). CMS counters live in the `storefront-cms` process: `dc restart storefront-cms` clears them.

## Turning it back on
The reverse order: Cloudflare first, then the origin.
1. **Owner, in the Cloudflare dashboard:** create (or re-enable) the host-wide Access application for `admin.<domain>` with the **Shop staff** group in its Allow policy. If it is a new application, its AUD tag is new: put it in `CF_ACCESS_AUD` in the env file (comma separated with the others) **before** step 2.
2. **Owner or lead, on the server:** set `ADMIN_ACCESS=on` (or remove the line) and run the deploy again for the current version (it recreates Caddy). The smoke test again expects 403 on `/app` without and with a forged token, and the warning line is gone.
3. Check from a browser that is not signed in: `https://admin.<domain>/app` shows the Access code page; after the code, the admin opens. A plain "Forbidden" means the AUD tag in the env file is not this application's (see "The origin checks the token" above).
4. Optional: the `/cms` path application can stay; the host-wide one covers it too.
