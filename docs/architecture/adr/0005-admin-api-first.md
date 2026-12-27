# ADR 0005: Admin is Medusa admin + extensions at launch, B · Modern later, API-first

- **Status:** Proposed (3 Dec 2026). Details HANDOFF §2 decision 9 (owner-approved); it does not reopen them.
- **Issues:** #274–#279 (admin setup), #280–#296 (access), #297–#372 (launch admin features), #374 (B · Modern shell and cutover, P4), #379–#469 (B · Modern screens)

## Context

- At launch, staff use Medusa's ready-made admin. Our own features are added as **Medusa admin extensions** (widgets and UI routes in `apps/backend/src/admin`). Content is edited in Payload's admin.
- After launch, our own Next.js admin (`apps/admin`, Figma 142:2 **B · Modern**) replaces it screen by screen (milestone P4).
- Features must be built **API-first**, so that the B screens reuse them.

Facts (ADR 0002):

- Medusa admin supports widgets in injection zones and UI routes with sidebar items.
- It cannot hide or replace core pages per role (no documented way).
- It has no Bengali language. Its MFA UI is built in.

## Options

| Option                                                                                                                          | Verdict                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Build B · Modern before launch                                                                                                  | Rejected by the owner (HANDOFF §2 decision 9): it would add many sprints to launch.     |
| **Medusa admin + extensions now; extensions are thin UIs over our own Admin API routes; B · Modern later uses the same routes** | **Chosen**                                                                              |
| Put business logic in admin extension components                                                                                | Rejected: the B · Modern admin could not reuse it, and the server would not enforce it. |

## Decision

### 1. The rule: logic lives in the API, extensions only render

- Every launch admin feature is a **workflow + Admin API route** in `apps/backend/src/api/admin/...`, guarded by the permission middleware (ADR 0002 §4).
- Medusa admin widgets and UI routes call those routes through the Medusa JS SDK (`sdk.client.fetch`), and use the `@medusajs/ui` kit styled close to our tokens (#278).
- No validation, price or permission logic lives only in the browser. Shared zod schemas from `packages/config` validate on both sides.
- Every custom Admin API route is listed in `modules-and-apis.md` and has an integration test. CI fails on an `/admin/*` route without a permission mapping (#284).

### 2. Launch admin map (where each feature appears)

| Feature                                                    | Medusa admin surface                                                                                                                              | Issue                        |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| Brands, Attributes                                         | UI routes `Catalogue → Brands`, `Catalogue → Attributes`                                                                                          | #299, #310                   |
| Cost & margin, cash/card price, specs, SEO, Bangla content | widgets on `product.details` / `product_variant.details`                                                                                          | #300–#304                    |
| Category content, facets, filter pages                     | widgets on `product_category.details`                                                                                                             | #309–#311                    |
| Stock state, expected restock, reorder points              | widgets on product and inventory pages; UI route `Inventory → Overview`                                                                           | #314–#319                    |
| Demand board and settings                                  | UI route `Demand`                                                                                                                                 | #320–#324                    |
| Installation bands                                         | settings route `Settings → Installation`                                                                                                          | #336–#338                    |
| Business & legal details, templates, customer accounts     | settings routes                                                                                                                                   | #366–#369                    |
| Theme & Layout                                             | UI route `Theme & Layout` (draft → preview → publish)                                                                                             | #353–#358                    |
| Payments, couriers, integrations                           | settings routes `Settings → Payments`, `→ Couriers`, `→ Integrations`                                                                             | #432, #434, #494, #497, #492 |
| Roles, staff invite, activity log, break-glass             | settings routes `Settings → Roles`, `→ Activity log`                                                                                              | #286–#291, #295              |
| Order notes, stock source, customer card, invoice          | widgets on `order.details`                                                                                                                        | #343–#345                    |
| Content, hero, menus, blog                                 | **Payload admin** at `admin.<domain>/cms`, opened from a Medusa sidebar link; own Payload login at launch, single sign-on after launch (ADR 0003) | #328, #513, #533             |

### 3. Hosting the admin

- The Medusa admin is served by the Medusa **server** process at `admin.<domain>`. Cloudflare Tunnel and Caddy map the host to the backend, and Cloudflare Access sits in front (#125). The worker has the admin disabled.
- The Admin API (`/admin/*`) is reachable on `api.<domain>` for the admin bundle. It is blocked at the edge unless the request carries the Access session or a service token (#125).

### 4. B · Modern (P4): how it plugs in

```mermaid
flowchart LR
    subgraph launch["Launch"]
      MA["Medusa admin<br/>+ our widgets/routes"]
      PA["Payload admin<br/>(content)"]
    end
    subgraph p4["P4"]
      BM["apps/admin<br/>Next.js B · Modern"]
    end
    API["Medusa Admin API<br/>core + our /admin/* routes<br/>permission middleware"]
    PL["Payload REST /cms-api<br/>(own login at launch, SSO later)"]
    MA --> API
    BM --> API
    PA --> PL
    BM --> PL
```

- `apps/admin` is a separate Next.js app on `admin.<domain>`, which replaces Medusa's `/app` screen by screen. Routes not yet rebuilt link to the Medusa admin (kept on a sub-path until cutover, #374).
- It authenticates against Medusa's auth (`/auth/user/emailpass` + MFA), so there is no new identity. Its server components call the Admin API with the staff user's token.
- No backend change is needed for P4 beyond new read models (dashboards, boards), which are added as more Admin API routes.

## Consequences

- Launch speed: native screens cover products, orders, customers, inventory, promotions, returns and staff.
- Staff see two admin UIs at launch (Medusa and Payload), joined by one login. That is accepted until P4.
- Restricted roles still see some native pages, which return 403. That is the owner question in #1, and the staff guide lists the affected pages (#293).
- No Bangla admin UI at launch; extensions carry Bangla labels where staff need them (#279).

## Left out on purpose

- Forking or patching the Medusa admin dashboard.
- Hiding native sidebar items by DOM hacks.
- A Bangla translation of the core admin (only an upstream contribution could add it).
- The B · Modern shell before launch.

## Sources

- Medusa admin widgets, UI routes, translations, `admin.backendUrl`: see the ADR 0002 sources table (docs v2.23.1, checked 3 Dec 2026).
- HANDOFF §2 decision 9; WORKFLOW §2.
