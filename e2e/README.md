# e2e

Playwright end-to-end tests: `desktop` (1440) and `mobile` (390) projects, trace kept on failure.

```bash
pnpm --filter @technova/e2e exec playwright install chromium   # once
E2E_BASE_URL=http://localhost:3000 pnpm test:e2e
```

Without `E2E_BASE_URL` the tests are skipped (no storefront yet). Not part of `pnpm test`.
