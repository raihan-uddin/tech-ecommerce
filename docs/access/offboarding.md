# Offboarding: removing a person's access

Issue 127. **Same day the person leaves** (or the day our contract with a client ends). Made from `docs/templates/account-register.md` "Offboarding", [../runbooks/cloudflare-access.md](../runbooks/cloudflare-access.md) "Remove someone" and [../runbooks/rotate-secrets.md](../runbooks/rotate-secrets.md). Joining: [onboarding.md](onboarding.md).

**This file is the empty checklist.** Copy it into the client's private folder or vault for each person and fill it there; never commit a filled copy.

**Dry run: not done yet.** The steps below have not been run end to end with a test user (issue 127, second box). Lines marked **unverified** have not been seen working.

## Order

Do it in this order: first stop the person getting in, then end what is already open, then change what they knew.

1. Read the person's rows in the private access matrix. That list, not memory, is the checklist.
2. Remove access (table below), most powerful first: server, Cloudflare account, vault, GitHub, then the admins.
3. Rotate every shared secret they could read (next section).
4. Write the date, what was removed and who checked it in the register and the private matrix.

## Per system

| # | System | What to do | Check |
|---|---|---|---|
| 1 | **Server SSH** | Remove their line from the deploy user's `~/.ssh/authorized_keys` on **every** host. Removing the key stops new sign-ins. Sessions already open under the shared deploy user cannot be told apart by person: look at `who`, and ask the lead before ending any | `grep -c . ~/.ssh/authorized_keys` matches the matrix; a sign-in with their key is refused |
| 2 | **Cloudflare account** | Remove the member from the client's account. Delete API tokens **they** created (My Profile → API Tokens is per user; account tokens are listed under the account). **Menu names unverified** | Member list matches the matrix |
| 3 | **Cloudflare Access** | Do this by hand **whether or not the staff sync is set up**: open the Access policy and group of every application and make sure their email is gone, then Zero Trust → the user → revoke sessions (**unverified**). The sync only removes emails it added itself (an address typed into Cloudflare by hand stays), and it never ends an Access session that is already open | Their email gets "not allowed" at `https://admin.<domain>/app` |
| 4 | **Secrets vault** | Remove from every vault they were in | Vault member list |
| 5 | **GitHub** | Remove the collaborator. Close or reassign their open pull requests; delete their branches once merged or abandoned. If they could have created tokens or deploy keys on the repository, list and remove them (`gh api repos/<owner>/<repository>/keys`) | `gh api repos/<owner>/<repository>/collaborators --jq '.[].role_name'` matches the matrix |
| 6 | **R2** | Delete their personal read token. The server's own tokens are rotated in "Rotate" if they had SSH or vault access | Token list |
| 7 | **Medusa admin** | Owner → Settings → Roles & staff → switch the account **off** (do not delete it: the audit log keeps the name). See "What switching off does" | They are signed out at once and cannot sign in again |
| 8 | **Content admin (Payload)** | A separate account: the Owner deletes or disables it in `/cms`. **Switching off the shop account does not touch it** (issue 292 is open) | They cannot sign in at `/cms` |
| 9 | **Email provider, analytics, Meta, error tracking** | Remove the delegated user in each service | Each service's user list |
| 10 | **Alerts** | Take their address out of `ALERT_EMAIL_TO` in every env file (mode 600 stays) | `grep ^ALERT_EMAIL_TO /srv/<project>/.env` |
| 11 | **Their own devices** | Ask them to delete local clones of private data, dumps, env files and vault exports, and to confirm in writing | Written confirmation in the register |

## What switching a staff account off does (PR 1610, issue 290)

