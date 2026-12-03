# apps/backend

Medusa v2 commerce backend (+ Medusa admin and its extensions in `src/admin`).

**Placeholder.** The backend engineer scaffolds Medusa here. To plug into the monorepo:

- package name `@technova/backend`
- scripts `dev`, `build`, `lint`, `typecheck`, `test` (unit), `test:integration` (`@medusajs/test-utils`) so Turborepo picks them up
- local services from the root `docker compose` (`pnpm services:up`); connection strings in the root `.env.example`
- read the client with `loadClient()` from `@technova/clients` (`CLIENT=tmebd|arvex`) for seed data only; business details live in admin settings (#367)
