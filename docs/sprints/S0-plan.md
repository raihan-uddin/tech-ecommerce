# S0 · Foundation: refined build plan

**Prepared:** 3 Dec 2026, by the product analyst, for the lead. **Status:** proposal. No GitHub issue was edited. The owner approves changes to issue text.
**Sprint:** 14 Dec to 27 Dec 2026 (milestone due date). Victory Day (16 Dec) is a public holiday in Bangladesh.
**Sources checked:** `docs/HANDOFF.md` (decisions 1–10 and the 3 Dec session record), `docs/WORKFLOW.md` (§2 layout, §3 roles, §4 slice loop, §7 definition of done, §8 design exports), `docs/TECH-STACK.md`, `docs/BACKLOG.md`, `docs/admin-panel-spec.md` §5.2 and §5.9, the issue bodies as they stood on 3 Dec 2026, issue #1, issue #367, and the architect's draft ADR 0001 (branch `docs/system-design`).

Scope: A-01 #2–#10 · A-02 #12, #15, #17 · A-06 #38–#42 · A-07 #44 · C-01 #275–#279 · C-02 #281–#285, #294 · A-15 #120, #123, #124 · A-09 #58–#60.

---

## 1. Findings that change the plan

1. **The role list conflicts with an owner-approved decision.** HANDOFF decision 7 lists **10** default roles: Owner, Manager, **Order manager**, Sales/Showroom, Warehouse/Stock, Accounts, **Content & SEO**, **Writer**, Support read-only, Developer/our support. The C-02 epic (#280), #281 and #282 list **8**: there is no Order manager or Writer, and "Content editor" replaces Content & SEO. Other backlog issues already refer to "Order manager". #281 adds a snapshot test of the matrix, so the role list must be settled **before #281 starts** (owner question Q1).
2. **Seeding is described in three places.** #5 seeds the region, tax, channel and location. #275 seeds the store, region, tax, channels and API key. #276 seeds the locations. Proposal: #5 is the scaffold only, #275 owns the store/region/tax/channel/key seed, and #276 owns the locations.
3. **The first admin account is described three ways.** In #5 it comes from env `ADMIN_EMAIL`/`ADMIN_PASSWORD`. In #277 the seed creates it with a one-time password. In #282 the first account becomes Owner. Proposal: one bootstrap path. #5 creates the user from env, #282 gives that user the Owner role, and #277 removes "one-time password".
4. **`pnpm deploy` is a built-in pnpm command**, so a root script with that name will not run. #11 and #15 use `pnpm deploy tmebd --env staging`. Rename it to `pnpm release:deploy tmebd --env staging` or `pnpm run deploy …` (the architect decides the name).
5. **Figma's Variables REST API is only available on Enterprise plans.** #38 proposes the REST endpoint "or a read-only plugin export". Only the plugin/MCP path (`use_figma`, read-only) is available to us. The "repeatable script" is then a stored read-only `use_figma` snippet plus a converter. It cannot be a CI job.
6. **Many S0 issues depend on the staging VPS (#19, A-03), which is not in this scope:** #15, #123, #277, and acceptance criteria of #274, #44 and #119. Until #19 and #20 (Cloudflare) are done, these issues can only be built and tested locally (risk R1).
7. **Committing logo files conflicts with WORKFLOW §8.** #8 commits PNG/SVG exports to `clients/<id>/brand/`, and WORKFLOW §2 says `clients/<id>/` holds logos, but §8 says "never commit design exports to git (PNG/JPG/SVG exports)". The runtime assets must ship with the app (owner question Q2).
8. **Some dependencies point to later sprints or are missing:**
   - #285 depends on #297, the cost module, in S1.
   - #44 depends on #39, but its Dependencies field says "none".
   - #6 imports the tokens preset and `packages/ui`, but its Dependencies list only #5.
   - #12 needs #3, #9 and #42, but its Dependencies field says "none".
   - #41 (contrast check) is in milestone S1, but its parent epic #37 is in S0 and has "Contrast check passes AA" in its acceptance criteria.
9. **The ADR path conflicts with the architect's layout.** #58 asks for `docs/adr/0001-catalogue-model.md`, but the architect's ADR 0001 is `docs/architecture/adr/0001-monorepo.md`. Proposal: `docs/architecture/adr/<next>-catalogue-model.md`. I have told the architect.
10. **The architect's ADR 0001 adds `packages/permissions` and `infra/`**, which are not in WORKFLOW §2. If that ADR is accepted, #3's acceptance criterion "matches WORKFLOW §2" and #281's file path (`apps/backend/src/modules/rbac/matrix.ts`) must follow it. The matrix moves to `packages/permissions`, and the rbac module re-exports it.
11. **Some #10 criteria are already met:** 32 labels and all milestones were created with the backlog, so #10 only needs to check them. `main` has no branch protection today. Branch protection is available on this repo's plan (the API returns "not protected", not "upgrade"). Secret scanning and CodeQL on private repos need paid GitHub security add-ons, and `security_and_analysis` is empty on this repo (owner question Q4).
12. **Some photos are not in git:** `data/tmebd/web/` and `data/tmebd/images/` are gitignored. The #9 fixture products and any CI test must not depend on those photos.

---

## 2. Build order (waves)

Rules: at most **3 code-writing agents at once** (WORKFLOW §3). The architect, the analyst and the security engineer write documents and reviews only, so they do not count toward this limit. The backend is the critical path. Every wave ends with review and the owner merging.

| Wave | When (target) | Slot 1 | Slot 2 | Slot 3 | Not code (in parallel) |
|---|---|---|---|---|---|
| **0** | before 14 Dec | none | none | none | Owner answers Q1–Q6. Architect finishes the S0 ADRs (monorepo, runtime/deploy, permissions). Hosting (#19, #20) is started by devops/owner outside this scope. |
| **1** | 14–16 Dec | devops: **#3** monorepo, then **#4** docker compose | design-system: **#38** Figma tokens to JSON (into `tools/` until #3 lands) | data: **#60** ERP extract (standalone script) | Architect: **#58** catalogue ADR. Devops/security: **#120** register template (document). Admin engineer: **#279** i18n research (notes only). |
| **2** | 16–19 Dec | devops: **#7** client.json, then **#10** GitHub hygiene | design-system: **#39** CSS vars and Tailwind preset, then **#42** lint rule | backend: **#5** Medusa scaffold (needs #3, #4) | Owner approves the #58 ADR. Security: threat-model notes for C-02. |
| **3** | 19–22 Dec | backend: **#275** then **#276** seeds (need #5, #7) | storefront: **#6** Next.js scaffold (needs #5, #7, #39) | design-system: **#40** fonts, then **#44** UI package, then **#41** contrast | |
| **4** | 22–24 Dec | backend: **#281** then **#282** then **#283** (rbac lane) | devops/QA: **#9** test harness, then **#12** CI, then **#17** | admin: **#278** extension scaffold (needs #5, #12 for its CI criterion, #39) | Localization: Bangla text for role descriptions (#281). |
| **5** | 24–27 Dec | backend: **#284a**, then **#294a** | backend (2nd worktree): **#59** brand and attributes (needs the approved ADR), then **#285a** | devops: **#124** secrets, then **#15a** images; **#123/#15b/#277** only once #19 exists | Design-system or owner: **#8** logo export (owner may need ⇧⌘E). |

**Critical path:** #3 → #4 → #5 → #275 → #281 → #282 → #284a → #294a. If the owner does not settle Q1 (roles) by 21 Dec, the rbac lane slips and **#284a/#294a move to S1**. This is the recommended fallback.

**Can run fully in parallel from day 1:** #38, #60, #58 (ADR), #120, #279. Of these, only #38 and #60 are code.

**Recommended moves out of S0** (more than 30 issues in 2 weeks is too much for one person to review and merge):
- **#59 to S1.** Its epic A-09 is S1, and the import (#61–#63) that uses it is S1.
- **#285b, #294b and #15b to S1/S4**, as split in §4.
- **#17 is p1.** Do it in S0 only if slot 3 has time.
- **#277 and #123 move with #19.** If the VPS is not ready by 22 Dec, they go to S1.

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

**#5 Medusa scaffold** (narrowed; seeding moves to #275 and #276)
- Replace the seed criterion with: **the backend starts against an empty DB, runs migrations, and creates the first admin user from `ADMIN_EMAIL`/`ADMIN_PASSWORD`. If either is missing, start-up logs a warning and creates no user.**
- Add: **`GET /health` returns 200 when Postgres and Redis are up, and 503 (with the failing dependency named) when either is down. Test both.**
- Add: **`MEDUSA_WORKER_MODE=server|worker|shared` each start. A job/event is processed only by the worker process (integration test, or a documented manual check).**
- Keep: admin login works locally at `/app`.
- Move "Integration test asserts region currency BDT and country bd" to #275.

**#6 Storefront scaffold**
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

**#40 Fonts**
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

### A-07 UI package (#44)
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
- Dependencies: **#19, #20 (A-03).** If they are not ready by 22 Dec, move this to S1 (see §2).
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

**#294 Audit log**
- **Split** (§4): 294a module, append-only, generic capture of non-GET `/admin/*`, secret masking (S0); 294b domain subscribers, login success/failure/lockout and exports (S4, with #288 and #295).
- Add: **"No API can modify entries", made testable: `PUT/PATCH/DELETE` on audit routes returns 405. The DB role used by the app has no UPDATE/DELETE on `audit_entry` (migration test).**
- Add: **Secret masking: a settings write containing `api_key`, `secret`, `password` or `token` fields stores `***` (unit test with a fixture).**
- Open question (for the architect to recommend and the owner to approve, Q9): **if writing the audit entry fails, should the business write fail (fail-closed) or succeed with an alert (fail-open)?**
- Open question Q10: **retention period** for audit entries (the spec is silent).

### A-15 Access

**#119 (epic):** the criterion "TMEBD credentials cannot read or deploy Arvex" can only be fully tested once Arvex has an installation. Proposal: **in S0, prove it with GitHub environments (the `tmebd-staging` secrets are not available to an `arvex-*` job) and separate SSH deploy keys; the full test is repeated at Arvex rollout (#108).**

**#120 Ownership register template**
- Add: **The template has one row per account type listed in Details, plus columns for legal owner, payer (client or us, from #1), admin holder, our role, 2FA (yes/no), recovery contact, and last review date.**
- Add: **`docs/access/README.md` contains no client personal data. Filled registers live outside git (the location is recorded).**
- Keep "Owner approves the rules". It is the only criterion that needs the owner.

**#123 Server access**
- Dependency: **#19.** If #19 is not ready, this moves with it (§2).
- Add: **The deploy user can only run the deploy command. An interactive shell is refused (test).**
- Add: **The Postgres app user cannot `CREATE ROLE` or read another DB. The reporting user cannot write (SQL tests).**
- Add: **Applied by the provisioning script. A second run makes no changes (idempotent).**

**#124 Secrets**
- Blocked by the #1 item "secrets store choice" (SOPS + age vs a password manager). Default if it is not answered by 18 Dec: **SOPS + age in a private repo** (works offline, diffable, per-client keys). The owner can override this.
- Add: **gitleaks runs in CI and in pre-commit (it owns the gitleaks setup; #10 and #17 reference it).** It fails on a planted fake key in a test branch.
- Add: **The staging environment has no live payment key: a CI check rejects `live`-prefixed keys in `*-staging` environments where the provider's key format allows it.**

### A-09 Catalogue groundwork

**#58 Catalogue ADR**
- Change path: **`docs/architecture/adr/<next>-catalogue-model.md`.**
- Remove the dependency on #5. A document can start in wave 1.
- Add: **The ADR answers, with a recommendation each:**
  - **where attribute values live (custom module vs product metadata) and how B-04 filters and D-15 rules query them (Meilisearch facets);**
  - **ERP id/MPN/GTIN storage;**
  - **how a category slug and a product slug can't collide (links #1 "product slug policy").**
- Add: **It includes a worked example of 3 real products (camera, NVR, PoE switch) from `catalogue_researched.json` mapped field by field.**
- Keep: owner approval; storefront (B-04) and builder (D-15) owners confirm.

**#59 Brand module and attribute schema** (proposed to move to S1)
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

## 4. Proposed splits

| Issue | Split into | Why |
|---|---|---|
| #8 | **8a** export and commit brand assets for both clients (design-system/owner) · **8b** manifest, favicons and OG wiring in the storefront (storefront, after #6) | Different owners. 8b needs the app. 8a may need the owner's ⇧⌘E. |
| #9 | **9a** runners + one sample test each (S0) · **9b** `seed:test` with 20 fixture products (after #275 and #59; S1) | Fixture products need the brand/attribute model. |
| #15 | **15a** Docker images (backend, worker, storefront) built and pushed to GHCR per client and SHA (S0, no VPS) · **15b** deploy, migrate, health check, switch and rollback on staging (needs #19, #27) | 15a can be done now; 15b is blocked by hosting. |
| #44 | **44** package + Storybook locally and in CI (S0) · **new S1 sub** Storybook on staging behind auth | The staging and auth pieces are not in S0. |
| #284 | **284a** middleware, deny-by-default, 401/403 contract, custom-route map and CI check (S0) · **284b** map every Medusa core admin route (product, price, inventory, order, fulfilment, payment/refund, customer, promotion, user/invite, store) with one allow and one deny test per entry (S1) | The core route surface is large (Medusa v2 has well over 100 admin routes). One PR would be too big to review. |
| #285 | **285a** response-serializer hook + customer export/page-cap block (S0) · **285b** cost/margin stripping in API, CSV, search, PDFs (S1, after #297) | 285b depends on the S1 cost module. |
| #294 | **294a** `audit` module, append-only guarantees, generic capture of non-GET `/admin/*`, masking (S0) · **294b** domain subscribers (price, inventory, refund, promotion, theme, role, invite, export) + login events (S4 with #288, #295) | The login/lockout events need #288 (S4). The subscribers need the modules they listen to. |
| #5 / #275 / #276 | No split. **De-duplicate** (finding 2). | Three issues describe the same seed. |

---

## 5. Risks

| # | Risk | Effect | Mitigation |
|---|---|---|---|
| R1 | Staging VPS (#19) and Cloudflare (#20) are outside this scope and wait on the owner (who pays, card, DNS) | #15b, #123 and #277 slip, and the #274 epic can't close | Start #19 in wave 0. Use the fallback moves in §2. Test locally with compose until then. |
| R2 | The role list conflict (8 vs 10) is unresolved | #281 snapshot and seed are reworked, and S4 role screens change | Owner answers Q1 before wave 4. Until then, build #282 with role data loaded from the matrix, so adding roles is a data change. |
| R3 | The owner is the only reviewer and merger: about 30 PRs in 2 weeks | Merges queue, and later waves stall on unmerged bases | Move issues out as in §2. Stack small PRs. The lead batches review requests per wave. |
| R4 | Figma token export only works through MCP/plugin (no REST on our plan). The MCP is rate-limited, and the Figma plan level may change after Dec 2026 | #38 can't be re-run easily, and tokens drift from Figma | Export in wave 1. Commit the stored snippet and JSON. Owner Q7 on the plan. |
| R5 | `pnpm deploy` name clash | The deploy command silently runs pnpm's built-in | Rename it (finding 4). |
| R6 | Fonts: ৳ needs Hind Siliguri on every page | The English-page font budget (120 KB) is exceeded | Use a ৳-only subset (#40). |
| R7 | Medusa v2 behaviour assumed from docs: no RBAC, admin i18n, invite links, branding limits | Work is planned wrongly | Pin the version in #5. Each issue's PR records "verified on version X". The architect checks current docs. |
| R8 | ERP snapshot and fixtures carry real prices, stock and sales into git | Commercially sensitive data in the repo history | gitignore it until Q3 is answered. Never extract cost. |
| R9 | 8 GB VPS memory: Medusa server + worker + admin build, Next + Payload, Postgres, Redis, Meilisearch | OOM during build/deploy | 15a builds images in CI, not on the VPS. The performance engineer measures memory in 15b. |
| R10 | Paid GitHub security features may be unavailable on a private repo | Secret scanning and CodeQL criteria can't pass | Use gitleaks + `pnpm audit` + Dependabot (Q4). |
| R11 | Unanswered #1 items that block S0 work: VAT, real locations, secrets store, cost import, 2FA approach | Seeds hold placeholders | Use null/placeholder values with `TODO(#1)`, plus the defaults stated in §3. |

---

## 6. Owner questions (new; not already in issue #1)

The lead adds these to #1 if the owner agrees. The existing #1 items that block S0 are listed after them.

1. **Q1 – Default staff roles.** HANDOFF decision 7 lists 10 roles, including **Order manager**, **Content & SEO** and **Writer**. The C-02 matrix (#280/#281/#282) has 8, with "Content editor" and no Order manager or Writer. Which list is final? If it is 10, what can Order manager and Writer do (one row each in the matrix)?
   - **Q1b:** Must there always be at least one Owner, so the last Owner can't be removed? (Proposed: yes.)
   - **Q1c:** For roles without customer export, what is the maximum customer-list page size (proposed 50)?
2. **Q2 – Brand files in git.** WORKFLOW §8 says never commit PNG/SVG exports, but the site needs its logos, favicons and OG image (#8, `clients/<id>/brand/`). Allow these small runtime assets in git (proposed cap 1.5 MB per client), or serve them from R2 only?
3. **Q3 – ERP snapshot in git.** The extract (#60) contains sell prices, opening stock and 120-day sales. Commit it to the private repo (reproducible imports), or keep it local and gitignored, backed up outside git?
4. **Q4 – GitHub set-up.** Agents push and open PRs as your GitHub user, so GitHub can't require *your* approval (authors can't approve their own PRs). Options:
   - (a) a separate GitHub account for agents, so your approval can be required;
   - (b) protection without required approvals; you still merge.

   Also: paid GitHub security add-ons (secret scanning, CodeQL on private repos), or the free tools (gitleaks, `pnpm audit`, Dependabot)?
5. **Q5 – Price display.** Prices show as whole taka with no decimals (৳1,18,500)? #5 says yes and #275 says "to confirm".
6. **Q6 – Staging domains and DNS.** Who controls the `tmebd.com` registrar/DNS today? May we move the zone to Cloudflare in S0 to create `staging.` and `admin.` hostnames while the current dummy site stays live?
7. **Q7 – Figma.** The Figma Variables API needs an Enterprise plan, so tokens are exported through the plugin/MCP, which is rate-limited on lower plans. Keep the current paid Figma seat through at least S1? Also confirm the names of the 3 theme modes that aren't yet identified (#1 lists 7 of 10).
8. **Q8 – Palette contrast.** If a shipped palette fails WCAG AA in the automated check (#41), is the fix a Figma change by the designer, or is that mode dropped from the curated presets?
9. **Q9 – Audit failure behaviour.** If the audit entry can't be written, should the change be blocked (safer, can stop work) or allowed with an alert? The architect will recommend; you decide.
10. **Q10 – Audit retention.** How long are audit entries kept (for example 2 years, or forever)?
11. **Q11 – Arvex in S0.** Confirm that S0 proves Arvex only through builds and a local seed, with no Arvex staging server until the Arvex rollout.

**Existing #1 items that block S0 work (please answer first):**
- schedule of record (S0–S8 vs Build Plan);
- secrets store (SOPS vs password manager);
- who pays and owns the VPS/R2;
- VAT registration and VAT-inclusive prices;
- real locations and warehouse;
- cost price import;
- Medusa native pages that return 403 for limited roles;
- the matrix defaults (refund limit, Accounts cost view, Content publish, Developer export);
- Bangla admin UI;
- the full list of 10 Theme Colors modes.

---

## 7. Checks every S0 PR carries (from WORKFLOW §4.5 and §7)
- [ ] `pnpm turbo run lint typecheck test` green
- [ ] Builds with `CLIENT_ID=tmebd` **and** `CLIENT_ID=arvex`, with no client-specific code (the grep check)
- [ ] No secrets in the diff (gitleaks). `.env.example` updated for new variables
- [ ] No design exports, apart from the agreed runtime brand assets (Q2)
- [ ] Tokens/UI PRs: keyboard and contrast checked. EN and বাংলা sample text fits where in scope
- [ ] Error, empty and permission-denied states covered where the issue has a runtime surface
- [ ] `Closes #n`, plus `docs/HANDOFF.md` updated if a decision or gotcha changed
