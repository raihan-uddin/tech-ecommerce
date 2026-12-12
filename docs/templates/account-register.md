# Account ownership register: template

Issue #120. One copy per client, kept in the client's **private** shared folder or vault. **Never commit a filled copy to git** (the repository is public). This file in git is the empty template and the rules.

Copy this file, replace `{CLIENT}`, fill the table, and keep it up to date.

**Client:** {CLIENT}   **Domain:** {DOMAIN}   **Register owner (person):** ________   **Last reviewed:** ________   **Next review:** ________ (at launch and every 6 months)

## The rules

1. **The client owns every account.** Each account is opened in the client's name, with a client-owned email address (a mailbox on the client's own domain or a role mailbox the client controls), never a personal address of ours.
2. **We get delegated access**, not the login. Use the service's own "invite a user", "delegate" or "member" feature, with the lowest role that does the job.
3. **Named access only.** One login per person. No shared logins, no shared passwords, no shared API keys between people.
4. **2FA on every account** that supports it (an authenticator app or a hardware key, not SMS where there is a choice). Recovery codes are stored in the client's vault.
5. **Secrets live in the vault**, never in git, chat, email or issues. This register records *where* a secret is kept, never the secret itself.
6. **Where we pay** for something under our contract (for example a server), the register says so, the client gets read access to billing, and there is an exit plan (export and transfer).
7. **Offboarding** is done the same day (see below).
8. **Review** at every launch and every 6 months. Anything unclear is an open finding for the owner.

## The register

Fill one row per account. Leave nothing blank: write "none" or "not used" so it is clear it was considered.

Columns:

- **Owner (legal):** who owns the account: normally the client name.
- **Account email:** the sign-in address (a role mailbox, not a personal one). Write the address pattern, for example `admin@{DOMAIN}`; not a private address.
- **Our delegated access:** the person or role we hold and the role name in that service.
- **2FA:** Yes (app / key) or No (and why).
- **Recovery contact:** who can recover the account if the owner is unavailable (a second person at the client).
- **Secret stored in:** the vault and the item name. Never git.
- **Paid by:** client or us (contract).
- **Renewal date:** domain expiry, subscription renewal or key expiry.

| Account | What it is for | Owner (legal) | Account email | Our delegated access | 2FA | Recovery contact | Secret stored in | Paid by | Renewal date |
|---|---|---|---|---|---|---|---|---|---|
| Domain registrar | Owns the domain name | {CLIENT} | | | | | vault: | client | |
| Cloudflare | DNS, tunnel, Access, R2, WAF | {CLIENT} | | Super Administrator or a scoped role for named people | | | vault: | client | |
| Cloudflare R2 | Media, private files, backups (inside Cloudflare) | {CLIENT} | | scoped API tokens, one per use | | | vault: | client | |
| Hosting provider (server) | The one server for this client | {CLIENT} or us (contract) | | named SSH keys, one per person | | | vault: | | |
| GitHub / GHCR | Code, deploy key and the read-only token for pulling images | us (the platform) | | deploy key read-only; `read:packages` token on the host | | | vault: | us | |
| Brevo | Order and password emails | {CLIENT} | | | | | vault: (key also in admin Integrations) | client | |
| Sentry (or compatible) | Error alerts | {CLIENT} | | | | | vault: (the DSN) | | |
| Uptime monitor | Is the shop up | {CLIENT} | | | | | vault: | | |
| Google: Search Console | Search results and sitemap | {CLIENT} | | verified owner / full user | | | n/a | n/a | |
| Google: Analytics (GA4) | Visits (loads only after consent) | {CLIENT} | | Editor | | | n/a | n/a | |
| Google: Business Profile | Maps listing | {CLIENT} | | Manager | | | n/a | n/a | |
| Google: Merchant Center | Product listings in Google (if used) | {CLIENT} | | | | | n/a | | |
| Social pages (Facebook / Meta, if used) | Page, catalogue | {CLIENT} | | | | | vault: | | |
| Payment gateway: SSLCOMMERZ | Card and banking | {CLIENT} (needs trade licence) | | | | | vault: (keys also in admin Integrations) | client | |
| Payment gateway: bKash | Mobile wallet | {CLIENT} | | | | | vault: | client | |
| Payment gateway: Nagad (if used) | Mobile wallet | {CLIENT} | | | | | vault: | client | |
| Courier: Pathao | Parcels | {CLIENT} | | | | | vault: | client | |
| Courier: Steadfast | Parcels | {CLIENT} | | | | | vault: | client | |
| Courier: other | | {CLIENT} | | | | | vault: | client | |
| SMS gateway (later) | Order and sign-in messages | {CLIENT} | | | | | vault: | client | |
| Business mailbox | The shop's email address | {CLIENT} | | | | | vault: | client | |
| Shop admin: Owner account | The Medusa admin Owner | {CLIENT} | | none (we use the Developer role only when invited) | | | vault: | n/a | |
| Content admin (Payload), if used | Content | {CLIENT} | | | | | vault: | n/a | |
| Password vault itself | Holds all of the above | {CLIENT} | | emergency access holder | | | n/a | | |
| Backup encryption key (age private key) | Opens the database backups | {CLIENT} | n/a | none (owner only) | n/a | two named holders | vault: (never on the server) | n/a | |

Add rows for anything else the shop uses (domain email provider, accounting, stock ordering).

## Process

### Getting access (new account or new person)

1. The client opens the account in their name (or accepts our invitation to a service we set up).
2. The client invites our named person with the lowest role that works. Write the person, the role and the date in the register.
3. Turn on 2FA for the account and for our person. Store recovery codes in the vault.
4. Record the vault item name. Do not write the secret here.

### Day to day

- Ask the client's register owner before adding a person or a role.
- If a task needs more access, ask for it for the time needed, then remove it.
- Rotating a secret: `docs/runbooks/rotate-secrets.md`. Update the register's date.

### Offboarding (a person leaves, or our contract ends), the same day

1. Remove the person from every service in the table (use the "Our delegated access" column as the checklist).
2. Remove their SSH key from the server, their Access email in Cloudflare, their admin account in the shop (switch it off).
3. Rotate any secret they could have seen: `docs/runbooks/rotate-secrets.md`.
4. Note the date and the checker in the register.
5. If our contract ends: hand over by exporting the data (database backup, media bucket), transferring the server and Cloudflare billing to the client, and removing all our access. The client keeps the age key, the vault and the domain.

### Review (at each launch and every 6 months)

1. Go through every row: is the owner still the client, is 2FA on, does the recovery contact still work, is the renewal date correct?
2. Check every named person still needs their access.
3. Check no secret sits outside the vault (search git history and chat for pasted keys).
4. Record the review date and the findings. The owner signs off.

| Review date | Done by | Findings | Owner OK |
|---|---|---|---|
| | | | |
