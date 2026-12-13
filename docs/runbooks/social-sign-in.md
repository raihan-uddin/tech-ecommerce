# "Continue with Google" and "Continue with Facebook" for customers

Source: issue #920 (Figma social 252:48140), `apps/backend/src/modules/auth-google`, `apps/backend/src/modules/auth-facebook`, `apps/backend/src/lib/social-customer.ts`, `apps/backend/src/api/hooks/facebook/data-deletion`, `apps/storefront/src/lib/social-sign-in.ts`.

Google is described first; Facebook works the same way, with the differences in its own section below.

Shoppers can sign in or create an account with their Google account, next to the mobile-number sign-in. It is **off** until this shop has its own Google OAuth client. Each shop (installation) needs its own client: never share one between shops.

## How it works (one paragraph)
The button goes to `https://<DOMAIN>/account/google`. The shop's server asks the backend for Google's sign-in page and sends the shopper there. Google sends the shopper back to **`https://<DOMAIN>/account/google/callback`**. The server checks the one-time code with Google, then:
- the Google account was used here before: signs in to that account;
- a customer account with the **same email** exists: **refused** (no sign-in, no second account). The page says: "An account with this email already exists — sign in with your mobile number and password, then connect Google from your Profile." Account emails are typed in by shoppers and never checked, so joining by email could hand someone else's sign-ins to whoever registered that email first;
- otherwise: a new account is made with the name and email from Google. It has no mobile number yet, so the shopper is asked to add one (one account per number, as always).

Only a Google account whose email Google has **verified** is accepted. Google's tokens are never stored. The audit log records `customer.google_created`, `customer.google_connected` and `customer.google_disconnected` (no email or token in the log).

**Profile → Security:** a signed-in customer can **Connect Google** (or Facebook): the provider's page opens and that login is joined to this customer, unless it already belongs to another customer here or this customer already has one. **Disconnect** removes it, as long as the account keeps another way to sign in (the mobile number and password, or the other provider).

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
- A Google account whose email is already on a customer: the sign-in page shows the "sign in, then connect Google from your Profile" message. Sign in with the mobile number, Profile → Connect Google: connected; sign out, and Google now signs in to that account.
- Profile → Security says "You sign in with Google" (or Facebook) (an account made with Google has no password).
- Admin → Settings → Audit log: `customer.google_created` / `customer.google_connected` / `customer.google_disconnected` rows.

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

## Facebook

### What differs from Google
- Facebook gives the email only when the person has a confirmed email and lets us see it. **With an email that is already on an account:** refused, as for Google (sign in with the mobile number, then Connect Facebook on Profile). **With a new email:** a new account with it. **Without an email:** always a new account made from the name (never matched by name). Such an account has no email and no password: the shopper adds the mobile number on Profile; an email can be added by staff (the Store API does not let customers set one).
- Graph API version **v26.0** (`GRAPH_VERSION` in `apps/backend/src/modules/auth-facebook/service.ts`). Meta supports a version for about two years: move it up when Meta's changelog says it ends.
- **Data deletion (Meta requires it):** when someone removes the app on Facebook or asks for deletion, Meta calls `https://api.<DOMAIN>/hooks/facebook/data-deletion` with a request signed with the app secret. The shop removes that Facebook login (and the name and email Facebook gave) at once and answers with a status page, `https://<DOMAIN>/account/facebook/deletion?code=…`. The customer account and its orders stay (sales records); the audit log gets `customer.facebook_data_deleted` with the confirmation code. Full account erasure stays the "Personal data requests" process ([personal-data-requests.md](personal-data-requests.md)).

### Make the Meta app (owner, about 20 minutes)
Use the shop's own Meta (Facebook) account that manages its Page. Menu names in Meta for Developers change; pick the closest one.

1. Open **developers.facebook.com** → **My Apps → Create app**. Use case: **Authenticate and request data from users with Facebook Login**. App name: the shop's name. Contact email: the shop's email. Link the shop's **Business portfolio** if asked.
2. **Use cases → Facebook Login → Customise**:
   - Permissions: `public_profile` and `email` (both are standard; no App Review needed). Press **Add** on `email` if it is not added.
   - **Settings:** Client OAuth login **on**, Web OAuth login **on**, Enforce HTTPS **on**, Use Strict Mode for redirect URIs **on**, Login with the JavaScript SDK **off**.
   - **Valid OAuth Redirect URIs:** `https://<DOMAIN>/account/facebook/callback`
     - Arvex: `https://arvexit.com/account/facebook/callback`
3. **App settings → Basic:**
   - App domains: `<DOMAIN>` (e.g. `arvexit.com`).
   - Privacy policy URL: `https://<DOMAIN>/privacy`
   - Terms of service URL: `https://<DOMAIN>/terms`
   - **User data deletion:** choose **Data deletion callback URL** and enter `https://api.<DOMAIN>/hooks/facebook/data-deletion` (Arvex: `https://api.arvexit.com/hooks/facebook/data-deletion`). (The instructions page `https://<DOMAIN>/account/facebook/deletion` also works if Meta asks for an instructions URL instead.)
   - Category: Shopping. App icon (1024 × 1024): the shop's logo.
   - Add platform → **Website**, Site URL `https://<DOMAIN>/`.
   - Save. Copy the **App ID** and the **App secret** (Show). The secret goes only into the server's env file and the vault.
4. **Publish:** switch the app from **Development** to **Live** (top of the dashboard). Meta may ask you to finish **Business verification** or a data-use check first; do it with the shop's trade licence. Until the app is Live, only the app's own admins and testers can sign in.

### Turn it on (lead, on the host)
1. In `/srv/<project>/.env` set `FACEBOOK_APP_ID=<app id>` and `FACEBOOK_APP_SECRET=<app secret>` (see `infra/production.env.example`).
2. Deploy. The storefront shows "Continue with Facebook" when `FACEBOOK_APP_ID` is set (`FACEBOOK_SIGN_IN=on`).
3. Nothing changes in Caddy or Cloudflare. `/hooks/*` on `api.<DOMAIN>` already reaches the backend (Meta's deletion callback); `/auth/customer/facebook*` stays closed there on purpose. If Cloudflare Access ever protects `api.`, leave `/hooks/*` outside it.

### Check it
- "Continue with Facebook" under the Google button on `/account/login`; sign in with a Facebook account (an app admin's while the app is still in Development).
- On Facebook: Settings and privacy → Settings → **Apps and websites** → remove the shop. Within a minute the person's Facebook login is gone (Admin → Audit log: `customer.facebook_data_deleted`); signing in with Facebook again makes a new login and links by email if Facebook gives one.

### Troubleshooting (Facebook)
| What the shopper sees | Cause | Fix |
|---|---|---|
| Facebook says **URL blocked** / "redirect URI is not whitelisted" | The redirect URI is not exactly `https://<DOMAIN>/account/facebook/callback` | Fix it in Facebook Login → Settings |
| "App not active" / only admins can sign in | The app is still in Development | Switch it to Live (step 4) |
| "Facebook sign-in didn't work" | Keys missing or wrong, or the sign-in took over 10 minutes | Check the env file and `dc logs medusa-server storefront` |
| No Facebook button | `FACEBOOK_APP_ID` empty | Set both keys and deploy |
