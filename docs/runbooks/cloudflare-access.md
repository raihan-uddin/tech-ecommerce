# Cloudflare Access (who can reach the admin)

Source: `docs/HANDOFF.md` §2 (owner decisions), `infra/README.md` §2, `infra/caddy/Caddyfile`, `infra/scripts/deploy.sh` (smoke test).

## What it does
- `admin.<domain>` (Medusa admin at `/app`, the content admin at `/cms`) sits behind Cloudflare Access. On **staging, every hostname** does, so the public never sees it.
- A person must pass two doors: **Access** (a one-time code sent to their email address) and then the **admin's own login** with their role. Access decides who may see the login page at all.
- The origin double-checks: Caddy answers **403** to any `admin.` request (including `/cms`) that did not come through Access. The deploy smoke test checks this on every release.
- The free plan covers up to 50 users. The Cloudflare account is the client's; we work in it with delegated access.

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
