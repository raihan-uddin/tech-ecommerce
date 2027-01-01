# A new client installation

Issues 128 and 2143. Every shop is an installation of its own: nothing it stores or signs in with may open another shop (ADR [0004](../architecture/adr/0004-one-installation-per-client.md); the list of what is shared and what is not is in [environments.md](../architecture/environments.md) section 7). This is the order of work, with the separation checks at the end. The details are in the linked files.

Copy this list into the client's private folder and fill it in there. Never commit account names, addresses or keys: this repository is public.

## 1. In the code

- [ ] `clients/<id>/`: copy a folder, change every value ([../../clients/README.md](../../clients/README.md)). `pnpm build` refuses an invalid file.
- [ ] Info pages in `clients/<id>/content/`: the new shop's own facts and texts, none copied from another shop.
- [ ] Add `<id>` to both `client:` lists in `.github/workflows/ci.yml` (browser tests and pictures). The release builds an image for every client folder by itself.
- [ ] No client name in the code: the guardrails job checks it.

## 2. Accounts, all in the client's name

Rules and register: [../templates/account-register.md](../templates/account-register.md).

- [ ] Server, domain, Cloudflare account and zone, email sender, analytics, payment and courier accounts.
- [ ] A tunnel, R2 buckets (media, private, backup) and tokens that are limited to **this** client's zone and buckets.
- [ ] The private bucket has the CORS rule for product files: [../../infra/README.md](../../infra/README.md) section 2, step 2.
- [ ] A vault of its own. Our people get a named, delegated role ([../access/onboarding.md](../access/onboarding.md)).

## 3. On the server

- [ ] Host, env file and first install: [../../infra/README.md](../../infra/README.md) sections 1 and 2. **Generate every secret new**; never start from another shop's env file. `AUTH_MFA_ENCRYPTION_KEY` is one of them: while it is empty, nobody can switch on two-factor sign-in.
- [ ] Catalogue: [catalogue-first-import.md](catalogue-first-import.md). Then [backups.md](backups.md) and one [restore](restore.md).
- [ ] The two alert mails arrive: [monitoring.md](monitoring.md).
- [ ] The first day in the admin: section 4.
- [ ] Opening the shop: [go-live.md](go-live.md).

## 4. The first day in the admin

The Owner does this with us, after the installation and before the shop opens. **Keep the order:** each line needs the ones above it. The chapters are in the [staff guide](../staff-guide/README.md).

