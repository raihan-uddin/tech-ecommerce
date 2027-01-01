# Workflow: how we build

**Agreed:** 3 Dec 2026. This applies to every session and agent. Decisions come from `HANDOFF.md`; this file covers *how* we work.

## 1. Sources of truth
| Question | Source |
|---|---|
| What it looks like | Figma `XlHxTqtXj2tf95Hhx6WPWV`: **283:1159** (desktop master), 283:1160 (mobile/tablet), 142:2 (admin, **B · Modern**), 283:1161 (package builder), 47:19608 (design system) |
| How it behaves | `docs/*.md` specs |
| What we build with | `docs/TECH-STACK.md` |
| What to do next | GitHub issues (epics → sub-issues), milestones = slices |
| Where we are | `docs/HANDOFF.md` |

## 2. Architecture decisions (3 Dec 2026)
- **Master design:** 283:1159 for every client. Clients differ only in theme, presets and feature flags (`clients/<id>/`).
- **One installation per client.** No multi-store switcher. The admin "switcher" (if any) is for showrooms/locations inside one client. "Update all clients" is a release/deploy process, not an admin feature.
- **Admin at launch: Medusa's ready-made admin** (owner OK'd, 3 Dec 2026). Anything it lacks is added as **Medusa admin extensions** (UI routes and widgets in `apps/backend/src/admin`), styled close to our tokens: installation bands, Theme & Layout, Demand (notify/request), home hero, payment and courier settings, audit log. Content is edited in Payload's admin.
- **After launch:** our own Next.js admin (`apps/admin`) from Figma 142:2 **B · Modern** replaces it screen by screen (milestone P4). Build launch features API-first so the B screens can reuse them.
- **CMS:** Payload runs **inside** the storefront Next.js app; its admin is themed and linked from the B icon rail.
- **Repo layout:**
  ```
  apps/storefront      Next.js + Tailwind + Payload
  apps/admin           Next.js, B · Modern (after launch)
  apps/backend         Medusa v2 (+ custom modules, admin extensions)
  packages/ui          shared components
  packages/tokens      tokens built from Figma variables (+ fonts)
  packages/clients     client.json schema + loader
  packages/permissions default role matrix
  packages/config      shared tsconfig / ESLint / Prettier
  clients/<id>/        client.json, theme.json, logos, presets
  data/ docs/ tools/
  ```

## 3. Roles: the team
Agent definitions live in `.claude/agents/`. Each one reads HANDOFF and this file first, works only on the issues it is given, uses its own branch (and worktree when several run at once), and never merges to `main`.

| Member | Agent | Owns | Issue labels |
|---|---|---|---|
| **Owner** | Raihan | Final say on business questions; delegated day-to-day product decisions and merging to the lead (3 Dec 2026) | all |
| **Lead / product owner** | main Claude session | Decides scope and priorities, briefs agents, reviews, **merges PRs** after guardrails + CI + review pass, keeps HANDOFF current | all |
| Solution architect | `solution-architect` | System design: architecture, ADRs, data model, API map, tech checks against current docs | `type:research`, design reviews |
| Product analyst | `product-analyst` | Refines epics before work: testable criteria, splits, open questions into #1 | before each epic |
| Design-system engineer | `design-system-engineer` | Figma variables → tokens, client themes, fonts, `packages/ui` + Storybook | `area:design` |
| Backend engineer | `backend-engineer` | Medusa modules, workflows, APIs, RBAC, audit log, settings | `area:backend` |
| Storefront engineer | `storefront-engineer` | Customer pages from Figma 283:1159/283:1160, `/bn`, page SEO, performance | `area:storefront` |
| Admin engineer | `admin-engineer` | Medusa admin extensions + Payload admin (launch); B · Modern admin (P4) | `area:admin` |
| Integrations engineer | `integrations-engineer` | Payments, couriers, SMS/email, analytics, Package Builder engine | `area:integration`, `area:builder` |
| Data engineer | `data-engineer` | ERP import, catalogue cleanup and research, photos, stock count | `area:data` |
| DevOps engineer | `devops-engineer` | Monorepo, Docker, CI/CD, VPS, Cloudflare, R2, backups, secrets, access | `area:infra` |
| Security engineer | `security-engineer` (read-only) | Threat models; reviews of auth, roles, checkout, webhooks, isolation, privacy | auth/payment/access work |
| Performance engineer | `performance-engineer` | Budgets, k6 load tests, Lighthouse, caching, memory per service | every milestone |
| Localization specialist | `localization-specialist` | বাংলা strings and glossary, ৳/numerals, `/bn` SEO, Bangla review | any Bangla text |
| QA engineer | `qa-engineer` | Playwright end-to-end, Figma visual check, accessibility, performance (tests only) | before review |
| Reviewer | `project-reviewer` (read-only), plus a security review for auth, roles, checkout, payments, couriers and personal data, a database design review for every migration or model, and a Bangla review for every Bangla text | PR review against issue and project rules | every PR |
| SEO | `claude-seo:*` agents | Audits per public page type once pages exist | `area:seo` |

