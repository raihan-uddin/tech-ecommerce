# Onboarding: giving a person access

Issue 127. One checklist for every system and every client installation. Made from `docs/templates/account-register.md` (the rules) and [access-matrix.md](access-matrix.md) (what each role should hold). Leaving: [offboarding.md](offboarding.md).

**This file is the empty checklist.** Copy it into the client's private folder or vault for each person, fill it there, and never commit a filled copy: this repository is public. Write roles here, names there.

## Before anything is granted

- [ ] The owner (for the shop's own systems: the client owner) confirms the person, their **own** email address, their role and which installations they work on.
- [ ] Pick the row set for that role in [access-matrix.md](access-matrix.md). Grant what the role needs and nothing more; anything extra is "by request", for a task, with an end date.
- [ ] The person has a password manager and an authenticator app. **Two-factor is required on every account that offers it**, before access is used.
- [ ] No shared logins, no shared mailboxes as a sign-in, no forwarding a secret by chat or email. A secret is shared through the vault.

## Per system

Tick only what the role needs; write "not needed" on the rest so it is clear it was considered.

| # | System | What to do | Who does it |
|---|---|---|---|
| 1 | **GitHub** | Add as collaborator (write is the only level on a personal repository; read [access-matrix.md](access-matrix.md) "What does not match" first: require a review or use a fork). Check their account has two-factor. They run `tools/guardrails/install.sh` in their clone and read `docs/WORKFLOW.md` | Owner |
| 2 | **Server SSH** (DevOps only) | Their own ed25519 key with a passphrase, one line in the deploy user's `authorized_keys` on **each** host they need, with a comment saying who and when. The deploy user is root-equivalent: this is production access to everything on that host | Lead / DevOps, after the owner's yes |
| 3 | **Cloudflare account** | Invite as a member of the **client's** account with the lowest role that works. Never share the account login | Client owner |
| 4 | **Cloudflare Access** (the door to `admin.`) | With the staff sync: nothing, the admin invite adds them. Without it: add their email to the Access policy ([../runbooks/cloudflare-access.md](../runbooks/cloudflare-access.md)) | Client owner |
| 5 | **R2** | People do not get the server's tokens. A person who must read backups gets their **own** read-only token on the backup bucket, kept in their vault entry | Client owner or Lead |
| 6 | **Secrets vault** | Add to the installation's vault only (one vault per installation). Not to other clients' vaults | Owner |
| 7 | **Medusa admin** | Owner → Settings → Roles & staff → Invite, one role. The person accepts, sets a password, enrols two-factor ([../runbooks/admin-access.md](../runbooks/admin-access.md)) | Client owner |
| 8 | **Content admin (Payload)** | A separate account in `/cms`, for writers only | Client owner |
| 9 | **Database** | Nobody gets a direct database login. It is reached through the host (row 2) only | – |
| 10 | **Email provider** | Invite as a user of the client's account if they must see delivery logs; API keys stay in the admin's Integrations | Client owner |
| 11 | **Analytics** (GA4, Search Console, Merchant Center, Business Profile, Meta) | Delegated access to the person's own Google or Meta account, lowest role (viewer unless they edit) | Client owner |
| 12 | **Error tracking, uptime** | Invite to the project; uptime results are in this repository's Actions tab | Lead |
| 13 | **Alerts** | Add their address to `ALERT_EMAIL_TO` in the env file only if they are on call (comma separated; no deploy needed, the cron jobs read the file each run) | Lead / DevOps |
| 14 | **Backup key** | Not given. Two named holders at the client only | – |

There is no VPN and no shared chat channel with secrets in it today; add rows here when one appears.

## After granting

- [ ] Each grant is written in the private register and the private copy of the access matrix: system, role, date, who granted it.
- [ ] The person signs in to each system once and confirms two-factor is on.
- [ ] The person has read: `docs/HANDOFF.md`, `docs/WORKFLOW.md`, [../runbooks/README.md](../runbooks/README.md) "Rules that apply to every runbook" (production needs the owner's approval; nothing destructive on production), and for shop staff the staff guide.
- [ ] An end date or review date is noted for anything given "by request".

## Access review, every quarter

Go through the private matrix with the owner: does every person still need every row, is two-factor on, are "by request" grants removed, does the GitHub section of [access-matrix.md](access-matrix.md) still match the API output. Record the date and findings in the register's review table.
