# TechNova store

White-label e-commerce platform for computer and CCTV/security shops in Bangladesh. One codebase; each client gets its own installation and differs only by theme, presets and feature flags (`clients/<id>/`).

Start with `docs/HANDOFF.md` (decisions) and `docs/WORKFLOW.md` (how we work). Stack: `docs/TECH-STACK.md`.

## Prerequisites (macOS)

- **Node 26** from Homebrew: `brew install node@26`, then `export PATH=/opt/homebrew/bin:$PATH` (the nvm Node 14 on this Mac is broken).
- **pnpm 10.33** (pinned in `package.json` → `packageManager`): `brew install pnpm` or `npm i -g pnpm@10.33.0`.
- **Docker Desktop** (or any Docker engine with Compose v2) for local services.
- Git hooks, once per clone: `bash tools/guardrails/install.sh`.

## First run

```bash
export PATH=/opt/homebrew/bin:$PATH
bash tools/guardrails/install.sh
cp .env.example .env          # local defaults; CLIENT=tmebd
pnpm install
pnpm services:up              # PostgreSQL, Redis, Meilisearch; waits until healthy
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

Local services listen on `127.0.0.1` only: PostgreSQL `5432` (databases `medusa`, `payload`), Redis `6379`, Meilisearch `7700`. Connection strings are in `.env.example`.

## Folder map

```
apps/storefront    Next.js + Tailwind + Payload CMS (customer site)       [placeholder]
apps/backend       Medusa v2 + Medusa admin extensions                     [placeholder]
packages/config    shared tsconfig, ESLint, Prettier
packages/clients   client.json schema (zod) + loadClient() by CLIENT env
packages/tokens    design tokens from Figma variables
packages/ui        shared React components
clients/<id>/      per-client config: client.json (tmebd, arvex)
e2e/               Playwright end-to-end tests
compose.yaml       local PostgreSQL 17, Redis 7, Meilisearch
docs/ data/ tools/ planning docs, catalogue data, scripts and guardrails
```

## Rules in short

- Never commit to `main`; branch `feat|fix|chore/<issue#>-<slug>`, Conventional Commits, PR with `Closes #n`. Only the owner merges.
- No client-specific code: per-client values live in `clients/<id>/` (a unit test fails if app code names a client).
- No secrets or design exports in git (`.env.example` only).
