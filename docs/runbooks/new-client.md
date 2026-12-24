# A new client installation

Issue 128. Every shop is an installation of its own: nothing it stores or signs in with may open another shop (ADR [0004](../architecture/adr/0004-one-installation-per-client.md); the list of what is shared and what is not is in [environments.md](../architecture/environments.md) section 7). This is the order of work, with the separation checks at the end. The details are in the linked files.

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
- [ ] A vault of its own. Our people get a named, delegated role ([../access/onboarding.md](../access/onboarding.md)).

## 3. On the server

- [ ] Host, env file and first install: [../../infra/README.md](../../infra/README.md) sections 1 and 2. **Generate every secret new**; never start from another shop's env file.
- [ ] Catalogue: [catalogue-first-import.md](catalogue-first-import.md). Then [backups.md](backups.md) and one [restore](restore.md).
- [ ] The two alert mails arrive: [monitoring.md](monitoring.md).
- [ ] Opening the shop: [go-live-arvex.md](go-live-arvex.md).

## 4. Separation checks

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