1. [ ] **Two-factor sign-in.** The Owner switches it on in the profile and puts the recovery codes in the vault ([admin-access.md](admin-access.md), chapter 9). "MFA encryption key is required" means that `AUTH_MFA_ENCRYPTION_KEY` is empty: fill it in (section 3), deploy, and never change it again.
2. [ ] **Email.** Settings → Business & legal → Integrations → Transactional email: Brevo key, sender, mode **live**. Check it: ask for a new password on the sign-in page (**Reset**), and the email arrives ([order-emails.md](order-emails.md)). Without this, invites, alerts and order emails go nowhere. Without a saved key the page says so after **Send invite**. In test mode, or with a wrong key, it still says that the invite was sent, so do the check above.
3. [ ] **Order alerts.** Settings → Business & legal → Order alerts: at least one address that somebody reads all day. **The field starts empty:** without an address nobody is told about a new order. This tab and Settings → System status warn until an address is saved (not in releases without #2135).
4. [ ] **Address and hours.** Business details: the installation already puts the whole address into **Street**. First take out of **Street** what has a field of its own (shop, floor, building, area), or the shop shows it twice (#2141). Fill in the Bangla address, phones, both times for every open day, and switch off the closed days. Then read the address on the home page, in the footer and on the contact page, also in Bangla.
5. [ ] **Delivery charges.** Settings → **Locations & Shipping** → the showroom → the delivery option → **Edit prices**. The same number in both boxes, for inside and outside Dhaka. The admin refuses to save when both boxes are empty; 0 means free delivery. Free delivery above an amount and VAT are in Business & legal, tabs **Delivery** and **VAT**; ask the accountant about VAT.
6. [ ] **Return days.** Business details → Support → **Replacement period (days)**. While it is empty, customers cannot ask for a return on the website. The number is the owner's decision and must match the return policy page.
7. [ ] **The promises on the home page and in the footer.** See the table below. The Owner confirms or changes each one.
8. [ ] **Categories.** They come with the catalogue import ([catalogue-first-import.md](catalogue-first-import.md)). A shop without an import has none: make them first, because customers find a product without a category only on the home page or with its direct link, and the home page shows only slides and tiles of categories that exist.
9. [ ] **Products.** Import, or by hand (chapter 3). By hand, check for every product: price, category, sales channel **Web**, photo, and **Managed inventory** on. Without it the product stays "In stock" for ever; without a price it says "Call for price". **Products overview** has the filters **Stock not counted**, **No price** and **No category** to find them. Then rebuild search ([search-reindex.md](search-reindex.md)).
10. [ ] **One product file through the admin** (Products → Import), with one test product. This is the first real try of the CORS rule. Choosing the file must show how many products will be created. Nothing happens, or the browser console names CORS? Check the rule ([../../infra/README.md](../../infra/README.md) section 2, step 2). **To be proven on the first real bucket: write the result here.** Delete the test product.
11. [ ] **Stock.** A new warehouse says "Not sold in the shop" until it is linked to the sales channel. Count, and upload the count (chapter 2). Settings → Business & legal → Stock: the low-stock limit.
12. [ ] **Staff.** Settings → Roles & staff, one role each, own email. A password has at least 12 characters and is not a common one; the invite page says why one is refused, and the link still works. No email? **Copy link** under **Waiting invites**.
13. [ ] **Test orders,** both to the end: one **with** and one **without** a customer email. Both are in the Order queue, and the shop gets an alert email for both. (Releases without #2135 send no alert for an order without an email.) Then one showroom pickup, and one order in Bangla. Cancel them afterwards.
14. [ ] Settings → System status: every part you use says **Works**, "Two-factor sign-in" says **Key is set** (only the Owner sees that line), no email waits, the email service is not in test mode.

### Promises a new shop makes by itself

A new shop shows these before anybody has written anything. They are promises to customers: **the Owner confirms each one, or it is changed before the shop opens.** Write the answer and the date in the private copy.

| Where | What it says by default | How to change it |
|---|---|---|
| Home page, under the slides | "Nationwide Delivery: delivery to every district"; "Genuine Products: official brand warranty"; "Installation: by trained technicians"; "Free site survey" | Business details → **Highlights** |
| Footer | "Nationwide Delivery"; "Official Warranty: genuine products only"; "Warranty support: help with your maker's warranty"; "Installation: by trained technicians"; "Expert Support: call or visit our showroom" | The same **Highlights** |
| Home page slides and banners | The client's own texts from `clients/<id>/client.json`; read each one, for example "with official warranty" | **Home banners** → **Edit these banners** |
| Product cards | "In stock · official warranty", for every product with a warranty in months | The warranty of the product |

- One saved highlight replaces **all** the built-in ones, on the home page and in the footer. So write down everything that is true, up to five, in both languages.
- The installation and site survey promises show only for a client with `features.installation` in `client.json`.
- With a free-delivery amount, the first promise becomes "Free Delivery: on orders over that amount".

## 5. Separation checks

Do them once before opening, and again when two shops ever share a host. Write the date and the result in the private copy. Every one must be **refused**.

- [ ] **Env files:** no secret is the same in two installations. Compare fingerprints, never the values. Run this for each installation and compare the lists (settings such as `ADMIN_ACCESS` may be equal, passwords, keys, tokens and secrets may not):

  ```sh
  grep -E '^[A-Z0-9_]*(PASSWORD|SECRET|KEY|TOKEN)[A-Z0-9_]*=.' /srv/<project>/.env \
    | while IFS='=' read -r k v; do printf '%s %s\n' "$k" "$(printf %s "$v" | sha256sum | cut -c1-12)"; done
  ```

- [ ] **Database:** shop A's database user and password against shop B's Postgres. Postgres is reachable only inside its own Docker network, so there must be no answer from outside at all.
- [ ] **R2:** shop A's token lists shop B's bucket.
- [ ] **Cloudflare:** shop A's purge token purges shop B's zone.
- [ ] **Server:** the deploy key and SSH key for shop A on shop B's host. (Our own DevOps key may be on both: then it is one named person in both registers.)
- [ ] **Admin:** a staff login of shop A on shop B's admin. The page says "Invalid email or password".
- [ ] **Backups:** shop A's age key on one of shop B's backup files.
