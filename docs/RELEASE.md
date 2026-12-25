# Releases: how one is cut and shipped

Issue #16. One template, many clients: **one version tag builds the images for every client**, and each client's installation is then deployed from that same tag (HANDOFF; ADR 0004). This page is the short path. The step-by-step commands live in [runbooks/deploy.md](runbooks/deploy.md); this page does not repeat them. Server addresses, hosts and emails are not written here (public repo); the lead's private notes have them.

## Versions

- Tags are `vMAJOR.MINOR.PATCH` ([semantic versioning](https://semver.org)), cut from `main` only, counted from the last tag (`git tag --sort=-creatordate | head -1`).
- **Which number to raise** (standard practice, owner decision 14 Dec 2026). Look at everything merged since the last tag; the highest row that applies wins:

  | Raise                | When the release holds…                                                                                                                                                                          | Examples                                          |
  | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------- |
  | **MAJOR** (`v1.0.0`) | Only by the owner's decision: the platform is declared stable (1.0); after that, a change that breaks an installation's data, config or URLs and needs work for each client.                     | —                                                 |
  | **MINOR** (`v0.3.0`) | Any new feature a shopper or staff member can see or use; a new admin page, API route or integration; a change to what is collected about visitors or to the privacy text; a database migration. | GA4 events, Consent Mode for all, spec CSV import |
  | **PATCH** (`v0.3.1`) | Only fixes, copy or style changes, performance, tests, docs or dependency updates: no new feature and no migration.                                                                              | Shorter key specs, a broken link                  |

  Raising MINOR resets PATCH to 0; raising MAJOR resets both. PR titles say the kind of change (`feat` → MINOR; `fix`, `perf`, `docs`, `test`, `chore` → PATCH), so the release notes show the bump at a glance.

- Up to v0.2.9 every release raised PATCH only, features included. The table applies from **v0.3.0** (14 Dec 2026) on.
- **Never move or reuse a tag.** A bad release is fixed with a new tag ([runbooks/rollback.md](runbooks/rollback.md)).
- There is no changelog file. The GitHub Release for each tag carries the notes (see step 3).

## 1. Before tagging

- `main` is green. Branch protection on `main` requires the guardrails, lint/typecheck/test/build, backend integration and both e2e checks, so a merged PR already passed them.
- **Migrations:** a change that adds a migration or changes data must say so in its PR ("Migration" or "Left open" section). Collect these before tagging; they go into the release notes and the deploy plan.
- **Env changes:** a new or renamed environment variable is listed in the PR and added to the installation's env file _before_ the deploy.
- For production, the owner approves the version.

## 2. Tag

On the up-to-date `main`:

```sh
git tag vX.Y.Z && git push origin vX.Y.Z
```

The tag starts `.github/workflows/release.yml`:

1. builds the **backend** image;
2. lists `clients/*` and builds one **storefront** image per client (the theme and `NEXT_PUBLIC_*` values are baked at build time, so one image per client);
3. pushes all images to GHCR as `…/backend:vX.Y.Z` and `…/storefront-<client>:vX.Y.Z`.

Platforms come from the repo variable `IMAGE_PLATFORMS` (set to `linux/amd64` for the current host). A failed build can be re-run from the Actions tab with the existing tag (the workflow's manual `tag` input).

## 3. GitHub Release and notes

When the images are built, the `github-release` job creates the GitHub Release for the tag with generated notes (the merged PR titles since the previous tag). If a release for the tag already exists, the job leaves it alone, so edit the notes by hand when needed. Add a line for each migration and each new environment variable from step 1.

## 4. Deploy

On the server, as the deploy user, from the repo checkout there (update it first: `git -C ~/tech-ecommerce pull`, because `deploy.sh` itself comes from the checkout and only the `infra/` folder comes from the tag):

```sh
~/tech-ecommerce/infra/scripts/deploy.sh /srv/<client>-prod vX.Y.Z
```

`deploy.sh` does, in order: fetch the tag's `infra/` folder, validate the Compose file, pull the images, start the data services, **take a pre-deploy backup** (not on a first install), **run the Medusa migrations**, start everything and wait for health, then run the **smoke test** (API health, the admin and CMS refused without Cloudflare Access, private files and private bucket not public, Payload admin not on the shop host, `/ready` inside the container). The last log line must read `✔ vX.Y.Z is live on <project>`; the log is `<env-dir>/deploy.log`.

**Several clients:** deploy one at a time. Each client has its own env dir and database. Check each one by hand before starting the next. There is no automatic roll-out across clients; the `pnpm release:rollout` script from the issue was not built.

A deploy of the same version twice is safe: it restarts only containers whose configuration changed. An env-file change takes effect with the next deploy.

## 5. After the deploy

1. The `✔ … is live` line, then open the shop and the admin once.
2. **Search:** changed search settings (searchable fields, synonyms, ranking) are applied by the worker itself within five minutes of the update, with no step by hand; the worker log then has `[search] settings changed: <n> indexed, <m> removed`. Reindex by hand only if the release changed products, attributes or the indexed document alone ([runbooks/search-reindex.md](runbooks/search-reindex.md)).
3. **Speed check** from any machine (read-only, no secrets):
   ```sh
   infra/scripts/speed-check.sh https://<shop-domain>
   ```
   It fetches home, one category and one product three times each (run 1 is the cold render) and then one PageSpeed run. Set `PSI_KEY` in the environment for your own quota. Cold first visits after a deploy are expected to be slower; warm pages should be fast. If warm pages are slow, look at the server (CPU, the catalogue read) before the code.
4. If error tracking is on, watch for new errors for 15 minutes.
5. Pages whose text, SEO or images changed through an import need the cache refreshed ([runbooks/cache-purge.md](runbooks/cache-purge.md)).

## 6. If it fails

- **The script fails** (containers not healthy or the smoke test fails): it starts the previous release again by itself and exits non-zero. Read the end of `deploy.log`.
- **It passed but is wrong** (bad prices, broken checkout): **roll back by deploying the previous tag**, which is a normal deploy of the older version:
  ```sh
  ~/tech-ecommerce/infra/scripts/deploy.sh /srv/<client>-prod "$(cat /srv/<client>-prod/previous-release)"
  ```
- Migrations may already have run. If the shop works on the older code, leave it and fix forward. If the data was damaged, the database is restored from the pre-deploy dump, which loses the orders since then: the owner decides ([runbooks/rollback.md](runbooks/rollback.md), [runbooks/restore.md](runbooks/restore.md)).

## Related

[runbooks/deploy.md](runbooks/deploy.md) · [runbooks/rollback.md](runbooks/rollback.md) · [runbooks/restore.md](runbooks/restore.md) · [runbooks/maintenance.md](runbooks/maintenance.md) · `infra/README.md` (first install, hosts, secrets) · `.github/workflows/release.yml`
