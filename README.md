# TechNova store

White-label e-commerce platform for computer and CCTV/security shops in Bangladesh. One codebase; each client gets its **own installation** and differs only by theme, presets and feature flags (`clients/<id>/`).

| | |
|---|---|
| **Clients** | **TMEBD** (The Mihan Engineer's), first; **Arvex Technologies**, next, on the same code |
| **Current goal** | **TMEBD live public launch on 10 Dec 2026**: core shop + admin essentials + full Bangla `/bn` site; Cash on Delivery + store pickup; manual courier booking |
| **Plan** | [`docs/sprints/launch-plan.md`](docs/sprints/launch-plan.md) · GitHub milestone **"Launch · 10 Dec 2026"** |
| **Status** | `python3 tools/status/status.py` · pinned issue "📊 Project status" (daily) |
| **Design** | Figma `XlHxTqtXj2tf95Hhx6WPWV`, master page 283:1159 |

## Where to start

| Read | For |
|---|---|
| [`docs/HANDOFF.md`](docs/HANDOFF.md) | Decisions (incl. the owner decisions of 3 Dec 2026), Figma map, data, gotchas |
| [`docs/WORKFLOW.md`](docs/WORKFLOW.md) | Team (agents), slice loop, git rules, definition of done, guardrails, monitoring |
| [`docs/TECH-STACK.md`](docs/TECH-STACK.md) | The stack (free and open-source only) |
| [`docs/architecture/`](docs/architecture/README.md) | System design: overview, ADRs, data model, modules and APIs, environments |
| [`docs/design/design-system.md`](docs/design/design-system.md) | Visual design system: themes, tokens, typography, components |
| [`docs/BACKLOG.md`](docs/BACKLOG.md) | Every epic mapped to its GitHub issue |
| Specs | `docs/admin-panel-spec.md`, `technical-seo-spec.md`, `package-builder-spec.md`, `seo-research.md`, `competitor-analysis.md`, `design-review.md`, `arvex-analysis.md` |

## Stack

TypeScript everywhere · **Next.js** + **Tailwind** storefront with **Payload CMS** inside · **Medusa v2** backend with Medusa admin + our extensions · **PostgreSQL**, **Redis**, **Meilisearch** · pnpm + Turborepo · Docker Compose (multi-arch) · GitHub Actions · Cloudflare (free) + R2. Hosting: to be decided (any Linux server). Details in `docs/TECH-STACK.md`.

## Prerequisites (macOS)

- **Node 26** from Homebrew: `brew install node@26`, then `export PATH=/opt/homebrew/bin:$PATH` (the nvm Node 14 on this Mac is broken).
- **pnpm 10.33** (pinned in `package.json` → `packageManager`): `brew install pnpm` or `npm i -g pnpm@10.33.0`.
- **Docker Desktop** (or any Docker engine with Compose v2) for local services.

## First run

```bash
export PATH=/opt/homebrew/bin:$PATH
bash tools/guardrails/install.sh   # git hooks: no commits to main, no design exports/secrets
cp .env.example .env               # local defaults; CLIENT=tmebd
pnpm install
pnpm services:up                   # PostgreSQL, Redis, Meilisearch; waits until healthy
pnpm build && pnpm test
```

## Scripts

| Script | What |
|---|---|
| `pnpm dev` | Run every app in dev mode (Turborepo) |
| `pnpm build` | Build everything for `CLIENT` (e.g. `CLIENT=arvex pnpm build`); validates every `client.json` |
| `pnpm lint` / `pnpm typecheck` / `pnpm test` | ESLint, `tsc`, Vitest unit tests across the workspace |
| `pnpm test:e2e` | Playwright (desktop 1440 + mobile 390); needs `E2E_BASE_URL` |
| `pnpm format` / `pnpm format:check` | Prettier |
| `pnpm services:up` / `services:down` | Start / stop local Docker services (data kept in named volumes) |
| `pnpm services:reset` | Delete local service data (asks for confirmation) |
| `python3 tools/status/status.py` | Project status: milestones, PRs + CI, branches, blocked work, owner decisions |

Local services listen on `127.0.0.1` only: PostgreSQL `5432` (databases `medusa`, `payload`), Redis `6379`, Meilisearch `7700`. Connection strings are in `.env.example`.

## Folder map

```
apps/storefront      Next.js + Tailwind + Payload CMS (customer site, EN + /bn)
apps/backend         Medusa v2 + custom modules + Medusa admin extensions
packages/config      shared tsconfig, ESLint, Prettier
packages/clients     client.json schema (zod) + loadClient() by CLIENT env
packages/tokens      design tokens built from Figma variables (+ fonts)
packages/permissions default staff-role matrix (10 roles) for seeding
packages/ui          shared React components
clients/<id>/        per-client config: client.json, theme.json (tmebd, arvex)
e2e/                 Playwright end-to-end tests
compose.yaml         local PostgreSQL 17, Redis 7, Meilisearch
docs/                decisions, workflow, architecture, design, specs, sprint plans
data/                catalogue source data (raw ERP exports are not kept in git)
tools/               guardrails, status report, backlog tooling, Figma export helper
.claude/agents/      the AI team: 14 role agents (see docs/WORKFLOW.md §3)
```

## Team and process

The project is built by a team of Claude Code agents (architect, analyst, backend, storefront, admin, integrations, data, devops, design-system, QA, security, performance, Bangla, reviewer) led by the main Claude session, which acts as **product owner** and **merges PRs** after guardrails, CI and a reviewer pass. The owner (Raihan) keeps the final say on business matters.

## Rules in short

- Never commit or push to `main`; branch `feat|fix|chore|docs|design/<issue#>-<slug>`, Conventional Commits, PR with `Closes #n`. Only the lead merges.
- No client-specific code: per-client values live in `clients/<id>/` (a unit test fails if app code names a client).
- No secrets, design exports or files over 5 MB in git (`.env.example` only). Design backups live on the GitHub Release `design-backup-2026-12`.
- **Free and open-source only**: no paid services or licences.
- Code follows the Karpathy guidelines: think first, simplest solution, surgical changes, tests as success criteria.
