# apps/backend

Medusa v2 commerce backend (**2.23.1, every `@medusajs/*` pinned exactly**) plus the Medusa admin and its extensions in `src/admin`. One installation serves one client (ADR 0004); the client comes from `CLIENT=tmebd|arvex` and is read with `loadClient()` from `@technova/clients`, for seed data only.

## Run locally

```sh
export PATH=/opt/homebrew/bin:$PATH      # Homebrew Node 26
cp .env.example .env                     # repo root; medusa-config.ts loads it
pnpm services:up                         # compose Postgres (DB "medusa"), Redis, Meilisearch
pnpm --filter @technova/backend db:migrate
pnpm --filter @technova/backend user:bootstrap   # first admin from BOOTSTRAP_ADMIN_* (warns and skips if unset)
pnpm --filter @technova/backend dev      # http://localhost:9000, admin at /app
```

| Endpoint      | Meaning                                                                                                                                            |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /health` | Medusa's built-in liveness check, always `OK` while the process runs (cannot be overridden)                                                        |
| `GET /ready`  | dependencies: 200 `{postgres:"ok", redis:"ok"}`, or **503** naming the dependency that is down. Use this for monitoring and the deploy smoke test. |

`MEDUSA_WORKER_MODE` = `shared` (local default), `server` (HTTP + admin) or `worker` (subscribers, jobs; admin disabled). With `REDIS_URL` set, the event bus, workflow engine and locking use Redis; without it (tests) Medusa's in-memory modules are used.

## Tests

| Command                                            | What                                                                                                                                                                                                                                                        |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm --filter @technova/backend test`             | unit tests (`src/**/__tests__/*.unit.spec.ts`), no DB                                                                                                                                                                                                       |
| `pnpm --filter @technova/backend test:integration` | `@medusajs/test-utils` HTTP and module tests (`integration-tests/**`, `src/**/__tests__/*.spec.ts`). Each run creates and drops its own throwaway DB (`medusa-integration-*`) on the compose Postgres; it never touches `medusa`. Needs `pnpm services:up`. |

## Notes

- `@technova/clients` is TypeScript ESM. Medusa runs it through Node 26's native type stripping (`ts-node` ignores `/packages/`), so the production image must include `packages/clients` and `clients/`.
- The admin build needs `@medusajs/*`, `@tanstack/react-query`, `react-i18next` and `react-router-dom` hoisted; the patterns are in the root `.npmrc`.
