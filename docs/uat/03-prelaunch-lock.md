# UAT script: the pre-launch Cloudflare Access lock

Issue #628. Before launch the whole shop sits behind Cloudflare Access: only people whose email is on the list can open it. At launch the lock is taken off the shop and stays on the admin. This script proves both states. Steps to take the lock off: [go-live-arvex.md](../runbooks/go-live-arvex.md). Background: [cloudflare-access.md](../runbooks/cloudflare-access.md).

Variables: `{SHOP}`, `{ADMIN}`, `{CMS}`, `{API}` (`https://api.<domain>`) as in [README.md](README.md).

Tester: ________ Date: ________

The "anonymous" steps need a browser that is **not** signed in to Cloudflare: use a private window on a phone or laptop that has never opened the shop, or a phone on mobile data. A second person can help.

Who does what: the test lead does the browser steps. The developer does the `curl` steps from a terminal (they work the same from any laptop).

---

## Part A. Before launch (locked)

| No.  | Step                                                                                                     | Expected                                                                                                                       | Result |
| ---- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------ |
| L1.1 | In a private window open `{SHOP}`.                                                                       | You see the Cloudflare Access sign-in page (asks for an email). You do not see any shop page.                                  |        |
| L1.2 | Type an email address that is **not** on the list.                                                       | No code is sent. A message says you are not allowed.                                                                           |        |
| L1.3 | Type a tester email that **is** on the list. Open the email and type the code.                           | The shop opens normally.                                                                                                       |        |
| L1.4 | With the shop open, place a COD order (S4).                                                              | It works. Cart, checkout and tracking are not blocked by the lock. If a form fails only while locked, check whether `api.` needs to be inside the same Access application as the shop.           |        |
| L1.5 | In a private window open `{ADMIN}`.                                                                      | The Access sign-in page shows first, never the admin login.                                                                    |        |
| L1.6 | After the Access code, open `{ADMIN}` again.                                                             | The admin login page shows. Sign in with your own admin account.                                                               |        |
| L1.7 | In a private window open `{CMS}`.                                                                        | The Access sign-in page shows.                                                                                                 |        |
| L1.8 | Developer: `curl -sI {SHOP}/` from a terminal.                                                           | A redirect (302) to a `cloudflareaccess.com` address, not a 200 page.                                                          |        |
| L1.9 | Developer: `curl -sI {SHOP}/robots.txt` and `curl -sI {SHOP}/sitemap.xml`.                               | Also redirected to Access. A search engine cannot read the shop at all.                                                        |        |
| L1.10 | Developer: `curl -sI {API}/health`.                                                                     | Follows the owner's decision for the API host: either it is also locked (302 to Access), or it is open and answers 200 with no shop data. Write down which. | |
| L1.11 | Developer: `curl -sI {ADMIN}/app` with no Access cookie.                                                | 302 to Access. If the request somehow reaches the server it must be 403, never the admin.                                      |        |
| L1.12 | Search Google for `site:` plus the shop domain (only meaningful after the lock was on for a few days).  | No pages of the shop are listed.                                                                                               |        |
| L1.13 | Remove a tester from the Access list (test with a spare test email). Ask them to reload.                | Within a few minutes they are asked for the code again and are refused.                                                        |        |

## Part B. After the lock is taken off the shop (done on go-live day)

| No.  | Step                                                                                         | Expected                                                                                                                      | Result |
| ---- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------ |
| L2.1 | In a private window on mobile data open `{SHOP}` and `{SHOP}/bn`.                            | The shop opens at once without any code.                                                                                      |        |
| L2.2 | `curl -sI {SHOP}/` and `curl -s {SHOP}/robots.txt`.                                          | 200. robots.txt allows crawling (`Allow: /`), blocks only `/api/`, and lists the sitemaps. It does **not** say `Disallow: /`. |        |
| L2.3 | `curl -sI {SHOP}/` and look for `X-Robots-Tag`.                                              | No `noindex` header on the shop's normal pages.                                                                               |        |
| L2.4 | Open `{SHOP}/sitemap.xml` and `{SHOP}/sitemaps/bn.xml`.                                      | Both list pages. They use the shop's real domain, not a staging name.                                                         |        |
| L2.5 | View the source of the home page (right click, View source). Search for `noindex`.           | No `noindex` on the home, category and product pages. The info pages that are still placeholders do have it (known, see the go-live runbook). | |
| L2.6 | Open `{ADMIN}` and `{CMS}` in a private window.                                             | Still Access sign-in. The admin is not public.                                                                                |        |
| L2.7 | Open `{SHOP}/admin` and `{SHOP}/app`.                                                        | "Page not found". The admin is not reachable through the shop address.                                                        |        |
| L2.8 | `curl -sI {API}/admin/users` and `curl -sI {API}/app`.                                       | 404.                                                                                                                          |        |
| L2.9 | Open `https://www.<domain>`.                                                                 | It reaches the shop. (Caddy serves both names; no redirect is set up, so note what you see.)                              |        |
| L2.10 | Open `http://<domain>` (no s).                                                              | It goes to `https://` at once.                                                                                                |        |
| L2.11 | Place a COD order from a phone on mobile data (S4).                                          | Works end to end. The order shows in the admin.                                                                               |        |

## Part C. Putting the lock back (rollback test, 5 minutes)

| No.  | Step                                                                                   | Expected                                                              | Result |
| ---- | -------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ------ |
| L3.1 | Following the runbook, re-apply the Access lock on the shop hostnames.                 | Takes under five minutes.                                             |        |
| L3.2 | Repeat L1.1.                                                                           | The Access sign-in page shows again.                                  |        |
| L3.3 | Take the lock off again (runbook) and repeat L2.1.                                     | The shop is public again.                                             |        |

Do Part C once during UAT (before the real launch), not on launch day.

---

All steps run? Yes / No. Failed steps and bug numbers: ____________________

Tester signature: ________________ Date: __________
