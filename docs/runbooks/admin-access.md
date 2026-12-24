# Admin access

Issue 277. Where the admin is, how the first person and every later person gets in, how a password is reset, and where Cloudflare Access fits. Put together from [cloudflare-access.md](cloudflare-access.md), the staff guide ([00-start](../staff-guide/00-start.md), [09-settings-roles](../staff-guide/09-settings-roles.md)), `infra/scripts/deploy.sh` and `apps/backend/README.md` "Staff roles". Details stay in those files; this page is the short path.

## The addresses

Each client installation has its own admin host. `<domain>` is the shop's domain (the first entry of `domains` in `clients/<id>/client.json`).

| What | Address | Who uses it |
|---|---|---|
| Shop admin (Medusa admin and our extensions) | `https://admin.<domain>/app` | All staff |
| Content admin (Payload), when the `cms` profile is on | `https://admin.<domain>/cms` | Content writers, the Owner |
| Staff sign-in page | `https://admin.<domain>/app/login` | Opens by itself when not signed in |

- `https://admin.<domain>` without a path leads to the shop admin.
- The admin is served **only** on the `admin.` host. `api.<domain>` and the shop host answer 404 for `/app`, `/admin/*`, `/auth/user/*` and `/cms`.
- There is no direct port. The only way in is the Cloudflare tunnel; do not publish one to "fix" access.
- The admin is never indexed (`X-Robots-Tag: noindex` and a `robots.txt` that disallows everything).

## Where Cloudflare Access fits

Access is a door **in front of** the admin's own login. It decides who may see the login page at all; the admin's login and role decide what the person can do.

