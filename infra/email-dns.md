# Email sending: Brevo set-up and DNS (SPF, DKIM, DMARC)

**For:** devops + owner · **Issue:** #487 · **Applies to:** every client installation (example: TMEBD on `tmebd.com`)

Order emails are sent through **Brevo's free tier** (300 emails a day, no card). The Brevo account is in the **client's name** (HANDOFF §2). The API key is entered in **admin → Integrations → Transactional email**, never in an env file or in git.

## 1. Brevo account (owner, once per client)
1. Sign up at brevo.com with the client's business email. Free plan.
2. **Senders, Domains & Dedicated IPs → Domains → Add a domain:** enter the shop domain (`tmebd.com`) and choose "authenticate it myself". Brevo then shows the exact records for section 2.
3. **Senders → Add a sender:** `orders@<domain>` (or the address the client wants), with the shop name as the sender name.
4. **SMTP & API → API keys → Generate a new API key**, named `store-<env>`. Paste it straight into the admin Integrations screen; don't store it anywhere else. Use a separate key for staging and for production.
5. In admin, set **Mode = sandbox** on staging: Brevo accepts the request but delivers nothing (`X-Sib-Sandbox: drop`). Set **Mode = live** on production only after the DNS checks in section 3 pass.

## 2. DNS records (devops, in Cloudflare DNS for the domain)
Copy the **exact values Brevo shows** in step 1.2. The table shows what they look like. All records are DNS only (grey cloud).

| Type | Name | Value (example) | Purpose |
|---|---|---|---|
| TXT | `@` | `brevo-code:<code from Brevo>` | proves you own the domain |
| CNAME | `brevo1._domainkey` | `b1.<domain>.dkim.brevo.com` | DKIM key 1 |
| CNAME | `brevo2._domainkey` | `b2.<domain>.dkim.brevo.com` | DKIM key 2 |
| TXT | `@` | `v=spf1 include:spf.brevo.com ~all` | SPF (see below if one exists already) |
| TXT | `_dmarc` | `v=DMARC1; p=none; rua=mailto:<owner mailbox>` | DMARC, report-only at launch |

**SPF: only one record per domain.** If the domain already sends mail (Google Workspace, cPanel or the old host's mailbox), **merge** the include into the existing record instead of adding a second one. For example, `v=spf1 include:_spf.google.com include:spf.brevo.com ~all`. Two `v=spf1` records make SPF fail for every sender. Copy the current MX/TXT records before the DNS move (#104 runbook).

**DMARC:** start with `p=none` and read the reports for 2–4 weeks. Then move to `p=quarantine`. If a DMARC record already exists, keep it.

## 3. Checks before switching to live
- Brevo → Domains shows the domain as **Authenticated** (DKIM ✓, DMARC ✓).
- Send a test order on staging with Mode = live to a Gmail and a Yahoo inbox (launch plan R8). In Gmail, open *Show original*: **SPF: PASS, DKIM: PASS, DMARC: PASS** for the shop domain.
- The Bangla email renders correctly in the Gmail web app and in the Gmail mobile app.

## 4. What the app sends
| Email | When | To |
|---|---|---|
| Order placed (COD: "we'll call to confirm"; pickup: "we'll tell you when it's ready") | order placed | customer, in the language they shopped in |
| New order alert | order placed | staff addresses in settings → `order_alerts` |
| Shipped (courier + tracking link) | staff mark the order shipped (#624) | customer |
| Ready for pickup | staff mark a pickup order ready (#624) | customer |
| Cancelled | order cancelled | customer |

Sending never blocks checkout. A failed email (Brevo down, or the key not set yet) is tried again when it is 10 minutes, 30 minutes, 1, 4 and 12 hours old; after that it stays marked as failed.
