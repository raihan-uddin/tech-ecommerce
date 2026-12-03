# Workflow: how we build

**Agreed:** 3 Dec 2026. This applies to every session and agent. Decisions come from `HANDOFF.md`; this file covers *how* we work.

## 1. Sources of truth
| Question | Source |
|---|---|
| What it looks like | Figma `XlHxTqtXj2tf95Hhx6WPWV`: **283:1159** (desktop master), 283:1160 (mobile/tablet), 142:2 (admin, **B · Modern**), 283:1161 (package builder), 47:19608 (design system) |
| How it behaves | `docs/*.md` specs |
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
  apps/storefront   Next.js + Tailwind + Payload
  apps/admin        Next.js, B · Modern (after launch)
  apps/backend      Medusa v2 (+ custom modules)
  packages/ui       shared components
  packages/tokens   tokens exported from Figma variables
  clients/<id>/     client.json, theme, logos, presets
  data/ docs/ tools/
  ```

## 3. Roles
| Role | Who | Does |
|---|---|---|
| Lead | main session | Picks the slice, writes acceptance criteria, splits work, reviews, updates HANDOFF |
| Backend | agent, own worktree | Medusa modules, APIs, import, integrations |
| Storefront / Admin | agent(s), own worktree | Pages from Figma on tokens and real APIs |
| Reviewer / QA | short-lived agents | `ecc:code-reviewer`, `ecc:typescript-reviewer`, `ecc:security-reviewer` (auth, checkout, payments), Playwright end-to-end tests |
| SEO | `claude-seo:*` | Audit per public page type, once it exists |
| Owner | the user | Approves slice scope, checks in the browser, **merges PRs** |

At most 3 agents in parallel. Each code-writing agent uses `isolation: "worktree"`.

## 4. The slice loop
1. **Scope:** pick the epic for the current milestone. Confirm the Figma frames and the acceptance criteria in the issue. Owner approves if scope changed.
2. **Branch:** `feat/<issue#>-<slug>` (or `fix/`, `chore/`). Never commit to `main`.
3. **Backend first:** model, API and tests.
4. **Frontend:** `get_design_context` on the frames, then build with `packages/ui` and tokens. **No copied hex or px values.** Every frame on desktop and mobile.
5. **Check:** typecheck, lint, unit and end-to-end tests, a screenshot compared with Figma, builds for **tmebd and arvex**, Lighthouse for public pages.
6. **Review:** a reviewer agent; fix findings.
7. **PR:** template filled, `Closes #n`, CI green. **Owner merges.**
8. **Close the loop:** tick the sub-issues and update `HANDOFF.md`.

## 5. Git rules
- Agents may commit and open PRs on feature branches. Only the owner merges to `main`.
- Commits are small, with Conventional Commit messages that reference the issue (`feat(store): category filters (#42)`).
- No secrets in git: use `.env.example` only. (`storefront/.env.local` was once tracked; never repeat that.)

## 6. Issues
- **Epic** = one vertical feature (label `type:epic`). **Sub-issues** = tasks a single PR can close.
- Body sections: Summary · Figma · Spec · Details · Acceptance criteria (checkboxes) · Dependencies · Out of scope.
- Labels: `area:*` (storefront, admin, backend, cms, infra, data, seo, integration, design, builder), `type:*` (epic, feature, chore, client-input, research), `priority:p0|p1|p2`, `platform:mobile`, `client:tmebd|arvex`, `phase:post-launch`.
- Milestones = slices (S0–S8, then post-launch phases).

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
