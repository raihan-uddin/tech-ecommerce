# "Continue with Google" for customers

Source: issue #920 (Figma social 252:48140), `apps/backend/src/modules/auth-google`, `apps/backend/src/lib/google-customer.ts`, `apps/storefront/src/lib/google-sign-in.ts`.

Shoppers can sign in or create an account with their Google account, next to the mobile-number sign-in. It is **off** until this shop has its own Google OAuth client. Each shop (installation) needs its own client: never share one between shops.

## How it works (one paragraph)
The button goes to `https://<DOMAIN>/account/google`. The shop's server asks the backend for Google's sign-in page and sends the shopper there. Google sends the shopper back to **`https://<DOMAIN>/account/google/callback`**. The server checks the one-time code with Google, then:
- the Google account was used here before: signs in to that account;
- a customer account with the **same email** exists: **refused** (no sign-in, no second account). The page says: "An account with this email already exists — sign in with your mobile number and password, then connect Google from your Profile." Account emails are typed in by shoppers and never checked, so joining by email could hand someone else's Google sign-ins to whoever registered that email first;
- otherwise: a new account is made with the name and email from Google. It has no mobile number yet, so the shopper is asked to add one (one account per number, as always).

Only a Google account whose email Google has **verified** is accepted. Google's tokens are never stored. The audit log records `customer.google_created`, `customer.google_connected` and `customer.google_disconnected` (no email or token in the log).

**Profile → Security → Google:** a signed-in customer can **Connect Google** (Google's page opens; the Google account is then joined to this customer, unless it already belongs to another customer here or this customer already has one) and **Disconnect** it, as long as the account keeps another way to sign in (the mobile number and password). An account made with Google has no password, so Google cannot be disconnected from it. A password reset or change also disconnects a Google account whose email is not the account's email, and tells the customer by email; after a change the page says so too, because an account without an email gets no notice (there, every Google account counts as another email). One with the same email stays.

## Make the Google OAuth client (owner, about 15 minutes)
Use the shop's own Google account (the one that owns Search Console is easiest). Menu names in Google Cloud change; pick the closest one.

1. Open **console.cloud.google.com** → project picker → **New project**. Name: the shop's name (e.g. "Arvex shop"). Create, then select it.
2. **Google Auth Platform → Branding** (older consoles: "OAuth consent screen"):
   - App name: the shop's name, as on the signboard.
   - User support email: the shop's email.
   - App domain: home page `https://<DOMAIN>`, privacy policy `https://<DOMAIN>/privacy`, terms `https://<DOMAIN>/terms`.
   - Authorised domains: `<DOMAIN>` (e.g. `arvexit.com`).
   - Developer contact: the shop's email. Save.
   - A logo is optional. Adding one starts Google's brand check (a few days); leave it out to start at once.
3. **Audience:** user type **External**. Press **Publish app** so it is "In production". (The shop asks only for name, email and profile picture, which need no Google review.)
4. **Data access / Scopes:** nothing to add (`openid`, `email`, `profile` are the defaults).
5. **Clients → Create client** → type **Web application**, name "Shop sign-in".
   - **Authorised redirect URIs → Add URI:** `https://<DOMAIN>/account/google/callback`
     - Arvex: `https://arvexit.com/account/google/callback`
     - Staging, if you test there: add `https://<staging domain>/account/google/callback` too.
   - Authorised JavaScript origins: leave empty (nothing runs in the browser).
   - Create. Copy the **Client ID** and the **Client secret**. The secret goes only into the server's env file and the vault, never into chat, email or git.

## Turn it on (lead, on the host)
1. In `/srv/<project>/.env` set (see `infra/production.env.example`):
   ```sh
   GOOGLE_CLIENT_ID=<client id>.apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=<client secret>
   ```
2. Deploy (or restart `medusa-server` and `storefront` with the same release, [deploy.md](deploy.md)). The storefront shows the button when `GOOGLE_CLIENT_ID` is set (compose passes `GOOGLE_SIGN_IN=on`).
3. Nothing changes in Caddy or Cloudflare: the browser only visits the shop and Google. `api.<DOMAIN>` keeps `/auth/customer/google*` closed (404) on purpose.

## Check it
- Open `https://<DOMAIN>/account/login` in a private window: "Continue with Google" is under the form.
- Sign in with a Google account that has no account here: you land on **Profile** with "Add your mobile number". Add one and save; you go on to the page you came from.
- Sign out. Sign in with Google again: the same account, no mobile question.
- Profile → Security says "You sign in with Google" (an account made with Google has no password).
- A Google account whose email is already on a customer: the sign-in page shows the "sign in, then connect Google from your Profile" message. Sign in with the mobile number, Profile → Connect Google: connected; sign out and Google now signs in to that account.
- Admin → Settings → Audit log: `customer.google_created` / `customer.google_connected` / `customer.google_disconnected` rows.

## Limits to know
- **Disconnect does not sign out other devices.** Disconnecting Google (or a Google login removed by staff) stops new Google sign-ins at once, but a session already started with Google stays valid until it expires (up to 1 day, the customer token's lifetime). If an account may be misused, staff should also change its password/login and wait out that day, or rotate `JWT_SECRET` (signs everyone out).
- **The one-time Google `state` is kept in Redis** (20 minutes, key prefix `medusa-cache:`), so a sign-in started before a backend restart can still finish. While Redis is down, Google sign-in is refused at once ("Google sign-in didn't work"); customers can still sign in with their mobile number.

## Troubleshooting
| What the shopper sees | Cause | Fix |
|---|---|---|
| Google says **redirect_uri_mismatch** | The callback address in the client is not exactly `https://<DOMAIN>/account/google/callback` | Fix the URI in step 5 (https, no trailing slash) |
| "Google sign-in didn't work" | Keys missing or wrong, the backend is down, or the sign-in took over 10 minutes | Check the env file and `dc logs medusa-server storefront` |
| "Your Google account's email is not verified" | Google has not verified that address | The shopper verifies it at Google or uses the mobile number |
| No Google button | `GOOGLE_CLIENT_ID` empty | Set both keys and deploy |
| "This number already has an account" on Profile | The number belongs to another account | The shopper signs in with that number instead; staff can merge by hand |

## Turn it off
Empty both keys and deploy. Accounts made with Google stay, but have no password, so their owners cannot sign in until it is on again; staff can still find them and their orders in the admin. Turn it off only if you must.
