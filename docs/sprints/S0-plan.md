# Sprint 0 · Foundation: refined build plan

**Prepared:** 3 Dec 2026, by the product analyst, for the lead. **Revision 2** (same day) applies the owner's decisions on schedule, secrets, admin protection and hosting, plus the architect's replies. **Status:** proposal. No GitHub issue was edited. The owner approves changes to issue text.

**Schedule of record (owner, 3 Dec 2026):** the Build Plan's 8 sprints, not the S0–S8 slice milestones.
- Sprint 0 + S1–S7.
- Sprint 0 runs **14–27 Dec 2026**. Victory Day (16 Dec) is a public holiday in Bangladesh.
- Code freeze 11 Apr 2027. Testing with TMEBD 12 Apr–2 May. Soft launch 3 May. Public launch 25 May. Eid break 8–14 Mar.

**Build Plan source.** I could not read the Build Plan itself: it is a Claude Doc, and this agent has no Claude Docs tool. Sprint scope below comes from what the backlog drafts quote from it (`tools/backlog/drafts/A.json`, `merged.json`). Those quotes are:
- Sprint 0 Shared: monorepo, CI/CD with `deploy tmebd`, staging VPS + Cloudflare + R2, daily backups, tokens, Meilisearch installed and indexing.
- Sprint 0 Backend: Medusa, data model, import, researched content.
- Sprint 0 admin: "Admin shell (modern version B) with login and roles". Superseded: Medusa admin + extensions at launch, roles kept.
- Sprint 0 client side: accounts, hosting card, named contacts.
- S1: admin products/stock (bulk + CSV).
- S2: all storefront catalogue, including product pages.
- S5: account pages, Notify me, wishlist, reviews, warranty claims, invoices.
- S6: Theme & Layout + CMS/Bangla/coupons/analytics.
- S7: production hosting.

**Rows marked "check" in §8 need the lead to confirm them against the doc.**

**Sources checked:**
- `docs/HANDOFF.md`: decisions 1–10 and the 3 Dec session record.
- `docs/WORKFLOW.md`: §2 layout, §3 roles, §4 slice loop, §7 definition of done, §8 design exports.
- `docs/TECH-STACK.md` and `docs/BACKLOG.md`.
- `docs/admin-panel-spec.md` §5.2 and §5.9.
- The issue bodies as of 3 Dec 2026, issue #1 and issue #367.
- The architect's ADR 0001 and reply (branch `docs/system-design`).

