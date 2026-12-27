# ADR 0001: Monorepo with pnpm workspaces and Turborepo

- **Status:** Proposed (3 Dec 2026), for owner review
- **Issues:** #2 (epic A-01), #3, #4, #7, #9, #12
- **Decided before:** HANDOFF §2.4, WORKFLOW §2 (repo layout), TECH-STACK (pnpm + Turborepo)

## Context

One codebase serves every client (TMEBD now, Arvex next, more later). Each client gets its own installation that differs only by configuration in `clients/<id>/` (HANDOFF §2.1–2.2). The code has three deployable apps (storefront with Payload, Medusa backend, and the B · Modern admin after launch) and shared packages (UI components, design tokens, config). CI must build **every client** on every PR (#12).

We need one repo where a change to `packages/ui` or `packages/tokens` is tested against both apps and both clients in the same PR, with caching so CI stays fast.

## Options

| Option                             | For                                                                                                                                                                                                         | Against                                                                                            |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| **A. pnpm workspaces + Turborepo** | Already agreed in TECH-STACK. Strict `node_modules` (no phantom deps), fast installs, content-addressed store. Turborepo adds a task graph, local and remote caching, and `--filter` per app. Small config. | Turborepo remote cache needs Vercel or a self-hosted cache (optional).                             |
| B. pnpm workspaces only            | One tool less                                                                                                                                                                                               | No task graph or caching: CI rebuilds everything for both clients on every PR.                     |
| C. Nx                              | Strong graph and generators                                                                                                                                                                                 | Heavier, more concepts, more config than we need.                                                  |
| D. One repo per app                | Simple per app                                                                                                                                                                                              | Shared tokens/UI would need publishing; cross-app changes need several PRs. Breaks "one codebase". |

## Decision

**Option A.** pnpm workspaces with Turborepo, Node.js LTS from Homebrew (pinned through `engines` and `.nvmrc`), pnpm pinned through the `packageManager` field.

Folder layout (WORKFLOW §2, unchanged; `packages/config` added by #3, `infra/` added here for deploy files):

```
apps/
  storefront/      Next.js App Router + Tailwind + Payload 3 (route group (payload))
  backend/         Medusa v2: src/modules, src/workflows, src/api, src/subscribers,
                   src/jobs, src/links, src/admin (widgets + UI routes)
  admin/           B · Modern admin (empty placeholder until P4)
packages/
  ui/              React components (storefront, later apps/admin)
  tokens/          tokens exported from Figma variables (Tailwind preset + CSS vars)
  config/          tsconfig, eslint, prettier, zod schemas (client.json, theme, flags)
  permissions/     permission keys + default role matrix (used by backend, admin, Payload)
clients/
  tmebd/           client.json, theme preset, logos, roles preset, seed data, synonyms
  arvex/
infra/             docker-compose files, Caddy config, deploy and backup scripts
data/  docs/  tools/
```

Why a separate `packages/permissions`: #281 says the matrix must be "exported for backend, admin extensions and Payload". Payload runs in `apps/storefront`, so the matrix cannot live only inside `apps/backend`. The issue names `apps/backend/src/modules/rbac/matrix.ts`; the module can re-export it from the package. This is the only package we add beyond WORKFLOW §2.

Turborepo tasks: `build`, `dev`, `lint`, `typecheck`, `test`, `test:integration`, `test:e2e`. `CLIENT_ID` is declared as a build input (env) so a tmebd build and an arvex build are cached separately. CI runs the build matrix `CLIENT_ID ∈ {tmebd, arvex}`.

Rules:

- No client name in code outside `clients/` (#7 acceptance; a CI grep enforces it).
- Apps depend on packages, never on another app. The storefront talks to the backend only over HTTP (Store API), so the B · Modern admin can reuse the same APIs later (ADR 0005).
- Remote cache: not at launch. Turborepo's local cache plus the GitHub Actions cache are enough for three apps. Revisit if CI time goes over ~10 minutes.

## Consequences

- One PR can change tokens, UI and both apps, and CI proves both clients build.
- pnpm's strict linking catches undeclared dependencies early. Some tools need `public-hoist-pattern` entries; Medusa documents its pnpm setup, and we follow it rather than hoisting everything (verify at scaffold time, #3).
- Medusa's admin build and Payload's admin build each add build time and memory (ADR 0003, ADR 0006). Turborepo caching keeps unchanged apps from rebuilding.
- Adding a client = adding `clients/<id>/` plus deploy secrets. No code change (ADR 0004).

## Left out on purpose

- Nx, Changesets-based package publishing (packages are internal, never published), remote Turbo cache, a separate `apps/cms` (Payload runs inside the storefront: HANDOFF decision 10).

## Sources (checked 3 Dec 2026)

| Claim                                                                              | Source                                                                   | Version / date                |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ----------------------------- |
| pnpm 12 is the current line (Node 18–26 supported)                                 | https://pnpm.io/installation, https://github.com/pnpm/pnpm/releases      | 12.25.1, 29 Nov 2026          |
| pnpm workspaces                                                                    | https://pnpm.io/workspaces                                               | pnpm 12 docs                  |
| Turborepo (docs moved to turborepo.dev)                                            | https://turborepo.dev/docs/getting-started/installation, GitHub releases | 2.11.13, 18 Nov 2026          |
| Node 26 is Active LTS (EOL 30 Apr 2029); Node 24 in maintenance                    | https://github.com/nodejs/Release/blob/main/schedule.json                | Dec 2026                      |
| Medusa needs Node ≥ 22.22.0; Payload needs `^22.23.5 \|\| ^24.22.3 \|\| >=26.13.1` | ADR 0002 and ADR 0003 sources                                            | Medusa 2.23.1, Payload 3.94.2 |

**Choice:** Node **26 LTS** (≥ 26.13.1, satisfies both Medusa and Payload) from Homebrew locally and `node:26-bookworm-slim` in images; pnpm 12 pinned via `packageManager`; Turborepo 2.11.x.

**Unverified:** Medusa's pnpm workspace notes (check at scaffold time, #3); Turborepo's own Node requirement.
