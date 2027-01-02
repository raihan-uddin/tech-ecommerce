# Admin e2e (issue 853)

Playwright on the Medusa admin, against the **built** backend (`medusa start` from
`apps/backend/.medusa/server`) and a migrated, seeded **throwaway** database. Never point it at a
shared, staging or production database: the seed creates staff users with a known password. The
seed refuses to run when `NODE_ENV` is `production`, when the database name does not end in
`_e2e`, or when the database has any other user.

- `seed-staff.cjs`: one user per role in `packages/permissions/default-matrix.json`, named
  `<role>@staff.e2e.invalid`, password from `E2E_ADMIN_PASSWORD`. Location-scoped roles get the
  first stock location. It also adds three spec attributes (`e2e_filter_a|b|c`) for the category
  filters spec, ten waiting reviews (made-up customers) for `tests/changes/reviews.spec.ts` and a
  customer deleted from the list, with an order, and two orders without a customer record, for
  `tests/changes/account-deletion.spec.ts`.
- `tests/sign-in.setup.ts`: the Owner signs in through the login form; the other roles sign in
  through the API, the Developer after the Owner has given it support access for 24 hours (issue
  291). Each role signs in once (staff sign-in allows 10 a minute per IP).
- `tests/roles.spec.ts`: per role, what it may open comes from the backend's RBAC
  (`GET /admin/me/permissions` → `hidden_menu`, from `lib/rbac/menu.ts`). The menu never offers a
  hidden screen, each allowed screen opens, each hidden one shows the "no access" notice. A new
  page under `apps/backend/src/admin/routes` needs a `MENU_PAGES` entry (a backend unit test fails
  until it has one).
- `tests/phone-width.spec.ts`: no extension screen or tab scrolls sideways at 390 px, EN and বাংলা;
  it names the screen and the element that is too wide
- `tests/a11y.spec.ts`: axe (WCAG 2 A/AA + best practice, contrast off) on every extension screen
  as the Owner, on a desktop and on a phone (390 px); serious and critical violations fail.
- `tests/gateway-test-mode.spec.ts`: the test mode warning on a payment gateway's card follows the
  saved values, not what is picked (issue 503); the server's answers are played in the browser.
- `tests/product-import.spec.ts`: the dialog with the reasons why a product CSV file was refused,
  on a desktop and on a phone, EN and বাংলা (issue 1964); the answers are played in the browser.
- `tests/last-page.spec.ts`: when the last page of the order queue, the shipments or the redirects
  gets empty, the screen goes back to the page before (issues 2066, 2085); the server's answers are
  played in the browser.
- `tests/double-click.spec.ts`: the second click of a double-click does not act on the row that
  moved under the pointer, "Cancel invite" asks first, and a double tap on a phone does not answer
  a confirm box, ours or Medusa's own (issue 2499); the answers are played in the browser.
- `tests/changes/product-seo.spec.ts`: the product SEO widget's counters, colours and search
  result preview (issue 304). `tests/changes/category-filters.spec.ts`: the category filters
  widget, the Store API facets, the audit entry and a role that may not save (issue 310).
  `tests/changes/product-content.spec.ts`: as the Writer, the product notes widget's Bangla name
  and description and the "whose text" mark, the warranty terms a Writer cannot change, the
  overview's "Distributor's copy" filter and count, and the Bangla labels (issue 303).
  `tests/changes/safety-words.spec.ts`: the warning on safety promises in product and category
  texts, which never stops a save (issue 1881).
  `tests/changes/product-price.spec.ts`: the Price box on the product page: a new price saved
  there with a conflicting "Price Bangladesh" removed and audited, read-only for Accounts, and the
  warning on a published product without a price (issue 2303).
  `tests/changes/product-photos.spec.ts`: two people who change one product's photos on Medusa's own
  screens, and one person who makes several changes (issue 2482).
  `tests/changes/promotion-problem.spec.ts`: the notice on a promotion saved in another currency; the
  server's answer is played in the browser (issue 2051).
  `tests/changes/promotion-subcategories.spec.ts`: a promotion's page names the subcategories its
  condition leaves out and adds them (issue 2048).
  `tests/changes/promotion-margin.spec.ts`: a promotion below cost plus the minimum margin is
  refused in Medusa's edit and create form with a notice that stays, and goes on with a reason in
  the Margin card (issue 352).
  `tests/changes/price-margin.spec.ts`: a price below the minimum margin in the Price box, the Bulk
  prices card (only for a client with bulk prices) and a price list switched on: refused, and the
  Owner saves it with a reason, which a failed save does not lose (issue 2435).
  `tests/changes/order-typed-price.spec.ts`: a price below the minimum margin typed on Medusa's
  pages for a staff order and an order edit: refused, and the Owner's dialog on top of them.
  Staff without the right to change prices change the number of pieces on a draft (issue 2511).
  `tests/changes/reviews.spec.ts`: Reviews & questions: ten approved together, an answer in the FAQ,
  and a review or question changed meanwhile, EN and বাংলা (issues 326, 327, 427).
  `tests/changes/stop-emails.spec.ts`: the form under the customer list starts with nothing ticked.
  `tests/changes/customer-email-recovery.spec.ts`: the Owner's card for an account without an email
  (issue 2000).
  `tests/changes/order-joined-account.spec.ts`: the card on an order that joined an account, moving
  it back to the guest and both refusals, EN and বাংলা (issue 2112); the seed writes the join.
  `tests/changes/support-access.spec.ts`: the Developer's sign-in is refused without support
  access and works with it (issue 291).
  `tests/changes/order-cards.spec.ts`: our cards on the order page follow Medusa's own buttons
  without a reload, and an exchange with a product still to send is in the queue (issue 2090).
  `tests/changes/shipments.spec.ts`: the Shipments screen (issues 492 and 856) with a parcel sent
  by hand, and booking, areas and price with couriers made up in the browser: none is contacted.

CI runs it in the `admin e2e` job (`.github/workflows/ci.yml`), with generated credentials.

## Locally

```bash
export PATH=/opt/homebrew/bin:$PATH
docker run -d --name pg-admin-e2e -e POSTGRES_USER=e2e -e POSTGRES_PASSWORD=e2e-local \
  -e POSTGRES_DB=medusa_e2e -p 127.0.0.1:55432:5432 postgres:18.7-alpine
export DATABASE_URL=postgres://e2e:e2e-local@localhost:55432/medusa_e2e CLIENT=<id>
export E2E_ADMIN_PASSWORD=$(openssl rand -hex 16) JWT_SECRET=$(openssl rand -hex 32) \
  COOKIE_SECRET=$(openssl rand -hex 32) AUTH_MFA_ENCRYPTION_KEY=$(openssl rand -hex 32)
pnpm --filter @technova/tokens build && pnpm --filter @technova/backend build
cd apps/backend && pnpm exec medusa db:migrate && pnpm seed \
  && pnpm exec medusa exec ../../e2e/admin/seed-staff.cjs
cd .medusa/server && NODE_ENV=production PORT=9000 ../../node_modules/.bin/medusa start &
E2E_ADMIN_URL=http://localhost:9000 pnpm --filter @technova/e2e test:admin
```

`ADMIN_CORS` and `AUTH_CORS` must match `E2E_ADMIN_URL` (the defaults are `localhost:9000`):
otherwise the login form gets a 403. A production backend sets its session cookie only over
HTTPS, so the suite sends `X-Forwarded-Proto: https`, as Caddy does on the server.

Not covered yet (issue 853): Payload access tests, and theme publish, invoice print,
own-location stock limit and stock count upload.