**How a slice runs:** Lead picks the milestone's epic → product-analyst refines it → (solution-architect for design questions) → backend-engineer (API first) → storefront-engineer and/or admin-engineer in parallel worktrees → qa-engineer (+ performance/security/localization checks when relevant) → project-reviewer → fixes → PR → **the lead merges** (delegated by the owner on 3 Dec 2026, once guardrails and CI are green and a reviewer passed it). The lead decides how many agents run at once.

Tech stack: `docs/TECH-STACK.md`.

## 4. The slice loop
1. **Scope:** pick the epic for the current milestone. Confirm the Figma frames and the acceptance criteria in the issue. Owner approves if scope changed.
2. **Branch:** `feat/<issue#>-<slug>` (or `fix/`, `chore/`). Never commit to `main`.
3. **Backend first:** model, API and tests.
4. **Frontend:** `get_design_context` on the frames, then build with `packages/ui` and tokens. **No copied hex or px values.** Every frame on desktop and mobile.
5. **Check:** typecheck, lint, unit and end-to-end tests, a screenshot compared with Figma, builds for **tmebd and arvex**, Lighthouse for public pages.
6. **Review:** a reviewer agent, never the author. Fix all findings in **one** push; the reviewer then checks only the difference. A pass holds for the commit it names: a later push needs a look at what changed.
7. **PR:** template filled, `Closes #n`, CI green. **Lead merges** after a reviewer pass (merge commits, so stacked branches stay valid).
8. **Close the loop:** tick the sub-issues and update `HANDOFF.md`.