| Mode (env file) | `https://admin.<domain>/app` | `https://admin.<domain>/cms` |
|---|---|---|
| `ADMIN_ACCESS=on` (default, also when the line is missing) | Access first (a one-time code sent to the person's email), then the admin login | Access first, then the CMS login |
| `ADMIN_ACCESS=off` (owner decision per installation, 19 Dec 2026) | The admin login directly, with two-factor sign-in for every staff account | Access first, always: the CMS has no second factor |

- Which mode an installation runs is in its env file and in every deploy log (`⚠⚠⚠ ADMIN_ACCESS=off …` on each deploy while it is off).
- With the staff sync set up (Admin → Settings → Business & legal → Integrations → **Cloudflare Access (staff sync)**), inviting a person in the admin lets their email through Access, and switching their account off takes it out again. Without the sync, the email is added and removed by hand in the Cloudflare dashboard.
- The origin checks too: Caddy answers 403 to any request for a protected path that did not come through Access.
- Switching modes, the checklist before turning Access off, lock-outs and the "cannot get in" table: [cloudflare-access.md](cloudflare-access.md).

## First login: the Owner of a new installation

1. Before the first deploy, the person installing sets `BOOTSTRAP_ADMIN_EMAIL` (the client owner's own address) and `BOOTSTRAP_ADMIN_PASSWORD` (a one-time password, `openssl rand -hex 16`) in `/srv/<project>/.env`. The password goes to the owner through the vault, never by chat or email.
2. The first deploy creates that user (`deploy.log`: `first admin user`), with the address in lower case. Capitals do not matter when signing in or asking for a reset link, also for an account saved with capitals. The seed, run after it, gives the first admin user the **Owner** role ([catalogue-first-import.md](catalogue-first-import.md)).
3. **Delete both `BOOTSTRAP_*` lines from the env file** after that deploy. They are only read on a first install.
4. The owner's email must be allowed through Access before they can reach the login page (`ADMIN_ACCESS=on`): it is the one address typed into the Access group by hand ([cloudflare-access.md](cloudflare-access.md) "One-time setup").
5. The owner opens `https://admin.<domain>/app`, passes Access (code by email) and signs in with the one-time password.
6. **The one-time password stays valid until the next three steps are done, so do them in the same sitting.** The admin has no "change password" screen (checked in Medusa admin 2.23.1): the only way to set a new password is the emailed *Forgot password* link, and a new installation sends no email until the email connector is saved.
   1. Settings → Business & legal → Integrations → transactional email: enter the provider key and sender, switch it to **live** and save. The reset email of the next step is its first test.
   2. Sign out. On the sign-in page choose *Forgot password* and enter the owner's address. The link arrives by email, works once and lasts 15 minutes. Set a new long password that only the owner knows; store it in the owner's password manager.
   3. Check that the one-time password no longer signs in, then delete it from the vault entry.

   If no reset email arrives, the one-time password is still the only password: do not leave the installation like that. Fix the connector first ([order-emails.md](order-emails.md)); the backend log says why nothing was sent (no connector saved, or `STOREFRONT_URL` missing from the env file, which the link's address is built from).
7. The owner enrols two-factor sign-in (an authenticator app) in their profile and stores the recovery codes in the vault. This is required before `ADMIN_ACCESS=off`; do it in both modes. **Menu name unverified.**
8. If the CMS is on: the owner opens `https://admin.<domain>/cms` and registers with the address in `PAYLOAD_OWNER_EMAIL` **before** any writer is let through Access ([deploy.md](deploy.md)).

## First login: every other staff member

1. The Owner opens **Settings → Roles & staff**, invites the person with **their own** email address and picks one role (staff guide chapter 9). A **Manager** can do this too, but only for the Sales / Showroom and Warehouse / Stock roles. Nobody can be invited as Owner: invite with another role, then the Owner changes it. No shared mailboxes and no shared logins: the audit log and the Access log record the person.
2. The person gets an invite email with a link that works once. No email: the Owner uses *Resend*, or Settings → Users → Invite → … → *Copy invite link* and sends it another way.
3. The person opens the link, sets their password, and signs in at `https://admin.<domain>/app`. With Access on, they first type their email and the code Cloudflare sends.
4. They enrol two-factor sign-in in their profile.
5. Content writers also need a CMS account, made by the Owner in `/cms`. The two admins have separate accounts.

Our own support account has the Developer role and stays switched off. The Owner switches it on for a support session and off afterwards.

## Password reset

| Case | What to do |
|---|---|
| A staff member forgot their password | *Forgot password* on the admin sign-in page. An email link arrives; it works once, for 15 minutes. Needs the email connector to be live (Integrations → transactional email) |
| No email arrives | Check spam; ask again after a few minutes (3 requests per email and 10 per IP in 15 minutes). If nobody's mail arrives: [order-emails.md](order-emails.md) |
| "Too many attempts" after wrong passwords | The counters end by themselves: 15 minutes for failed logins, at most an hour for the sign-in limit. To clear one account's lock now: `~/tech-ecommerce/infra/scripts/clear-staff-lock.sh /srv/<project> <email>` on the host ([cloudflare-access.md](cloudflare-access.md) "When the owner … is locked out") |
| Lost phone or authenticator | Use a recovery code. None left: the Owner switches the account off and on again in Roles & staff, which removes that person's two-factor setup and ends their sessions (from the release that holds PR 1610; later than v0.34.0); they sign in with their password and enrol again |
| The **Owner** cannot receive email and has no working session | A second active Owner can do nothing to another person's password either: there is **no tested path yet**. Ask the lead; do not improvise on production. Until it exists, keep the email connector working and keep the Owner's recovery codes in the vault |
| CMS password | *Forgot password* on the `/cms` sign-in page (10 per IP and 3 per email in 15 minutes) |

Staff never see or set another person's password. A reset link issued before an account was switched off is not cancelled, but the account answers "switched off" while it is off.

**Going to the release that holds PR 1705** (later than v0.35.0): every staff member signs in once more after the deploy, because older sign-ins have no session record. Scripts and API clients that use a staff token from before it are refused as well: they need a new one. Tell the staff before the deploy.

## Staff sign-in log

Sign-ins, wrong passwords, locks, reset links and ended sessions, kept for 180 days. The Owner reads it (`GET /admin/sign-in-log`).

- During a flood of attempts it stops at 100 rows an hour for addresses that are not staff, and at 100 failed sign-ins and 100 reset requests for staff accounts. A row "entries left out" says how many more there were. Staff sign-ins, locks, used reset links and ended sessions are always written.
- Rows are written just after the answer, so that nobody waits for the log. A normal stop or restart (a deploy) writes the waiting rows and the "left out" numbers first, for at most 5 seconds. **Only a hard stop (a crash, a kill, a power cut) loses them**: after one, do not read a gap of a few seconds as "nothing happened".
- `[staff login]` errors in the backend log: `rows are waiting` = the database is too slow to keep up; `sign-in log write failed` = that row is missing, with the error code. Sign-in itself keeps working in both cases.

## When someone leaves

Same day: [../access/offboarding.md](../access/offboarding.md). In short, the Owner switches the account off in Roles & staff, which signs the person out everywhere.

## A customer did not add the email on their account

The Owner sent a link for an account without an email, the email shows on the customer's page, and on the phone the customer says it was not them (issue 2000). **Only someone with access to the server can undo this;** there is no button in the admin, also not for the Owner. The Owner contacts support with the customer id, the time the email appeared and what the customer said. Then at once:

1. Copy the customer id (`cus_…`) from the address of the customer's page in the admin.
2. On the server: `dc run --rm --no-deps medusa-server medusa exec ./src/scripts/remove-account-email.js cus_…` (`dc` as in the README of these runbooks). It takes the email, the password and a connected Google login off the account and signs out every device; the activity log gets `customer.email_removed`. If it refuses because no email was ever added through a link from staff, check the customer id first; only when it is certainly the right account, add the word `force` after the id.
3. Wait one minute and run the same command a second time: the shop can take up to 30 seconds to notice the first run.
4. Reload the customer's page: no email. The Owner then does both checks again and sends a new link, after reading the address back to the customer.

## Check after any change

From a browser that is **not** signed in:

- `ADMIN_ACCESS=on`: `https://admin.<domain>/app` shows the Access code page, never the admin.
- `ADMIN_ACCESS=off`: `https://admin.<domain>/app` shows the admin's sign-in page; `https://admin.<domain>/cms` shows the Access code page.

The deploy smoke test checks the origin side of both on every release.