In the release that holds PR 1610 (merged 24 Dec 2026; later than v0.34.0, so check the installation's version first), one switch in Roles & staff does all of this:

- **Their sessions end for good.** A browser session or token issued before the switch-off is refused: "switched off" (403) while the account is off, and "sign in again" (401) even if the account is switched on later. It cannot be refreshed or traded for a new session.
- **Nothing new is issued while the account is off**, even with the right password.
- **Invites they sent that are still waiting are cancelled.** Accepted invites and other people's invites stay.
- **Their two-factor setup and recovery codes are removed.** If the account is ever switched on again they enrol from scratch.
- **With the Cloudflare Access staff sync:** their email is taken out of the Access group, if the sync was what put it there. An address added in Cloudflare by hand stays, and an Access session that is already open is not ended: row 3 is still done by hand.
- The audit log records `user.disable`, one `staff.invite.revoke` per cancelled invite and `user.mfa_reset`, with no token or code in it.

What it does **not** do, so do it by hand:

- It does not remove the **Payload** account (row 8).
- A **password-reset link** they asked for before the switch-off is not cancelled. It is useless while the account is off. Before switching such an account on again for the same person, wait 15 minutes (the link's life).
- Giving someone the **Developer** role also switches the account off and ends sessions, but does not cancel their invites or remove two-factor: for a leaver, use the switch, not the role.
- The last active Owner cannot be switched off: make another Owner first.

On an installation still on an older release, a switched-off account is already refused on every admin request, but its invites and two-factor setup stay, and an old session works again if the account is ever switched back on. There: cancel their waiting invites by hand, and do not switch the account on again without first rotating `JWT_SECRET` and `COOKIE_SECRET` (everyone is signed out) or deploying the newer release.

## Rotate shared secrets (the rule)

**Anything the person could read, and that is not tied to their own account, is changed the same day.** Removing a person does not un-know a secret. Steps for each: [../runbooks/rotate-secrets.md](../runbooks/rotate-secrets.md). Production deploys that this needs still need the owner's approval.

| They had | Rotate |
|---|---|
| The **maintenance bypass** link (`https://<domain>/_staff/<secret>`) while one was set | `MAINTENANCE_BYPASS`: empty it, or set a fresh value if a window is running, then `dc up -d caddy` ([../runbooks/maintenance.md](../runbooks/maintenance.md)). Old cookies stop working at once |
| **Server SSH** or the **vault** of an installation | Every secret in that installation's env file: `JWT_SECRET`, `COOKIE_SECRET`, `REVALIDATE_SECRET`, `CMS_REVALIDATE_SECRET`, `PAYLOAD_SECRET`, database and Redis passwords, Meilisearch keys, `SETTINGS_ENCRYPTION_KEY` (with its version step), R2 tokens (`S3_*`, `BACKUP_R2_*`, `CF_R2_READ_TOKEN`), `CLOUDFLARED_TOKEN`, `TURNSTILE_SECRET_KEY`, `ALERT_SMTP_PASSWORD`, the GHCR pull token on the host. **Not** `AUTH_MFA_ENCRYPTION_KEY`: with another key the codes from the app of every enrolled staff member stop working; only their recovery codes still let them in, and each person needs a new setup. Leaving it unchanged after someone who could read the env file has left is an **accepted risk that the owner must confirm each time** (write the decision in the record below): that person still knows the key that protects the stored two-factor secrets, which matters if they also get a copy of the database. If the owner does not accept it, plan a rotation with a re-enrolment of every staff member |
| The **Owner role** or the Integrations screen in the admin | The API keys entered there: email provider, payment gateways, couriers, Cloudflare Access sync token, analytics service account. Make a new key at the provider, paste it in Integrations, send a test, delete the old key at the provider. The admin never shows a saved key, but the person who typed it has seen it |
| A **Cloudflare account** role | API tokens they could view or create; the tunnel token if they could open the tunnel page |
| A **provider portal login** that was shared (courier or payment merchant panel, a shop mailbox) | That password, and move the account to named users where the provider allows it |
| The **backup key** (an age private key holder leaves) | New key pair on the client owner's machine (`age-keygen -pq=false`, see [../runbooks/rotate-secrets.md](../runbooks/rotate-secrets.md)), new `BACKUP_AGE_RECIPIENT` in the env file; keep the old private key until backups made with it have expired (up to 180 days) |
| Nothing but their **own** admin account with a working role | Nothing to rotate: rows 3, 7 and 8 are enough |

When in doubt whether they could read it, rotate it.

## If our contract with a client ends

Everything above for each of our people, then: export the data (database backup, media bucket), transfer the server and Cloudflare billing to the client, remove all our delegated access, and hand over this checklist filled in. The client keeps the backup key, the vault and the domain.

## Record

| Date | Person (role only in git; name in the private copy) | Rows done | Secrets rotated | Checked by |
|---|---|---|---|---|
| | | | | |
