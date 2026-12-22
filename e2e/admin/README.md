# Admin e2e (issue 853)

Playwright on the Medusa admin, against the **built** backend (`medusa start` from
`apps/backend/.medusa/server`) and a migrated, seeded **throwaway** database. Never point it at a
shared, staging or production database: the seed creates staff users with a known password.

- `seed-staff.cjs`: one user per role in `packages/permissions/default-matrix.json`, named
  `<role>@staff.e2e.invalid`, password from `E2E_ADMIN_PASSWORD`. Location-scoped roles get the
  first stock location.
- `tests/sign-in.setup.ts`: the Owner signs in through the login form; the other roles sign in
  through the API. Each role signs in once (staff sign-in allows 10 a minute per IP).
- `tests/roles.spec.ts`: per role, the menu never offers an extension screen the role cannot
  open, and each screen opens or shows the "no access" notice as the role's keys say. The keys
  each screen needs are listed in the spec; a new page under `apps/backend/src/admin/routes` must
  be added there (a test fails until it is).
- `tests/a11y.spec.ts`: axe (WCAG 2 A/AA + best practice, contrast off) on every extension screen
  as the Owner; serious and critical violations fail.

CI runs it in the `admin e2e` job (`.github/workflows/ci.yml`), with generated credentials.

## Locally

```bash
export PATH=/opt/homebrew/bin:$PATH
docker run -d --name pg-admin-e2e -e POSTGRES_USER=e2e -e POSTGRES_PASSWORD=e2e-local \
  -e POSTGRES_DB=medusa -p 127.0.0.1:55432:5432 postgres:17.12-alpine
export DATABASE_URL=postgres://e2e:e2e-local@localhost:55432/medusa CLIENT=<id>
export E2E_ADMIN_PASSWORD=$(openssl rand -hex 16)
pnpm --filter @technova/tokens build && pnpm --filter @technova/backend build
cd apps/backend && pnpm exec medusa db:migrate && pnpm seed \
  && pnpm exec medusa exec ../../e2e/admin/seed-staff.cjs
cd .medusa/server && NODE_ENV=production PORT=9000 JWT_SECRET=$(openssl rand -hex 32) \
  COOKIE_SECRET=$(openssl rand -hex 32) AUTH_MFA_ENCRYPTION_KEY=$(openssl rand -hex 32) \
  ../../node_modules/.bin/medusa start &
E2E_ADMIN_URL=http://localhost:9000 pnpm --filter @technova/e2e test:admin
```

`ADMIN_CORS` and `AUTH_CORS` must match `E2E_ADMIN_URL` (the defaults are `localhost:9000`):
otherwise the login form gets a 403. A production backend sets its session cookie only over
HTTPS, so the suite sends `X-Forwarded-Proto: https`, as Caddy does on the server.

Not covered yet (issue 853): Payload access tests, and theme publish, invoice print,
own-location stock limit and stock count upload.