## 5. Git rules
- Agents may commit and open PRs on feature branches. Only the lead merges to `main` (owner's delegation, 3 Dec 2026), never by pushing directly.
- **The repo is public.** A security finding goes to the lead directly, never into an issue, PR, commit or doc before the fix is live. No customer or staff data, prices, suppliers or email addresses.
- Never rebase or force-push a branch with an open PR; merge `main` into it.
- Only one open PR at a time changes `docs/HANDOFF.md`. Other PRs give the lead their line for it.
- Commits are small, with Conventional Commit messages that reference the issue (`feat(store): category filters (#42)`).
- No secrets in git: use `.env.example` only.

## 6. Issues
- **Epic** = one vertical feature (label `type:epic`). **Sub-issues** = tasks a single PR can close.
- Body sections: Summary · Figma · Spec · Details · Acceptance criteria (checkboxes) · Dependencies · Out of scope.
- Labels: `area:*` (storefront, admin, backend, cms, infra, data, seo, integration, design, builder), `type:*` (epic, feature, chore, client-input, research), `priority:p0|p1|p2`, `platform:mobile`, `client:tmebd|arvex`, `phase:post-launch`.
- Milestones = slices (S0–S8, then post-launch phases). **Every issue gets one when it is opened** (owner decision 25 Dec 2026). Choose by the labels, first match wins:
  1. `area:builder` → **P2 · CCTV Package Builder** (or P3 for the security, network and PC builders, set by hand)
  2. `client:arvex` → **Arvex rollout**
  3. `phase:post-launch` with `area:admin` → **P4 · Admin growth**
  4. `priority:p0` or `p1`, not post-launch → **TMEBD launch**
  5. `area:cms` → **S7 · CMS, content & Bangla**
  6. any other `area:*` → **S8 · Hardening & launch**
  A better-fitting milestone may be set by hand instead. The **Issue milestone** Action (`.github/workflows/issue-milestone.yml`, rules in `tools/issues/milestone.py`) applies these rules to a new issue that has none, and comments once on an issue without an `area:*` label.

## 7. Definition of done
- Acceptance criteria met on desktop + mobile, EN and বাংলা where in scope
- Builds and works for both clients with no client-specific code
- Tests cover the behaviour, CI green, reviewer findings fixed
- Accessibility: keyboard and contrast checked for new components
- HANDOFF updated if anything changed that the next session needs

## 8. Design backup
Figma is the master design, so it must never be the only copy.
- **Monthly, and after big design changes:** the owner saves a local copy in Figma (*File → Save local copy…*, a `.fig` file). It is attached to a GitHub Release named `design-backup-YYYY-MM`. It is the only editable backup.
- **Readable copies:** one high-quality PDF per Figma page, and a JPG of every frame with an `INDEX.md`. The PDFs go on the same GitHub Release; the JPGs stay in the owner's local backup folder.
- **Never commit design exports to git** (`.fig`, PDFs, PNG/JPG/SVG exports, zips). They make every clone huge. Large files go on **GitHub Releases** (not part of git history) or the local backup folder. GitHub issues link to Figma frames instead of embedding images.
- **Assets:** components with export settings (logos, icons, visiting cards) are exported with ⇧⌘E and sorted by `tools/figma_export_to_ai.py`.
- **Tokens:** Figma variables live in code in `packages/tokens` (issue A-06).

## 9. How we write code: Karpathy guidelines (mandatory)
Every code-writing or reviewing agent loads the skill `andrej-karpathy-skills:karpathy-guidelines` first and follows it:
1. **Think before coding.** State assumptions; if the issue allows two readings, say so in the PR (or ask the lead) instead of picking silently.
2. **Simplicity first.** Minimum code for the issue: no speculative features, abstractions or config nobody asked for. If 200 lines could be 50, rewrite.
3. **Surgical changes.** Every changed line traces to the issue. Don't reformat or "improve" neighbouring code; mention unrelated problems instead of fixing them.
4. **Goal-driven.** Turn acceptance criteria into tests first, then make them pass; write a short plan with a check for each step.

`project-reviewer` rejects PRs that add unrequested scope, speculative abstractions or unrelated changes.

## 10. Monitoring: keeping everything on track
| Layer | What | Where |
|---|---|---|
| **Prevent** | Git hooks block commits/pushes to `main`, design exports, files > 5 MB, `.env` files and obvious secrets; Conventional Commit messages | `.githooks/` (run `tools/guardrails/install.sh` once per clone; worktrees inherit it) |
| **Prevent** | The same checks + gitleaks + branch-name check on every PR | `.github/workflows/guardrails.yml` |
| **Prevent** | No test-only `E2E_*` switch in production code or build config (app and package source, `next.config`, `turbo.json`, `infra/`): e2e data stays in `e2e/`, logic is covered by unit tests | `tools/guardrails/check-test-switches.sh` (guardrails job) |
| **Prevent** | No client id or brand name (the folder name, `displayName`, `legalName` and `domains` of every `clients/<id>/client.json`) in non-test source under `apps/*/src` or `packages/*/src` | `tools/guardrails/check-client-names.sh` (pre-commit hook and guardrails job; self-test `test-check-client-names.sh`) |
| **Detect** | One-command status: milestones (progress, overdue), PRs (CI, conflicts, waiting > 3 days), branches without PRs, in-progress/blocked issues, recent CI failures, open owner decisions | `python3 tools/status/status.py` |
| **Detect** | Daily status issue "📊 Project status", updated 08:00 Dhaka | `.github/workflows/daily-status.yml` (runs once merged to `main`) |
| **Respond** | Status labels `status:in-progress`, `status:blocked`, `status:in-review` set by whoever starts, blocks or opens a PR on an issue | GitHub issues |

### Keeping CI free
The repo is public, so standard GitHub runners cost no Actions minutes; what is scarce is runners at the same time. If it goes private again: 2,000 minutes a month are included, and with a spending limit of $0 CI stops there and is never charged. To keep the queue short:
- Every workflow uses `concurrency` with `cancel-in-progress` and a `timeout-minutes`.
- Docs-only changes (`docs/**`, `*.md`) skip build/test CI: on PRs a few-second `detect code changes` job skips the jobs (so required checks still pass), on `main` via `paths-ignore`. `infra/` and the workflows other than `ci.yml` need no heavy job (`infra/postgres/` does run the backend jobs: an integration spec reads its SQL).
- **Checks by area (owner, 17 Dec):** the same job decides which heavy jobs a PR needs. **Backend integration** and the **admin e2e** (Playwright on the built backend, issue 853; `e2e/admin/` also triggers it) run when `apps/backend`, a shared package (`packages/*` other than `ui`/`tokens`), `clients/`, the lockfile, CI or any unrecognised path changes. **e2e (both clients) and the CMS smoke** run when `apps/storefront`, `e2e/`, `packages/ui`, `packages/tokens`, a shared package, `clients/` or any unrecognised path changes. **e2e** runs two jobs per client: desktop, and phone beside the specs that change shop settings. The backend integration suite runs in twelve parallel shards (about 10 min each), split by measured time in `apps/backend/integration-tests/spec-seconds.json`; the required check `backend integration tests` is a gate job that passes only when every shard and the admin e2e passed or the change detection skipped them. A skipped required check counts as passed. Lint · typecheck · test · build always runs, and the heavy jobs start beside it, not after it (31 Dec: runners are free while the repo is public, and this saves 5 min a run); when it fails, both gate checks are red too, so the merge stays blocked. A full run takes up to 19 runners at once plus guardrails, against GitHub's free limit of 20, so a second PR's run queues meanwhile. **Refresh the spec times** when one shard runs much longer than the others or many specs were added: pick 3 to 5 recent green PR runs whose shards all ran and run `node tools/ci/spec-seconds.mjs <run-id> …` (median wall time per spec from the CI logs, needs `gh`), then commit the JSON. When the shards near 12 min, add a shard to the matrix in `ci.yml` within the 20-runner limit. On `main` a run finishes before the newest merge gets its own.
- **Draft first:** open every PR as a draft (`gh pr create --draft`). A draft runs only guardrails and lint · typecheck · test · build; the two gate checks (`backend integration tests`, `e2e (storefront + mock API)`) fail with "draft: heavy tests not run", which is expected. Get the review, push the fixes, then mark it ready once (`gh pr ready <n>`): that starts the full run on the same commit. Later pushes to a ready PR run everything, so convert it back first (`gh pr ready <n> --undo`) if more rounds are coming. Keep a **stacked PR** a draft until its base is `main`: changing the base does not start CI, marking it ready does.
- **Before merging, count the checks.** A PR with a conflict runs none, and "nothing failed, nothing pending" then looks green. The label `visual-change` records the screenshots instead of comparing them, so somebody has to look at them.
- **Locally,** run only the specs of the area you changed and leave whole suites to CI. Many agents share one machine: use the lead's waiting line for integration specs, browser tests and client builds.
- **Lighthouse** runs on `main` every 4 hours when a storefront-side change was merged since its last green run (the job summary names the pull requests) and by hand from the Actions tab (also on a PR branch), not on pull requests: its timing budgets are noisy on shared runners.
- pnpm store and Turborepo caches are restored in CI.
- Secret scanning uses the free gitleaks CLI, not a licensed action.
- No self-hosted runner while the repo is public: a pull request could run its code on that machine.
- `python3 tools/status/status.py` shows recent CI runs.

**Routine.** The lead runs the status script at the start of every session and after every agent report; blocked items and owner questions are asked to the owner in the chat, not left in issues. Agents push after each deliverable so a restart loses nothing.