**Scope refined in detail:** A-01 #2–#10 · A-02 #12, #15, #17 · A-06 #38–#42 · A-07 #44 · C-01 #275–#279 · C-02 #281–#285, #294 · A-15 #120, #123, #124 · A-09 #58–#60.
**Added in revision 2:** the other Build Plan Sprint 0 items get short notes in §3.9 (#19, #20, #22, #25, #27, #61–#66, #96, #125, #130, #161, #289, #299).

---

## 0. Owner decisions applied (3 Dec 2026)

| # | Decision | Effect on Sprint 0 |
|---|---|---|
| D1 | Schedule of record = Build Plan sprints | The Sprint 0 scope grows to include the import (#61–#66), Meilisearch indexing (#161) and admin protection (#125). The storefront scaffolds can move to S1 (the Build Plan's storefront catalogue is S2). See §2 and §8. |
| D2 | Integration keys (payments, couriers, SMS, email) are entered in **admin settings** and stored **encrypted in the DB**. Only boot secrets (DB password, encryption key, JWT/cookie secrets) are in the server env file. | **#124** shrinks to boot secrets plus a new `SETTINGS_ENCRYPTION_KEY`. The "sandbox keys only on staging" rule moves to the settings module (D-01 #429). **#294** must never store decrypted values. **#27** backups contain encrypted keys, so the encryption key must not sit in the same backup set unprotected (R12). |
| D3 | **Cloudflare Access** in front of Medusa admin and Payload at launch | **#125** moves into Sprint 0 and ships together with **#277**. Staff 2FA at launch = Cloudflare Access + Medusa password. **#289** (TOTP inside Medusa) becomes post-launch or optional (the lead re-maps it). Resolves the #1 item "Admin 2FA". |
| D4 | Hosting accounts are in the **client's name and on the client's card**, with delegated access for us | **#19** and **#96** text ("owner's card") must change. The **#120** register's "paid by us" branch goes. The start of hosting now depends on TMEBD creating the account and adding the card (#96, the A-12 client-input epic). Resolves the #1 item "who pays". |
| A1 | Architect: #58 is **ADR 0008** `docs/architecture/adr/0008-catalogue-data-model.md` | #58's path is fixed. |
| A2 | Architect: audit writes are **fail-closed for our own modules** (same workflow; compensation rolls back) and **fail-open + Redis retry queue + monitoring alert for Medusa core routes** | Becomes owner **approval** item Q9 (replaces the open question). |
| A3 | Architect: first admin = **env bootstrap via the Medusa user CLI, then a forced password change; the seed assigns Owner**. No `pnpm deploy` script name. Token export through plugin/MCP. | Settles findings 3–5. The forced password change is custom work (Medusa has none). It belongs in #282, or #288 if #288 moves into Sprint 0. |

---

## 1. Findings that change the plan

1. **The role list conflicts with an owner-approved decision.** HANDOFF decision 7 lists **10** default roles: Owner, Manager, **Order manager**, Sales/Showroom, Warehouse/Stock, Accounts, **Content & SEO**, **Writer**, Support read-only, Developer/our support. The C-02 epic (#280), #281 and #282 list **8**: there is no Order manager or Writer, and "Content editor" replaces Content & SEO. Other backlog issues already refer to "Order manager". #281 adds a snapshot test of the matrix, so the role list must be settled **before #281 starts** (owner question Q1).
2. **Duplicates to merge before build:**
   - Seeding: #5, #275 and #276. Proposal: #5 is the scaffold only, #275 owns the store/region/tax/channel/key seed, and #276 owns the locations.
   - Worker split: #5 (`MEDUSA_WORKER_MODE`) and **#25**. Proposal: fold #25 into #5, keeping #25's two acceptance criteria.
   - Storefront Medusa client: #6 (`lib/medusa.ts`) and **#130**. Proposal: #6 = app shell; #130 = the data layer. Both move to S1 (§8).
   - Brand module: **#59** (A-09) and **#299** (C-03). Proposal: #59 = model, link, store/admin API and migration (Sprint 0, needed by the import); #299 = the Brands admin page and product widget only (S1).
3. **First admin account:** settled by the architect (A3). #5 bootstraps the user from env with the Medusa user CLI. #282 gives that user the Owner role and forces a password change. #277 drops "one-time password".
4. **`pnpm deploy` is a built-in pnpm command.** Rename the command used in #11 and #15. The architect picks the name and records it in `environments.md`.
5. **Figma's Variables REST API is only available on Enterprise plans.** #38 uses a stored read-only `use_figma` snippet plus a converter (the architect agrees). It cannot be a CI job.
6. **Hosting is now on the Sprint 0 critical path, and it waits on the client.** The staging VPS (#19), Cloudflare (#20) and R2 (#22) are needed by #15, #65, #123, #125, #277, #27 and the #274 epic. They can't start until TMEBD has the hosting account and card (#96, D4) and DNS control (#85). Risk R1.
7. **Committing logo files conflicts with WORKFLOW §8.** #8 commits PNG/SVG exports to `clients/<id>/brand/`, but §8 says never commit design exports (owner question Q2).
8. **Some dependencies point to later sprints or are missing:**
   - #285 depends on #297/#300 (cost module, Build Plan S1).
   - #44 depends on #39, but its Dependencies field says "none".
   - #6 needs the tokens preset, but its Dependencies list only #5.
   - #12 needs #3, #9 and #42, but its Dependencies field says "none".
   - #41 (contrast check) is in milestone S1, but its epic #37 has "contrast passes AA" in Sprint 0.
   - #64 (import workflow) needs #59.
   - #65 needs #22 (R2).
9. **The Payload admin host disagrees between issues.** #20 puts Payload admin on `www.<domain>/cms`. #125 says `admin.<domain>/cms` or `cms.<domain>`. Payload runs inside the storefront app (decision 10), so the Cloudflare Access policy must cover whichever path is chosen, including Payload's auth API routes. The architect decides and records it in `environments.md`.
10. **The architect's ADR 0001 adds `packages/permissions` and `infra/`.** If ADR 0001 is accepted, #3 follows it, and #281's matrix lives in `packages/permissions`.
11. **Some #10 criteria are already met.** 32 labels and all milestones exist. Branch protection is available on this repo's plan, but `main` has none today. Secret scanning and CodeQL on private repos need paid GitHub security add-ons (Q4).
12. **Some photos are not in git:** `data/tmebd/web/` and `images/` are gitignored. CI fixtures must not depend on them. The real photo import (#65) runs from the developer Mac or a release artifact.

---

## 2. Build order (waves) for Build Plan Sprint 0

Rules:
- At most **3 code-writing agents at once** (WORKFLOW §3). The architect, the analyst, the security engineer, the localization specialist and the owner/client tasks do not count toward this limit.
- The Build Plan puts the storefront catalogue in S2, so the storefront and UI scaffolds (#6, #130, #44) move to S1. This frees a slot for the import.
- The three lanes:
  - **Lane A** devops (whole sprint).
  - **Lane B** backend (from wave 2).
  - **Lane C** shared in turn by data, design-system and admin.

| Wave | Target dates | Lane A (devops) | Lane B (backend) | Lane C | Not code (in parallel) |
|---|---|---|---|---|---|
| **0** | before 14 Dec | none | none | none | **TMEBD:** hosting account + card (#96), DNS control (#85), product data owner (#87). **Owner:** Q1, Q2, Q4. **Architect:** ADR 0008 (#58), `environments.md`. |
| **1** | 14–16 Dec | **#3** monorepo, then **#4** docker compose | (waits for #3/#4) | **data:** **#60** ERP extract, then **#62** research merge | **design-system:** prepares the #38 `use_figma` snippet (read only). **Security:** **#120** register template. **Admin:** **#279** research note. |
| **2** | 16–19 Dec | **#7** client.json, **#10** GitHub hygiene, **#9a** test runners | **#5** Medusa scaffold (+#25), then **#275**, **#276** | **design-system:** **#38** token JSON, then **#39** CSS/Tailwind preset | Owner approves ADR 0008. **Data:** **#61** category map and **#63** slugs (pure scripts; they can share Lane C if design-system is waiting on Figma). |
| **3** | 19–22 Dec | **#12** CI, then hosting **#19** → **#20** → **#22** (as soon as the card exists) | **#59** brand + attributes, then **#64** import workflow | **design-system:** **#42** lint rule, **#41** contrast | TMEBD data owner reviews the category map (#61). |
| **4** | 22–25 Dec | **#125 + #277** admin behind Cloudflare Access, then **#15** deploy (15a, then 15b) | **#281**, then **#282** (needs Q1) | **data:** **#65** photos to R2 (needs #22), then **#66** launch-range report | Localization: Bangla text for roles. |
| **5** | 25–27 Dec | **#27** backups, **#124** boot secrets, **#123** server access | **#284a** enforcement, then **#161** Meilisearch indexing | **admin:** **#278** extension scaffold | Sprint review: the owner merges the queue. |

**Critical path:**
- #3 → #4 → #5 → #275 → #59 → #64 → #65/#66 (catalogue on staging).
- In parallel: #96 (client card) → #19 → #22 → #65.
- Roles chain: #281 → #282 → #284a. It needs Q1 by 21 Dec.

**Spill list (in this order, if Sprint 0 runs late):** #161 indexing, #284a, #278, #123, #17, #29, #294a, #283, #285a. Each of these is either needed only once staff start editing in Build Plan S1, or has no dependants in S1. **They must not spill:** #3–#5, #7, #12, #275/#276, #59, #64, #19/#22, #38/#39. The Build Plan S1 (admin products/stock) needs the imported catalogue on staging.

**Moved out of Sprint 0 (proposed):**
- To S1: #6, #130, #44, #40, #8b, #9b, #283, #285 (both parts), #294a. Of these, #294a should land early in S1, before staff edit prices.
- With #288/#295 in S4: #294b.
- Post-launch/optional: #289 (D3).

---

## 3. Proposed acceptance criteria, issue by issue

Conventions:
- "Both clients" means the step is run with `CLIENT_ID=tmebd` and with `CLIENT_ID=arvex`.
- G/W/T means Given / When / Then.
- **Bold** marks new or changed text. Each issue's existing criteria stay unless a criterion is marked **replace** or **remove**.

### A-01 Monorepo, local dev and client config

**#2 (epic)**
- Add: **Given a clean clone on a Mac with Homebrew Node, when I follow README "First run", then backend, storefront and services start with no other steps (proposed target: under 15 min, apart from downloads).**
- Add: **`CLIENT_ID` missing or unknown, so every app exits at start-up with a readable error that lists valid ids.**
- Add: **CI grep finds no client name or contact detail outside `clients/`, `data/`, `docs/` and `tools/` (shared with #7 and #367).**
- Change dependency: **ADR 0001 (monorepo) accepted.**

**#3 Monorepo scaffold**
- Replace "matches WORKFLOW.md §2" with: **"matches WORKFLOW §2 as amended by the accepted ADR 0001 (adds `packages/config`, `packages/permissions`, `infra/`)".**
- Add: **`node -v` under the wrong Node major makes `pnpm i` fail with an `engines` message (not a build error later).**
- Add: **`pnpm -w turbo run build` with `CLIENT_ID=tmebd` and with `CLIENT_ID=arvex` gives two separate cache entries (shown by `--summarize`).**
- Remove from Details: "Remove leftovers of the old `storefront/` prototype". It is already gone (HANDOFF §3 Code).

**#4 Docker compose**
- Add: **One of the ports (5432/6379/7700/9000) is already in use, so `services:up` fails with a message that names the port and the env var that changes it.**
- Add: **`services:reset` without confirmation (non-interactive) does nothing and exits non-zero; `--yes` is required in CI.**
- Add: **The healthcheck status of each service is shown by `pnpm services:status`.**
- Clarify: **The ERP MySQL access is read-only and local-only (developer Mac). The compose `ci` profile never includes MySQL.**
- Clarify Details: **The `payload` DB is created now but stays unused until D-12 (S1).**

**#5 Medusa scaffold** (narrowed; seeding moves to #275 and #276; absorbs #25)
- Replace the seed criterion with: **the backend starts against an empty DB, runs migrations, and creates the first admin user from `ADMIN_EMAIL`/`ADMIN_PASSWORD` through the Medusa user CLI (A3). If either is missing, it logs a warning and creates no user. #282 gives this user Owner and forces a password change at first login.**
- Add: **`GET /health` returns 200 when Postgres and Redis are up, and 503 (with the failing dependency named) when either is down. Test both.**
- Add: **`MEDUSA_WORKER_MODE=server|worker|shared` each start. A job/event is processed only by the worker process (integration test, or a documented manual check).**
- Keep: admin login works locally at `/app`.
- Move "Integration test asserts region currency BDT and country bd" to #275.
- Add (from #25): **a long import job does not raise store API p95 above 500 ms in a local test, and a failing job is retried, then reported.**

**#6 Storefront scaffold** (proposed: Build Plan S1, with #130; see §8)
- Add dependencies: **#7, #39 (tokens preset). `packages/ui` is imported once #44 exists; until then the import is a stub.**
- Add: **Given the backend is down, when the home page renders, then a styled error state shows (no stack trace), and the HTTP status is 503 for SSR.**
- Add: **Given no products exist, then the placeholder shows an empty state ("No products yet") instead of crashing.**
- Add: **Missing `NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY` or backend URL makes the build fail with a zod error that names the variable.**
- Add: **`next build` passes for both clients, and the rendered `<title>` and `data-theme` differ (tmebd and arvex theme ids).**
- Add: **The page has `lang="en"` and a placeholder slot for the `/bn` routing (#53). No Bangla is needed in S0.**

**#7 client.json**
- Add: **Given `client.json` with a wrong type or an unknown feature flag, when building, then the error shows the file path, the field path and the expected type.**
- Add: **Feature-flag reads are typed. An unknown flag name is a TypeScript error.**
- Add: **TMEBD `installation=true` and Arvex `installation=false` are covered by a unit test. Arvex `dealerMode=false` at launch (HANDOFF §1).**
- Clarify (to match #367): **contact, address, legal and social fields in `client.json` are install-time seed values only. Once #367 ships (S1), the storefront, emails and schema read the Business settings, never `client.json` directly.**
- Clarify: **locations (#276) and role presets (#283) are read from `clients/<id>/`, so the schema includes `locations[]` (name, address, phone, hours, `isPickupPoint`) and an optional `roles.json`.**
- Note: **unconfirmed values (VAT rate, real locations and hours, legal ids) are marked `null` with a `// TODO(#1)` key note, not invented.**

**#8 Logo and web icon packs**
- Fix the label: it covers both clients, so **change `client:tmebd` to no client label (or both).**
- **Split** (see §4): 8a export and commit the assets; 8b manifest and favicons wired in the storefront (after #6).
- Add: **Total size of `clients/<id>/brand/` is ≤ 1.5 MB per client (proposed cap, Q2). SVGs ≤ 30 KB each after SVGO.**
- Add: **Every file name in the list exists for both clients (a script checks this in CI).**
- Add: **Each logo kit's artwork is unchanged from Figma (spot check by the owner). HANDOFF and memory: logos must not be altered.**
- Move "Manifest validates in Lighthouse" to 8b.

**#9 Test harness**
- **Split** (§4): 9a runners plus one sample test each; 9b `seed:test` fixture products (after #275 and #59).
- Add: **`pnpm test:integration` creates and drops its own throwaway DB and never touches the dev DB (asserted by DB name prefix).**
- Add: **The e2e smoke test runs for both clients (Playwright project × `CLIENT_ID`).**
- Add: **Fixtures use no photos from gitignored folders (`data/tmebd/web/`, `images/`); placeholders only.**
- Add: **A failing test exits non-zero, and the Playwright trace is saved as an artifact.**

**#10 GitHub hygiene**
- Replace "All labels and milestones from the brief exist" with: **the label/milestone script runs idempotently against the repo (0 changes on the current repo, which already has them).**
- Change "owner review" in branch protection to match Q4. Proposed: **PR required, required status check from #12, no force-push or deletion on `main`, linear history optional; required approvals only if agents get their own GitHub account.**
- Replace "Secret scanning enabled" with: **gitleaks runs in CI and as a pre-commit hook (shared with #124). GitHub secret scanning is turned on if the plan allows it (Q4).**
- Add: **The PR template checklist contains "built for tmebd and arvex" and "EN/বাংলা checked where in scope" (WORKFLOW §7).**
- Add: **CONTRIBUTING lists "never commit design exports" (WORKFLOW §8), with the agreed exception for runtime brand assets (Q2).**

### A-02 CI/CD

**#11 (epic):** replace `pnpm deploy tmebd --env staging` with the renamed command (finding 4).

**#12 CI checks**
- Add dependencies: **#3, #9a, #42.**
- Add: **G/W/T: Given a PR that changes only `packages/tokens`, when CI runs, then storefront builds run for both clients (affected), and the backend integration tests are skipped (the Turbo summary shows this).**
- Add: **Fails when the "no client name outside clients/" grep fails (from #2/#7).**
- Add: **Fails when the Medusa admin extension build (`medusa build`, which includes `src/admin`) fails (covers #278).**
- Add: **Concurrency: a new push cancels the previous run on the same PR.**
- Make "< 10 min" testable: **median of the last 10 PR runs < 10 min, shown in the job summary.**

**#15 Deploy**
- **Split** (§4): 15a images (no VPS needed); 15b deploy/rollback on staging (needs #19 and #27 for the pre-deploy snapshot).
- Rename the command (finding 4).
- Add: **Deploying `--client arvex` with TMEBD's GitHub environment fails. Environments are per installation (#124, #119).**
- Add: **A migration failure aborts before the switch. The old containers keep serving, and the log names the migration.**
- Add: **Production deploy without owner approval in the GitHub environment is blocked (screenshot or log in the PR).**
- Clarify: **Payload migrations run only once D-12 exists; until then the step is skipped and logs "no payload".**
- Add: **Image tags include client and SHA. `docker history` shows no secrets (shared with #124).**

**#17 Dependency and security scanning**
- Replace "CodeQL on PRs" with: **CodeQL if the plan allows it (Q4); otherwise `pnpm audit --prod --audit-level high` plus Dependabot alerts.**
- Add: **Medusa, Next.js, Payload and React majors are excluded from grouped updates (config test: the ignore list is present).**
- Add: **Base images are pinned by digest, and Dependabot proposes digest bumps.**

### A-06 Tokens (#37 epic)

**#37 (epic):** move **#41 into S0**, or move "contrast passes AA" from the S0 epic criteria to S1. Recommendation: move #41 into S0 (it is small, and the S6 Theme & Layout warning needs it).

**#38 Figma to JSON**
- Change Details: **export via a stored read-only `use_figma` snippet (`tools/export-figma-tokens/read.js`) plus a converter to DTCG. REST is not available (Enterprise-only).**
- Add: **the mode count is 10 and the variable count equals the Figma count per collection; the snippet prints both and the converter asserts them.**
- Add: **The mode-id mapping (`tools/export-figma-tokens/modes.json`) lists all 10 modes. Any mode not yet named (issue #1 confirms only 7 palette names) is flagged "name to confirm" (owner question Q7), not guessed.**
- Add: **Aliases (Theme Colors to `appearance/*` to `_light/*`/`_dark/*`) are kept as DTCG references, not flattened. A test resolves every alias with no cycles or missing targets.**
- Add: **A re-run with no Figma change gives a byte-identical JSON (sorted keys).**

**#39 CSS variables and Tailwind preset**
- Add: **G/W/T: Given `data-theme="mihan"` and `data-appearance="dark"`, when the test page loads, then `bg-brand-primary` computes to the Mihan dark value from the JSON (Playwright computed-style test), for at least mihan and arvex in light and dark.**
- Add: **An unknown theme id falls back to the client default theme, and a console warning appears in dev only.**
- Add: **"Follow the phone": with `data-appearance="system"` and the emulated `prefers-color-scheme: dark`, dark values apply.**
- Add: **Min font size tokens: 12 px desktop, 13 px mobile (design-review G8); a unit test checks the scale.**
- Keep "Only one theme CSS file is requested" for **both clients** (network check per client).

**#40 Fonts** (proposed: S1; the Build Plan storefront catalogue is S2)
- Add: **৳ on English pages renders in Hind Siliguri through a ৳-only subset (`unicode-range: U+09F3`), not the full Bengali subset. This keeps the ≤ 120 KB budget. Test: the English home page requests no full Bengali font file.**
- Add: **Mihan pages use Poppins and Arvex pages use Montserrat for display; Inter for body on both (from client.json). Computed-style test for both clients.**
- Add: **A Bangla sample (with conjuncts such as ক্ষ, ঙ্গ, ্র and digits ০–৯) renders with no tofu or clipped descenders (screenshot check by the localization specialist).**
- Add: **Font files are self-hosted. No request goes to fonts.googleapis.com (network check).**

**#41 Contrast check** (moved to S0)
- Add: **It runs over the JSON from #38 for all 10 modes × light/dark, and the report lists every failing pair with its ratio.**
- Add a missing state: **a failing palette fails CI. Who fixes it (Figma change vs dropping the mode) is owner question Q8.**
- Add: **`checkContrast()` is a pure function with no DOM, so it can run in a Medusa admin extension (S6).**

**#42 Lint rule**
- Add scope: **`apps/backend/src/admin` is linted too (admin extensions: "no copied hex values", WORKFLOW §2).**
- Add: **`text-[13px]`, `bg-[#fff]`, `rgb(…)` and `hsl(…)` in a TSX/CSS test file each fail with a message that suggests the token.**
- Add: **Allow-list: `clients/*/brand/*.svg`, `packages/tokens/dist/**`, and test fixtures for the rule itself.**

### A-07 UI package (#44) (proposed: S1)
- Add dependencies: **#39 (preset), #40 (fonts).**
- **Split:** "Storybook deployed to staging under auth" moves to **a new S1 sub of A-07**, after #19 and #125 (admin URL protection).
- Replace "switches all 10 themes": **the toolbar lists every mode from `modes.json`; modes still marked "name to confirm" show their id.**
- Add: **One sample component (Button) with stories for default, hover, focus-visible, disabled and loading, in EN and with a Bangla label (Hind Siliguri). It is the template for A-07 in S1.**
- Add: **The a11y addon reports 0 violations on the sample stories in mihan and arvex, light and dark.**
- Add: **`packages/ui` builds with tsup, and the storefront tree-shakes it (an unused component is not in the client bundle; bundle analyzer check).**

### C-01 Medusa admin setup

**#274 (epic):** criteria 1 and 3 depend on #19/#20 (the staging VPS) and #278. **The epic can close in S0 only if A-03 #19 and #20 are done.** Otherwise keep the epic open into S1 and close the sub-issues one by one.

**#275 Store, region, tax, channels seed**
- Add (moved from #5): **an integration test asserts region currency `bdt`, country `bd` and the tax region `bd`, with the VAT rate from client.json (0 until #1 VAT is answered).**
- Add: **G/W/T: Given a DB where staff renamed the store in admin, when the seed runs again, then it does not overwrite staff edits (the seed only creates what is missing). The seed's behaviour is stated in its README.** (Spec silent on overwrite vs keep; this is the proposed default for the architect to confirm.)
- Add: **Both clients: seeding an empty DB with `CLIENT_ID=arvex` gives store name "Arvex Technologies" and the same region/currency.**
- Replace "Publishable API key… written to storefront env": **the key is printed once and stored in the installation's secrets store (#124). The seed never writes `.env` files.**
- Clarify Details: **money display is ৳ with 0 decimals (Q5). Prices are stored in Medusa's minor-unit rules for BDT, as Medusa needs.**
- Add a **missing state**: **an invalid or missing client.json stops the seed with no partial writes (transaction or pre-validation).**

**#276 Stock locations**
- Add: **Locations come only from `client.json.locations[]`. If that list is empty, the seed fails ("at least one location").**
- Add: **Both clients: TMEBD gives 1 location (Shop 243–245), and Arvex gives 1 (Shop 202). A warehouse is added only when the client says so (existing #1 item).**
- Add: **The `is_pickup_point`, hours and phone values are stored and returned by the admin API (integration test).**
- Add: **Re-run: a location renamed in admin is not duplicated (match on a stable `handle` key in metadata).**

**#277 Admin domain, branding, invites**
- Dependencies: **#19, #20 (A-03), #125 (Cloudflare Access, D3).** Ship #277 and #125 together: the admin is never public on staging without Access. If hosting is not ready by 22 Dec, both move to early S1.
- Remove "owner account created by seed with one-time password" (finding 3).
- Change the invite criterion: **the Owner invites a staff member, then copies the invite link from Medusa admin (no email provider until D-05), the invitee accepts, sets a password and logs in. Expired or used invite: a clear error.**
- Add: **Password reset: not available without an email provider. The runbook documents the manual reset (CLI) until D-05.**
- Add: **Admin over plain HTTP redirects to HTTPS. `ADMIN_CORS`/`AUTH_CORS` reject a different origin (curl test).**
- Add: **The branding result is recorded: what Medusa v2 (pinned version) allows for name and logo, with a screenshot in the PR.**

**#278 Extension scaffold and admin UI kit**
- Add: **The example route has loading, error, empty and "permission denied" (403 from #284) states, each with a test.**
- Add: **The money helper covers ৳0, ৳999, ৳1,000, ৳1,18,500 and ৳1,00,00,000 (BD lakh/crore grouping), and negative amounts (refunds). Bangla digits are not in scope until #1 "Bangla digits" is answered.**
- Add: **Every label in the example route goes through an i18n helper (EN strings now, so বাংলা can be added). The choice follows #279.**
- Add: **The extension builds the same for both clients (no client-specific code).**
- Order: **#279 research before #278**, so the i18n helper choice is known.

**#279 Bangla admin research (p2)**
- Add a testable output: **a note in `docs/architecture/` (or an ADR) that answers three questions. Does the pinned Medusa version ship a Bengali admin locale (yes/no, with a source)? Can a locale be added without forking? What does it cost (hours)? The note also recommends the extension i18n helper.**
- Add: **The owner decides launch vs P4 (it becomes an #1 item if not answered in the note).**

### C-02 Roles and audit (S0 part)

**#281 Permission keys and matrix**
- **Blocked by Q1** (8 vs 10 roles).
- Change path: **`packages/permissions` (if ADR 0001 is accepted), re-exported by the rbac module.**
- Add: **Every permission key used in the matrix is defined, and every defined key is used by at least one role or marked "reserved". A unit test checks this.**
- Add: **The Bangla descriptions are reviewed by the localization specialist (glossary terms for role names).**
- Add: **Open matrix cells from #1 (Manager refund limit, Accounts cost view, Content publish, Developer export) are config values with a safe default (deny), not hard-coded.**

**#282 rbac module and default roles**
- Add: **G/W/T: Given a user with no role, when they call any `/admin/*` route, then the response is 403 (deny by default), apart from the routes needed to log in and log out.**
- Add: **A default role cannot be deleted. Deleting a custom role that is still assigned is refused, with a list of the users who have it.**
- Add: **The first user is Owner. A second Owner can be added only by an Owner. The last Owner cannot be removed or downgraded.** (Spec silent on "last Owner"; flagged as proposed. Q1b.)
- Add: **Both clients: the seed for tmebd and arvex gives the same default roles.**
- Add: **The Developer / our support role exists but is disabled (a login with it is refused until break-glass, #291 in S4).**

**#283 Per-client role presets**
- Add: **A preset that `extends` an unknown role key fails the seed and names the file and the key.**
- Add: **A preset role is marked custom, so a re-seed of default roles leaves it alone (shared with #282).**
- Clarify: **tmebd and arvex ship no `roles.json` at launch. The example is in `docs/`, not in `clients/`.**

**#284 Enforcement middleware**
- **Split** (§4): 284a framework, custom routes and CI check (S0); 284b mapping of every Medusa core admin route with tests (S1).
- Add: **401 for no session and 403 for no permission, with a JSON body `{code, permission, message}` that the admin UI can show.**
- Add: **The route map is generated as a report (`pnpm rbac:routes`) listing mapped and unmapped routes, and CI fails on any unmapped custom route.**
- Add: **Middleware cost: p95 overhead < 5 ms per request with the permission cache warm (k6 or a benchmark test, performance engineer).** (A proposed budget; the spec is silent.)

**#285 Field-level rules**
- **Split** (§4): 285a serializer and customer-export block (S0); 285b cost/margin in every channel (S1, after #297).
- Add (285a): **The customer list for roles without `customers.export` is capped at a page size of N (proposed 50, owner Q1c). Asking for more returns 403, not a silent cap.**
- Add (285b): **Tests cover the API, CSV export and the admin search index (and PDFs once they exist). Each test has a Sales / Showroom user and asserts that no `cost`/`margin` key appears at any depth.**

**#294 Audit log** (294a proposed for early S1, before staff edit prices)
- **Split** (§4): 294a module, append-only, generic capture of non-GET `/admin/*`, secret masking (S0); 294b domain subscribers, login success/failure/lockout and exports (S4, with #288 and #295).
- Add: **"No API can modify entries", made testable: `PUT/PATCH/DELETE` on audit routes returns 405. The DB role used by the app has no UPDATE/DELETE on `audit_entry` (migration test).**
- Add: **Secret masking: a settings write containing `api_key`, `secret`, `password` or `token` fields stores `***` (unit test with a fixture).**
- Add (architect's recommendation A2, owner approval Q9): **our own modules are fail-closed. The audit write is a step in the same workflow, so if it fails, compensation rolls the change back (test). Medusa core routes are fail-open. The entry goes to a Redis retry queue, and a persistent failure alerts monitoring (test with Redis down, then up).**
- Add (D2): **settings that hold integration keys are logged as "changed" with masked before/after values. Decrypted values never reach the audit table or logs (test).**
- Open question Q10: **retention period** for audit entries (the spec is silent).

### A-15 Access

**#119 (epic):** the criterion "TMEBD credentials cannot read or deploy Arvex" can only be fully tested once Arvex has an installation. Proposal: **in S0, prove it with GitHub environments (the `tmebd-staging` secrets are not available to an `arvex-*` job) and separate SSH deploy keys; the full test is repeated at Arvex rollout (#108).**

**#120 Ownership register template**
- Add: **The template has one row per account type listed in Details, plus columns for legal owner, payer (always the client: D4), admin holder, our role, 2FA (yes/no), recovery contact, and last review date.**
- Add: **`docs/access/README.md` contains no client personal data. Filled registers live outside git (the location is recorded).**
- Remove from Details: "Where the VPS/R2 is paid by us…" (D4). Keep the exit plan as "client revokes our delegated access".
- Keep "Owner approves the rules". It is the only criterion that needs the owner.

**#123 Server access**
- Dependency: **#19.** If #19 is not ready, this moves with it (§2).
- Add: **The deploy user can only run the deploy command. An interactive shell is refused (test).**
- Add: **The Postgres app user cannot `CREATE ROLE` or read another DB. The reporting user cannot write (SQL tests).**
- Add: **Applied by the provisioning script. A second run makes no changes (idempotent).**

**#124 Secrets**
- Rescope (D2): **this issue covers boot secrets only: DB passwords, `JWT_SECRET`, `COOKIE_SECRET`, Meilisearch master key, R2/backup tokens, and a new `SETTINGS_ENCRYPTION_KEY`.** Integration keys (payments, couriers, SMS, email) are removed from Details. They are entered in admin and encrypted in the DB (D-01 #429 owns the encrypted settings store).
- Change the criterion: **the server env file is mode 600, owned by the app user, and not in any image layer (`docker history` check).**
- Add: **a documented rotation for each boot secret. Rotating `SETTINGS_ENCRYPTION_KEY` re-encrypts the stored integration keys with no downtime (a key-version field; test on staging).**
- Still open: where the team's master copy of each installation's boot secrets is kept (the #1 item "secrets store", now narrowed: Q13).
- Add: **gitleaks runs in CI and in pre-commit (it owns the gitleaks setup; #10 and #17 reference it).** It fails on a planted fake key in a test branch.
- Move to D-01 #429 (D2): **"a staging installation refuses live-mode integration keys in admin settings" is proposed there.** It no longer belongs to CI.

### A-09 Catalogue groundwork

**#58 Catalogue ADR**
- Change path: **`docs/architecture/adr/0008-catalogue-data-model.md` (architect, A1).**
- Remove the dependency on #5. A document can start in wave 1.
- Add: **The ADR answers, with a recommendation each:**
  - **where attribute values live (custom module vs product metadata) and how B-04 filters and D-15 rules query them (Meilisearch facets);**
  - **ERP id/MPN/GTIN storage;**
  - **how a category slug and a product slug can't collide (links #1 "product slug policy").**
- Add: **It includes a worked example of 3 real products (camera, NVR, PoE switch) from `catalogue_researched.json` mapped field by field.**
- Keep: owner approval; storefront (B-04) and builder (D-15) owners confirm.

**#59 Brand module and attribute schema** (stays in Sprint 0: the import #64 needs it; takes the model/API part of #299)
- Clarify the store-API criterion: **Medusa's store product list does not filter by custom-module data out of the box, so a custom route `GET /store/products?brand=&attr[resolution_mp][gte]=` (or what the ADR decides) is tested. Filtering by many facets is Meilisearch work in S2.**
- Add: **Brand slug is unique. Deleting a brand that has products is refused.**
- Add: **Attribute labels are EN and বাংলা (the বাংলা may be empty, and then it falls back to EN).**

**#60 ERP extract**
- Add: **The script connects with a read-only MySQL user. If it is given a user with write grants, it refuses to run (it checks `SHOW GRANTS`).** This makes "never writes" testable.
- Add: **Unit tests run against a small SQL fixture in CI (no ERP DB in CI). The real run is only on the developer Mac.**
- Add: **Its output is deterministic (sorted by id) apart from `extractedAt`.**
- Add: **Whether the snapshot is committed is decided by Q3 (prices, stock and sales in git). Until then, `data/tmebd/import/` is gitignored.**
- Add: **Cost price is not extracted** until #1 "Is cost price imported?" is answered.

---

### 3.9 Other Build Plan Sprint 0 items (short notes, revision 2)

These are in the Sprint 0 scope from the Build Plan or the owner decisions. Their full refinement is still to do. Only the changes the decisions force are listed here.

- **#19 Staging VPS:** replace "paid with the owner's international card" with **"account in the client's name, on the client's card; our team has delegated access" (D4)**. Add: **provisioning creates no integration keys; the server env holds only boot secrets (D2).**
- **#96 Hosting decision:** the owner picks the provider. **TMEBD opens the account and adds its own card (D4).** Acceptance: **the account owner is TMEBD and our named users are invited members, recorded in the #121 register.**
- **#20 Cloudflare:** the zone sits in the **client's** Cloudflare account (D4). Settle the Payload admin path (finding 9) before the Access policy (#125) is made.
- **#22 R2:** the buckets live in the client's account (D4). The backups bucket's token is separate from the media token (as written).
- **#125 Admin URL protection** (move S1 → Sprint 0, ship with #277):
  - Replace "Cloudflare Access by default, IP allow-list as an option" with **"Cloudflare Access is required at launch (D3)"**. The IP allow-list stays a per-client option.
  - Add: **an anonymous request to the admin host, the Payload admin path, or `/admin/*` and `/auth/user/*` on the API host gets the Access challenge or 403 (curl tests for each).**
  - Add: **the login method is recorded (Q12).**
  - Add: **a break-glass grant (#291, S4) is an Access policy change plus the in-app grant, and both are logged.**
- **#289 TOTP for staff:** D3 makes Cloudflare Access the launch 2FA. Proposed: **move to post-launch (or close as "not needed")**. The lead decides when re-mapping milestones.
- **#25 Worker split:** fold into #5 (finding 2). Keep its criteria: **a long import does not raise store API p95 above 500 ms, and a failing job is retried, then reported.**
- **#27 Backups:**
  - Add: **the backup of the server env file (which holds `SETTINGS_ENCRYPTION_KEY`) is encrypted with a different key from the DB dumps, or not stored in the same bucket.** Then one leaked backup key never exposes the integration keys (D2, R12).
  - Add: **a restore test on staging proves the integration keys decrypt after restore.**
- **#61–#63 Import scripts:** they move from S1 to Sprint 0 (Build Plan "Sprint 0 Backend: import, researched content"). They are pure scripts with unit tests (data engineer).
  - #61 needs ADR 0008 and the TMEBD data owner (#87) for review.
  - #63's "slug frozen after publish" depends on the #1 item "product slug policy".
- **#64 Import workflow:** moves to Sprint 0.
  - Change the cost-price line to **"follows the #1 answer on cost import; until answered, cost is not imported"**.
  - Add: **the import runs for `CLIENT_ID=tmebd` only. Running it with `arvex` exits with "no import source configured" (Arvex uses the same products later, by its own decision).**
- **#65 Photos to R2:** moves to Sprint 0 and needs #22.
  - Add: **the run reads photos from the developer Mac (the folders are gitignored), and the run log is attached to the PR.**
  - Add: **only images whose licence the owner has approved are used** (the existing #1 item on manufacturer `image_url`).
- **#66 Launch-range gate:** moves to Sprint 0. Its report goes to the owner and the TMEBD data owner (#87).
- **#130 Storefront data layer:** move to S1 with #6 (the Build Plan storefront catalogue is S2). Remove the overlap with #6 (finding 2).
- **#161 Meilisearch indexing:** moves S2 → Sprint 0 (Build Plan: "Meilisearch installed and indexing"). It is on the spill list. Add: **the index is per installation (no shared index between clients), and the storefront uses a search-only key (#123).**
- **#299 Brands admin page:** stays S1 (Build Plan S1 admin products). The model and API move to #59 (finding 2).

---

## 4. Proposed splits

| Issue | Split into | Why |
|---|---|---|
| #8 | **8a** export and commit brand assets for both clients (design-system/owner; Sprint 0 if Q2 allows) · **8b** manifest, favicons and OG wiring in the storefront (S1, after #6) | Different owners. 8b needs the app. 8a may need the owner's ⇧⌘E. |
| #9 | **9a** runners + one sample test each (Sprint 0) · **9b** `seed:test` with 20 fixture products (S1, after #64) | Fixture products need the brand/attribute model and the import. |
| #15 | **15a** Docker images (backend, worker, storefront) built and pushed to GHCR per client and SHA (no VPS needed) · **15b** deploy, migrate, health check, switch and rollback on staging (needs #19, #27) | 15a can start before the client's hosting account exists. |
| #44 | **44** package + Storybook locally and in CI (S1) · **new sub** Storybook on staging behind Cloudflare Access (S1/S2) | The staging and auth pieces depend on #19 and #125. |
| #284 | **284a** middleware, deny-by-default, 401/403 contract, custom-route map and CI check (Sprint 0) · **284b** map every Medusa core admin route (product, price, inventory, order, fulfilment, payment/refund, customer, promotion, user/invite, store) with one allow and one deny test per entry (S1) | The core route surface is large (Medusa v2 has well over 100 admin routes). One PR would be too big to review. |
| #285 | **285a** response-serializer hook + customer export/page-cap block (S1) · **285b** cost/margin stripping in API, CSV, search, PDFs (S1, after #300) | 285b depends on the S1 cost module. Both parts are needed only once staff use the catalogue admin. |
| #294 | **294a** `audit` module, append-only guarantees, generic capture of non-GET `/admin/*`, masking, fail-closed/open behaviour (early S1) · **294b** domain subscribers (price, inventory, refund, promotion, theme, role, invite, export) + login events (S4, with #288 and #295) | Login events need #288. The subscribers need the modules they listen to. |
| #5 / #25 / #275 / #276 · #6 / #130 · #59 / #299 | No split. **Merge or de-duplicate** (finding 2). | The same work is described twice. |

---

## 5. Risks

| # | Risk | Effect | Mitigation |
|---|---|---|---|
| R1 | Hosting waits on TMEBD: the account and card in the client's name (D4, #96) and DNS control (#85) | #19/#20/#22 slip, then #65, #125/#277, #15b, #27 and #123. The catalogue is not on staging for Build Plan S1. | Ask TMEBD this week. 15a and every script run locally meanwhile. If the card is not there by 19 Dec, the photo import (#65) runs against local MinIO and is re-run on R2 later. |
| R2 | The role list conflict (8 vs 10) is unresolved | #281 snapshot and seed are reworked, and the S4 role screens change | Owner answers Q1 by 21 Dec. Until then, #282 loads roles from the matrix as data, so adding roles is a data change. |
| R3 | Sprint 0 grew (import, indexing, hosting, Access); one person reviews and merges about 35 PRs over a holiday fortnight | Merges queue, and later waves stall | Use the spill list (§2). Keep PRs small. The lead batches review requests per wave. |
| R4 | The Figma token export only works through MCP/plugin; the MCP is rate-limited, and the plan level may change after Dec 2026 | Tokens drift from Figma | Export in waves 1–2. Commit the snippet and JSON (Q7). |
| R5 | `pnpm deploy` name clash | The deploy command silently runs pnpm's built-in | Settled (A3). The architect names the command. |
| R6 | Fonts: ৳ needs Hind Siliguri on every page | The English-page font budget (120 KB) is exceeded | Use a ৳-only subset (#40, S1). |
| R7 | Medusa v2 behaviour assumed from docs: no RBAC, admin i18n, invite links, branding limits, no forced password change | Work is planned wrongly | Pin the version in #5. Each PR records "verified on version X". |
| R8 | The ERP snapshot and merged catalogue carry real prices, stock and sales into git | Commercially sensitive data in the repo history | gitignore `data/tmebd/import/` until Q3 is answered. Never extract cost until #1 answers it. |
| R9 | 8 GB VPS memory: Medusa server + worker + admin build, Next + Payload, Postgres, Redis, Meilisearch | OOM during build/deploy | Build images in CI (15a), not on the VPS. The performance engineer measures memory in 15b. |
| R10 | Paid GitHub security features may be unavailable on a private repo | The secret scanning and CodeQL criteria can't pass | Use gitleaks + `pnpm audit` + Dependabot (Q4). |
| R11 | Unanswered #1 items: VAT, real locations, cost import, slug policy, image licence | Seeds and the import hold placeholders or drafts | Use null values with `TODO(#1)`. Products affected by an open answer import as drafts. |
| R12 | **New (D2):** integration keys live encrypted in the DB, so `SETTINGS_ENCRYPTION_KEY` is a single point of failure | Lose the key and every key must be re-entered. Leak it together with a DB backup and every payment/courier key is exposed. | Store the key's master copy off-server (Q13). Back up the env file separately from the DB dumps (#27 note). Version the key for rotation (#124). |
| R13 | **New (D3):** Cloudflare Access must cover the Payload admin path and `/admin/*` on the API host, not just the admin hostname | Admin APIs reachable without the Access gate | The #125 curl tests cover each host/path. The architect fixes the Payload host (finding 9). |

---

## 6. Owner questions

The lead adds these to #1 if the owner agrees. Answered by the owner on 3 Dec (removed from this list): schedule of record, secrets placement (D2), admin 2FA approach (D3), who pays for hosting (D4).

1. **Q1 – Default staff roles.** HANDOFF decision 7 lists 10 roles, including **Order manager**, **Content & SEO** and **Writer**. The C-02 matrix (#280/#281/#282) has 8, with "Content editor" and no Order manager or Writer. Which list is final? If it is 10, what can Order manager and Writer do (one row each in the matrix)? **Needed by 21 Dec.**
   - **Q1b:** Must there always be at least one Owner, so the last Owner can't be removed? (Proposed: yes.)
   - **Q1c:** For roles without customer export, what is the maximum customer-list page size (proposed 50)?
2. **Q2 – Brand files in git.** WORKFLOW §8 says never commit PNG/SVG exports, but the site needs its logos, favicons and OG image (#8, `clients/<id>/brand/`). Allow these small runtime assets in git (proposed cap 1.5 MB per client), or serve them from R2 only?
3. **Q3 – ERP data in git.** The extract (#60) and the merged catalogue (#62) contain sell prices, opening stock and 120-day sales. Commit them to the private repo (reproducible imports), or keep them local and gitignored, backed up outside git?
4. **Q4 – GitHub set-up.** Agents push and open PRs as your GitHub user, so GitHub can't require *your* approval (authors can't approve their own PRs). Options:
   - (a) a separate GitHub account for agents, so your approval can be required;
   - (b) protection without required approvals; you still merge.

   Also: paid GitHub security add-ons (secret scanning, CodeQL on private repos), or the free tools (gitleaks, `pnpm audit`, Dependabot)?
5. **Q5 – Price display.** Prices show as whole taka with no decimals (৳1,18,500)? #5 says yes and #275 says "to confirm".
6. **Q6 – Staging domains and DNS.** May we move the `tmebd.com` zone into TMEBD's Cloudflare account in Sprint 0, to create `staging.` and `admin.` hostnames while the current dummy site stays live? (#85 records who controls the registrar.)
7. **Q7 – Figma.** The Figma Variables API needs an Enterprise plan, so tokens are exported through the plugin/MCP, which is rate-limited on lower plans. Keep the current paid Figma seat through at least S1? Also confirm the names of the 3 theme modes that aren't yet identified (#1 lists 7 of 10).
8. **Q8 – Palette contrast.** If a shipped palette fails WCAG AA in the automated check (#41), is the fix a Figma change by the designer, or is that mode dropped from the curated presets?
9. **Q9 – Approve the audit failure rule (architect's recommendation).**
   - **Our own features:** if the audit entry can't be written, the change is undone.
   - **Medusa's built-in screens:** the change goes through, the audit entry is retried, and a lasting failure alerts us.

   Approve?
10. **Q10 – Audit retention.** How long are audit entries kept (for example 2 years, or forever)?
11. **Q11 – Arvex in Sprint 0.** Confirm that Sprint 0 proves Arvex only through builds and a local seed (no import, no staging server) until the Arvex rollout.
12. **Q12 – Cloudflare Access login method (D3).** Options:
    - an email one-time PIN (simple, works with any staff email);
    - a Google account that has 2-step verification turned on (stronger, but every staff member needs a Google account).

    Which one for TMEBD staff?
13. **Q13 – Master copy of boot secrets (D2).** The server env file holds the boot secrets, including the key that unlocks every payment and courier key. Where is the second copy kept: a password manager vault per client, or an encrypted file held by you off-server? (This narrows the open #1 item "secrets store".)

**Existing #1 items that block Sprint 0 work (please answer first):**
- VAT registration and VAT-inclusive prices (#275);
- real locations and any warehouse (#276);
- cost price import (#64, #300);
- may manufacturer `image_url` photos be used (#65);
- product slug policy (#63);
- Medusa native pages returning 403 for limited roles;
- the matrix defaults (refund limit, Accounts cost view, Content publish, Developer export);
- the full list of 10 Theme Colors modes (#38).

---

## 7. Checks every Sprint 0 PR carries (from WORKFLOW §4.5 and §7)
- [ ] `pnpm turbo run lint typecheck test` green
- [ ] Builds with `CLIENT_ID=tmebd` **and** `CLIENT_ID=arvex`, with no client-specific code (the grep check)
- [ ] No secrets in the diff (gitleaks). `.env.example` updated for new boot variables only. Integration keys never appear in env files (D2).
- [ ] No design exports, apart from the agreed runtime brand assets (Q2). No ERP data unless Q3 allows it.
- [ ] Tokens/UI PRs: keyboard and contrast checked. EN and বাংলা sample text fits where in scope
- [ ] Error, empty and permission-denied states covered where the issue has a runtime surface
- [ ] `Closes #n`, plus `docs/HANDOFF.md` updated if a decision or gotcha changed

---

## 8. Milestone re-map input (for the lead)

Confidence:
- **High:** the drafts quote the Build Plan directly.
- **Medium:** inferred from the Build Plan's sprint themes.
- **Check:** not stated in the fragments I could read; confirm against the doc.

### 8.1 In the S0 milestone today, but proposed for another Build Plan sprint

| Issue | Title (short) | Proposed sprint | Confidence | Reason |
|---|---|---|---|---|
| #6 | Storefront scaffold | S1 | Medium | Build Plan storefront catalogue is S2. Backend one sprint ahead, so the storefront shell lands in S1. |
| #130 | Storefront data layer | S1 | Medium | Same as #6 (overlap, finding 2) |
| #44 | UI package + Storybook | S1 | Medium | Components are first needed by the S2 storefront |
| #40 | Fonts | S1 | Check | "Tokens in Sprint 0" may include fonts. Only pages need them. |
| #8 (8b) | Manifest/favicons wiring | S1 | Medium | Needs #6 |
| #9 (9b) | Fixture products | S1 | Medium | Needs #64 |
| #283 | Per-client role presets | S1 or Arvex rollout | Check | No Sprint 0 client needs a preset |
| #285 | Field-level cost/export rules | S1 | High | Build Plan S1 = admin products/stock; it needs #300 (S1) |
| #294 | Audit log (294a) | Early S1 (294b with S4 items) | Check | Needed when staff start editing prices (Build Plan S1) |
| #279 | Bangla admin research (p2) | any | Check | Research only. Can stay. |
| #17 | Dependency scanning (p1) | Sprint 0 or S1 | Check | Part of CI/CD. Spill candidate. |
| #29 | Uptime checks | Sprint 0 or S1 | Check | Needs staging. Spill candidate. |
| #289 | Staff TOTP (S4 today) | Post-launch / optional | High | D3: Cloudflare Access at launch |

### 8.2 Build Plan Sprint 0 items now in another milestone

| Issue | Title (short) | Milestone today | Confidence | Evidence |
|---|---|---|---|---|
| #57 epic, #61, #62, #63, #64, #65, #66 | One-time ERP import | S1 | High | "Sprint 0 Backend (data model, import, researched content)" |
| #161 | Meilisearch indexing | S2 | High | "Meilisearch installed and indexing" in Sprint 0 |
| #125 | Admin URL protection (Cloudflare Access) | S1 | High | D3, plus admin "login" in Build Plan Sprint 0, plus #277 in Sprint 0 |
| #25 | Medusa worker split | S1 | Medium | Part of the Sprint 0 backend scaffold; merge into #5 |
| #299 | Brand module (model/API part) | S1 | Medium | Needed by the Sprint 0 import; merge that part into #59 |
| #288 | Staff login security (lockout, timeout) | S4 | Check | Build Plan Sprint 0 says "login and roles". D3 covers the gate; lockout may still be wanted early. |
| #300 | Cost price module | S1 | Check | Only if cost is imported in Sprint 0 (#1) |
| #88 | Attribute sheet check (client input) | S2 | Check | #62 uses `builder_attributes.csv` (204 rows to check) |

Already in S0 and consistent with the Build Plan's Sprint 0: A-01, A-02 (#12, #15), A-03 (#19–#22), A-04 (#27), A-06, C-01, C-02 (#281, #282, #284a), A-12 client inputs, A-15, #58–#60.

Fixed dates: the Build Plan's other sprint dates are not in the fragments I could read, so I have not inferred any.
