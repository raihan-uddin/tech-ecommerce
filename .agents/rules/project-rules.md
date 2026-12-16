---
trigger: always_on
---

# Project rules

## Product
- Each client is independent: its own installation, and no ERP sync (one-time import only).
- One template for all clients. Differences come from `clients/<id>/` (theme, presets, feature flags) only, never from client-specific code. Everything must build and work for **tmebd and arvex**.
- Figma is the master design: file `XlHxTqtXj2tf95Hhx6WPWV`, desktop 283:1159, mobile/tablet 283:1160. Where the storefront and Figma differ, Figma wins.
- Admin at launch is the Medusa admin plus extensions (`apps/backend/src/admin`). Content is edited in Payload.
- Decisions in `docs/HANDOFF.md` §2 are settled. Don't reopen them; if an issue conflicts with one, stop and report.

## Git and issues
- Branch `feat|fix|chore|docs|test/<issue#>-<slug>`. Small Conventional Commits that reference the issue, e.g. `feat(storefront): category filters (#42)`.
- Never commit to or merge into `main`. Only the lead merges.
- Install the hooks once per clone: `tools/guardrails/install.sh`. Don't bypass them (`--no-verify`).
- Set `status:in-progress` when you start, `status:blocked` with a comment saying why, `status:in-review` when the PR is open. Push after every step.
- PR: fill in the template and include `Closes #n`. An issue is done only when every acceptance checkbox is verified.

## Safety
- No secrets in git (`.env.example` only). The repo is **public**, so nothing sensitive goes in commits, PRs or issues.
- Never commit design exports or large binaries (`.fig`, PDFs, PNG/JPG/SVG exports, zips, files > 5 MB).
- Stop only processes you started, by their PID or your own port. Never `pkill`/`killall` by pattern: other agents' servers are running.
- Never bypass website bot protection (no spoofed user agents, no scraping extensions). Never use TMEBD's current website as a data source: it is a dummy site.
- Product photos: never fetch from Dahua or Hikvision hosts.

## Environment
- Use Homebrew Node: `export PATH=/opt/homebrew/bin:$PATH`. The nvm Node 14 binary is broken on this Mac.
- pnpm + Turborepo monorepo: `apps/storefront` (Next.js + Payload), `apps/backend` (Medusa v2), `packages/*`, `e2e/` (Playwright).
- Gotchas (caching, Medusa middleware, Meilisearch, tests): `docs/HANDOFF.md` §4 and "Backend gotchas".
