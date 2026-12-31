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
7. The owner enrols two-factor sign-in (an authenticator app) in their profile and stores the recovery codes in the vault. This is required before `ADMIN_ACCESS=off`; do it in both modes. In the profile it is **Two-factor authentication** → **Enable**.
8. If the CMS is on: the owner opens `https://admin.<domain>/cms` and registers with the address in `PAYLOAD_OWNER_EMAIL` **before** any writer is let through Access ([deploy.md](deploy.md)).

## First login: every other staff member

1. The Owner opens **Settings → Roles & staff**, invites the person with **their own** email address and picks one role (staff guide chapter 9). A **Manager** can do this too, but only for the Sales / Showroom and Warehouse / Stock roles. Nobody can be invited as Owner: invite with another role, then the Owner changes it. No shared mailboxes and no shared logins: the audit log and the Access log record the person.
2. The person gets an invite email with a link that works once. So set up email first (the Owner's own steps above). No email: *Resend*, or *Copy link* under *Waiting invites* on the same page and send it another way; copying is in the activity log.
3. The person opens the link, sets their password, and signs in at `https://admin.<domain>/app`. With Access on, they first type their email and the code Cloudflare sends.
4. They enrol two-factor sign-in in their profile.
5. Content writers also need a CMS account, made by the Owner in `/cms`. The two admins have separate accounts.

Our own support account has the Developer role and works only while the Owner gives it support access: a reason and 1, 24 or 72 hours. It ends by itself, or earlier when the Owner ends it. **It covers the shop admin only:** `/cms` has its own accounts, so a CMS account for our support is made and removed there by the Owner.

- **Rolling back to a release without support access (#291):** the older release keeps the support account off, also while a support access is stored. Once it is live, undo the schema change as well. Use the **newer** version's image: the older one does not have this migration.
  ```sh
  # P and dc: see README.md. dc uses the version in V.
  V=<newer version>                             # the release you rolled back from
  dc run --rm --no-deps medusa-server medusa db:rollback staff_rbac
  V=$(cat /srv/$P/current-release)              # back to the live version
  ```
  It undoes only the module's newest migration: the output must name `Migration20261224233500`. Take a backup first; the command has not been tried on a server yet.
- **Rolled back without that:** *Enable* on the support account ends in a database error while a support access is stored. That is on purpose: leave the account off, or run the command above.
- **On the older release the Developer still lacks two rights** (`settings.edit`, `integrations.keys.edit`): the step that took them away stays done. The Owner makes such changes until the newer release is back.
- **The Owner pressed *Disable* on the older release, without the command:** once the new release is back, end the support access by hand. Otherwise it runs again until its end time.

## Password reset

| Case | What to do |
|---|---|
| A staff member forgot their password | *Forgot password* on the admin sign-in page. An email link arrives; it works once, for 15 minutes. Needs the email connector to be live (Integrations → transactional email) |
| No email arrives | Check spam; ask again after a few minutes (3 requests per email and 10 per IP in 15 minutes). If nobody's mail arrives: [order-emails.md](order-emails.md) |
| "Too many attempts" after wrong passwords | The counters end by themselves: 15 minutes for failed logins, at most an hour for the sign-in limit. To clear one account's lock now: `~/tech-ecommerce/infra/scripts/clear-staff-lock.sh /srv/<project> <email>` on the host ([cloudflare-access.md](cloudflare-access.md) "When the owner … is locked out") |
| Lost phone or authenticator | Sign in with a recovery code, and have **another Owner** remove the setup straight away: the codes run out, and the admin's *Disable* window takes a code from the app only. No codes left: the same, without signing in. **That Owner first speaks to the person, by phone or face to face**, because afterwards the password alone is enough to set up a new phone. Then Roles & staff → the three dots beside their name → *Remove two-factor setup*: it is removed and their sessions end; they sign in with their password and enrol again. The **only** Owner follows [the Owner's chapter](#the-owner-cannot-sign-in-any-more) before the codes run out |
| The **Owner** cannot sign in any more (phone and recovery codes gone, or no working email and no session) | Another active Owner uses *Remove two-factor setup*, as in the row above: that solves the lost phone. No other Owner, or no working email: [below](#the-owner-cannot-sign-in-any-more) |
| CMS password | *Forgot password* on the `/cms` sign-in page (10 per IP and 3 per email in 15 minutes) |

Staff never see or set another person's password. A reset link issued before an account was switched off is not cancelled, but the account answers "switched off" while it is off.

**Going to the release that holds PR 1705** (later than v0.35.0): every staff member signs in once more after the deploy, because older sign-ins have no session record. Scripts and API clients that use a staff token from before it are refused as well: they need a new one. Tell the staff before the deploy.

**Switching on *Two-factor required* for a role:** whoever has not set it up yet does so with the password alone, so a password that somebody else knows is enough to set up a phone. Tell the people first, and check soon in Roles & staff who has it.

**Rollback to a release from before #289:** that version does not enforce *Two-factor required*, and nothing on the screen says so; a role made there has it off. Check the switches after going forward again. Never run the migration's `down` as part of a rollback: it deletes all the switches.

## The Owner cannot sign in any more

Issue 1979. For the only Owner who lost the phone **and** the recovery codes, or who has no working email and no open session. It needs somebody with access to the server, and the release that holds `grant-owner` (issue 1979) and `disable-staff` (issue 2041), later than v0.35.2.

How it works: the last active Owner cannot be switched off, so the shop gets a second Owner first. The Owner signs in with that helper account, puts their own account in order, and switches the helper account off again.

### 1. Make sure it is the Owner

Do nothing on the server before all of this is done.

1. The request alone is never enough, however it arrives. Call back on the number in the client's private account register, never on a number given in the request.
2. The register's recovery contact, a second person at the client, confirms it separately.
3. Is one of the two missing, or is there any doubt? Stop and ask the lead.
4. Two of us know about it before it starts. Write in the register, not on GitHub: the date, who asked, who confirmed, who does it.

### 2. Add the helper account (on the server)

**Do steps 2 to 4 in one sitting, with the Owner on the call.** Until step 4 the helper account is an Owner with a password you know, and nobody else can switch it off. When the call has to stop before step 4, the Owner first sets up two-factor sign-in on the helper account, and a time to finish goes in the register. If not even that is possible: [switch the helper account off](#when-it-goes-wrong-switch-the-helper-account-off).

Set `P`, `V` and `dc` as in [README.md](README.md). `H` is an address of the Owner that **works** and has no account in the admin, now or before. Type it in lower case, as sign-in expects it. Never use an account that somebody already works with: it would be Owner at once, in every open session.

**a. Create the account.** The password is visible in the server's process list while this runs, so nobody else may be logged in on the server (`who`).

```sh
H=owner-second-address@example.com
PW=$(openssl rand -hex 16)          # a one-time password
dc run --rm --no-deps medusa-server medusa user -e "$H" -p "$PW"
```

Go on only after `User created successfully.` After any other answer do not use this address: start again at a. with another one. A failed attempt can leave an account without a role in Roles & staff: the Owner switches it off or deletes it in step 4.

**b. Hand over the password** on the same call, or through the vault. Never by chat or email, and do not keep it. Without a role the account can do nothing yet.

```sh
echo "$PW"; unset PW
```

With `ADMIN_ACCESS=on` the new address must get through Cloudflare Access too: the staff sync adds it, without the sync add it by hand ([cloudflare-access.md](cloudflare-access.md)).

**c. Look, without writing.**

```sh
dc run --rm --no-deps medusa-server medusa exec ./src/scripts/grant-owner.js "$H"
```

It lists the active Owners and the account. Compare both with the register. The account must show `role: none` and `Can sign in: yes, two-factor sign-in off`. `Refused: …` says why: no account with exactly this address, the account is switched off, or it is an Owner already.

**d. Give the role**, last. Only when c. was right.

```sh
dc run --rm --no-deps medusa-server medusa exec ./src/scripts/grant-owner.js "$H" apply
```

- It ends with `… is an Owner now.` After an error, run c. again and look which role the account has before you try again.
- Every Owner there was before gets an email. For each `NOT told by email` line, tell that person yourself.

### 3. The Owner puts their account in order (on the call with you)

The Owner does this, not we. First, in every case: sign in at `https://admin.<domain>/app` with the helper address and the one-time password. Is *Two-factor required* switched on for the Owner role (issue 289)? Then the helper account is led to its profile first: set up two-factor sign-in there, sign in again with a code, and go on.

**Phone and codes lost, password known:**

1. Settings → Roles & staff: switch the own account **off**, then **on** again. This removes the second step, ends every open session of the account, and cancels its unused reset links and the invites it sent that are still waiting (send those again later).
2. Sign out. Sign in with the own address and password: no code is asked.
3. In the profile, set up two-factor sign-in with the new phone, and put the new recovery codes in the vault.
4. Sign out and in once more: now the code of the new app is asked. "Too many requests" means more than 5 two-factor steps in a minute from one connection: wait a minute, then type the code the app shows **now**. With *Two-factor required* on for the Owner role, two accounts are set up here, so expect it once or twice. When it comes at the recovery codes, wait with the window open and try again: without the codes the set-up is not finished.

**Password forgotten and the shop sends no email:** repair the connector first (Settings → Business & legal → Integrations → transactional email). Then sign out and use *Forgot password* for the own address. Is the phone gone as well? Then do the four steps above too.

**The mailbox of the own address is gone for good:** the helper account becomes the Owner's account. *Forgot password* needs the shop's email to work: if it does not, repair the connector first, as above. Then set a new password with *Forgot password*, set up two-factor sign-in, put the new recovery codes in the vault, and only then switch the **old** account off. It stays off.

### 4. Finish

1. Phone or password case: signed in with the own account, the Owner switches the **helper account off** in Settings → Roles & staff. An account that a failed attempt left without a role goes off too, or is deleted.
2. Settings → Roles & staff: the list shows as Owner, switched on, only the people who should be. Check it together.
3. Settings → Activity log: the Owner reads the new lines. `role.change` has the source *system* and no person (that was the server); then `user.disable`, `user.mfa_reset` (only when a second step was removed) and `user.enable`, by the helper account; at the end `user.disable` for the account that was switched off.
4. Close the entry in the register: done, when, and that the Owner has checked the log.

**Never switch the helper account on again:** it keeps the Owner role, and its one-time password would work again.

**The second time:** the helper account of the first time still exists and is switched off, so its address cannot be used: `medusa user` fails and the script refuses it. Take another address.

So that it is not needed again: a second Owner at the client, and the recovery codes in the vault.

### When it goes wrong: switch the helper account off

The call breaks off before step 4 and the Owner did not set up two-factor sign-in, or it turns out that the caller is not the Owner: switch the helper account off at once, on the server. In a new shell set `P`, `V`, `dc` and `H` again.

First look, without writing:

```sh
dc run --rm --no-deps medusa-server medusa exec ./src/scripts/disable-staff.js "$H"
```

The first line must show the **helper's** address. *Active Owners after this* must name the real Owner. Anything else: stop.

```sh
dc run --rm --no-deps medusa-server medusa exec ./src/scripts/disable-staff.js "$H" apply
```

It ends with `… is switched off and signed out everywhere.` After an error, run the first command again: `switched off already` means it worked.

- It does what switching off in Roles & staff does: the account is signed out everywhere, and its two-factor setup and waiting invites are removed. The activity log shows `user.disable` with the source *system*, and the other active Owners get an email.
- It refuses the last active Owner, so it does not work when the real Owner's account is switched off already: see below.
- It works for any staff account, with its address in place of `$H`.

**The caller was not the Owner.** Tell the lead and the client's recovery contact at once. When the helper account is off, read in Settings → Activity log what it did, with the real Owner. Look for `role.change`, `user.enable` and new staff accounts (`staff.invite`): switch every other account that it made or raised off too.

**The false caller has already switched the real Owner off.** The helper account is then the last active Owner, and the script refuses it:

1. Make sure who the real Owner is, as in [step 1](#1-make-sure-it-is-the-owner).
2. Do [step 2](#2-add-the-helper-account-on-the-server) with a **new** address of the real Owner. This makes them an active Owner again.
3. Switch the false caller's helper account off with the two commands above, with **its** address as `H`. *Active Owners after this* now names the real Owner's new address.
4. The real Owner signs in with the new address and switches their old account **on** again. Then go on with steps 3 and 4, and read the activity log as above.

Run from start to finish on a local shop with made-up accounts on 25 Dec 2026 (phone and codes lost), the admin's steps through its API; the same day again with *Two-factor required* on for the Owner role, that time with this part ("When it goes wrong") too. **Unverified**: the other two cases (password forgotten, mailbox gone), Cloudflare Access, and all of it on a server.

## Staff sign-in log

Sign-ins, wrong passwords, locks, reset links and ended sessions, kept for 180 days. The Owner reads it (`GET /admin/sign-in-log`).

- During a flood of attempts it stops at 100 rows an hour for addresses that are not staff, and at 100 failed sign-ins for each staff account and 100 reset requests for staff accounts together. A row "entries left out" says how many more there were. Staff sign-ins, locks, used reset links and ended sessions are always written.
- Rows are written just after the answer, so that nobody waits for the log. A normal stop or restart (a deploy) writes the waiting rows and the "left out" numbers first, for at most 5 seconds. **Only a hard stop (a crash, a kill, a power cut) loses them**: after one, do not read a gap of a few seconds as "nothing happened".
- "Forgot password" answers at once and does its work after the answer. `password reset request failed` in the backend log = no link was made; the person asks again.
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
