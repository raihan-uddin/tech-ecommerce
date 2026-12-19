# Cloudflare Access (who can reach the admin)

Source: `docs/HANDOFF.md` §2 (owner decisions), `infra/README.md` §2, `infra/caddy/Caddyfile`, `infra/scripts/deploy.sh` (smoke test).

## What it does
- `admin.<domain>` (Medusa admin at `/app`, the content admin at `/cms`) sits behind Cloudflare Access. On **staging, every hostname** does, so the public never sees it.
- A person must pass two doors: **Access** (a one-time code sent to their email address) and then the **admin's own login** with their role. Access decides who may see the login page at all.
- The origin double-checks: Caddy answers **403** to any `admin.` request (including `/cms`) that did not come through Access. The deploy smoke test checks this on every release.
- The free plan covers up to 50 users. The Cloudflare account is the client's; we work in it with delegated access.
- **The check can be switched off** per installation with `ADMIN_ACCESS=off` in the env file (owner decision, 19 Dec 2026). See "Turning Access off" below for what that costs and the exact order.

The dashboard steps below are written from the design, not from a session in the dashboard: **menu names are unverified.**

## Automatic staff sync (owner, 18 Dec 2026)
Staff invited in the admin are let through Access by the shop itself. Switching an account off, deleting it or cancelling an invite takes the email out again, and a nightly job (04:15 Dhaka) removes invites that expired. The sync only removes emails it added itself: addresses typed into Cloudflare by hand (for example the owner's own) and every other rule stay as they are, and it never empties the group.

**One-time setup** (about 5 minutes, in the client's Cloudflare account; menu names unverified):
1. Zero Trust → Access → **Access groups** → Add a group: name `Shop staff`, rule *Include → Emails* → add the owner's own email (so the group is never empty) → Save. Open the group and copy its **ID** (a UUID).
2. Access → Applications → the application for `admin.<domain>` → its **Allow** policy → *Include → Access groups* → `Shop staff`. Keep any emails already there.
3. My Profile → API Tokens → Create token → Custom token: permission **Account · Access: Organizations, Identity Providers, and Groups · Edit (Write)**, account resources: this account only → Create. Copy the token (shown once).
4. Copy the **Account ID** (Zero Trust or the account home page, right side).
5. Admin → Settings → Business → Integrations → **Cloudflare Access (staff sync)**: paste the account ID, the group ID and the token → Save. The admin runs a sync at once and says *"Staff emails are in step with Cloudflare Access"*, or that Cloudflare refused (check the three values and the token permission).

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
The owner found the emailed one-time code too much friction and chose to take Access away from `admin.<domain>`.

**What it costs.** Without Access, anyone on the internet can open the admin's login page (`/app`) and the CMS login (`/cms`) and try passwords. The admin's own login becomes the only door. What stays in place, in both modes:
- Staff sign-in limits per IP: `POST /auth/user/emailpass` and `POST /auth/session` each allow 5 a minute and 20 an hour (any answer), on top of the failed-login limit (10 failures per IP, 5 per email, in 15 minutes). Then `429`. In `apps/backend/src/api/middlewares.ts` (`staffSignInLimits`). An office with many staff behind one IP signing in within the same minute may see a short wait.
- The admin's "Forgot password" (`POST /auth/user/emailpass/reset-password`): 10 per IP and 3 per email address in 15 minutes, so nobody can flood staff with reset emails.
- CMS sign-in limit per IP: `POST /cms/api/users/login` allows 5 a minute and 20 an hour (`apps/storefront/src/payload/login-limit.ts`), on top of Payload's lock of an account after 5 failed attempts (15 minutes).
- The admin stays on its own host: `api.` and the shop host answer 404 for `/app`, `/admin/*`, `/auth/user/*`, `/auth/session` and `/cms*`, as before.
- `admin.<domain>` is never indexed: `X-Robots-Tag: noindex, nofollow` on every answer and a `robots.txt` that disallows everything.
- Passwords: at least 12 characters (CMS); use long, unique ones for every staff account.

**Recommended, not enforced: two-factor sign-in for Medusa's admin.** Medusa 2.23 core has staff MFA (TOTP; the admin calls `/auth/mfa/*`, which Caddy already passes). It needs `AUTH_MFA_ENCRYPTION_KEY` set for the backend (`medusa-config.ts`); that variable is **not** passed by `infra/compose.prod.yaml` yet, so turning it on is a small follow-up release, tested on a local stack first. Unverified: where the admin UI offers enrolment.

**Order (do not change it: the wrong order locks everyone out, or leaves the admin open without warning).**
1. **Deploy a release that has the switch** (this change). Nothing changes yet: `ADMIN_ACCESS` defaults to `on`.
2. **Owner or lead, on the server:** add `ADMIN_ACCESS=off` to `/srv/<project>/.env` (mode 600 stays) and run the deploy again for the same version (`infra/scripts/deploy.sh /srv/<project> <current version>`). Production deploys need the owner's approval. The smoke test now expects the admin's login page (`/app`), the CMS login (`/cms`, when the CMS runs) and `robots.txt`, skips the invalid-token checks, and logs `⚠⚠⚠ ADMIN_ACCESS=off: admin.<domain> is NOT behind Cloudflare Access` on **every** deploy while it is off. While Access is still on in Cloudflare, staff keep seeing the code page; nothing breaks.
3. **Only then, owner, in the Cloudflare dashboard:** Zero Trust → Access → Applications → the application for `admin.<domain>` → delete or disable it. If the tunnel's own Access validation was switched on ("Also make the tunnel check Access" below), switch it off for `admin.<domain>` in the same sitting, or `cloudflared` keeps refusing every admin request. Keep any **shop** application (pre-launch lock) as it is.
4. Check from a browser that is not signed in: `https://admin.<domain>/app` shows Medusa's login directly; `https://admin.<domain>/robots.txt` says `Disallow: /`.

Keep `CF_ACCESS_TEAM_DOMAIN` and `CF_ACCESS_AUD` in the env file: the deploy still checks them and the `access-verify` service still runs (unused while off), so turning Access back on is one line.

**The staff sync (#1416) keeps running harmlessly:** it still keeps the **Shop staff** group in step with staff and invites (nothing else uses that group while the application is gone) and logs `cloudflare access sync: ADMIN_ACCESS=off …` on each run. Leave it configured, so the group is right when Access comes back.

## Turning it back on
The reverse order: Cloudflare first, then the origin.
1. **Owner, in the Cloudflare dashboard:** create (or re-enable) the Access application for `admin.<domain>` with the **Shop staff** group in its Allow policy. If it is a new application, its AUD tag is new: put it in `CF_ACCESS_AUD` in the env file (comma separated with the old one is fine) **before** step 2.
2. **Owner or lead, on the server:** set `ADMIN_ACCESS=on` (or remove the line) and run the deploy again for the current version. The smoke test again expects 403 without and with a forged token, and the warning line is gone.
3. Check from a browser that is not signed in: `https://admin.<domain>/app` shows the Access code page; after the code, the admin opens. A plain "Forbidden" means the AUD tag in the env file is not this application's (see "The origin checks the token" above).
