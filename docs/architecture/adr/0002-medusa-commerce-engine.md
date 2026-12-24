# ADR 0002: Medusa v2 as the commerce engine

- **Status:** Proposed (3 Dec 2026), for owner review. Re-checks HANDOFF decision 2.4 against current docs. **The decision holds.** The owner's rule "no paid services or licences" (HANDOFF §2, 3 Dec 2026) rules out Medusa's Enterprise RBAC, so roles and audit are built in-house (§5).
- **Issues:** #5 (scaffold), #25 (worker), #280–#296 (roles, audit), #213/#217 (customer auth), #491–#528 (payments, D-02), #462–#508 (couriers, D-04), #161 (search), #301 (cash/card price), #279 (Bangla admin)

## Context
HANDOFF §2.4 picked Medusa v2 (PostgreSQL) as the backend. The lead asked us to verify it against current docs before any code, on the points that drive the most custom work: version, admin roles and permissions, auth (phone login), payment and fulfilment providers, extension points, and the admin. We also compare it briefly with **Vendure**, which has built-in permissions.

## Findings: Medusa (docs and npm, checked 3 Dec 2026)
| Topic | What current Medusa offers | Impact on us |
|---|---|---|
| **Version** | Latest stable **2.23.1** (26 Nov 2026); previous minor 2.22 (last 2.22.7). Node **≥ 22.22.0** (2.22.0 dropped Node 20). All `@medusajs/*` packages share one version. Minor releases may contain breaking changes. | Pin **every** `@medusajs/*` package to the same exact version (`2.23.1` at scaffold time, no `^`). Upgrade deliberately, one minor at a time, with `medusa db:migrate` and the full test suite. Node 24 LTS (or 26). |
| **Admin roles / permissions** | **RBAC now exists in core (v2.22.3, 4 Nov 2026) but requires an Enterprise licence** (`MEDUSA_LICENSE_KEY`; the app exits at boot without it). It has `resource:operation` policies, wildcards, custom roles, scoped assignments, 403 on routes without a policy, **response field filtering**, custom resources/operations, and `PermissionGuard`/`usePermissions` for admin extensions. **Audit logs and OIDC SSO are also Enterprise packages.** Without the licence there is no access control: every admin can do everything. | HANDOFF's gotcha ("no role permissions") is true for the free edition. We either build our own `rbac` + `audit` (as #280 plans) or buy the licence (§5). |
| **Staff 2FA** | **MFA is built in** since 2.15.5 (May 2026): TOTP plus recovery codes, an admin UI to enrol, and `requireMfa`/`maxAgeSeconds` for sensitive actions. It needs `AUTH_MFA_ENCRYPTION_KEY`. A setting that forces every admin to enrol is **unverified**. | **#289 no longer needs a custom TOTP step.** We use core MFA and add a small middleware that blocks admin routes for users who have not enrolled while the store setting "require 2FA" is on. HANDOFF's gotcha ("no 2FA") is out of date. |
| **Auth providers** | emailpass, Google, GitHub (OIDC is Enterprise). Actor types `customer` and `user`. `http.authMethodsPerActor` limits providers per actor. `requireActorAssociation` (2.22+). Custom providers extend `AbstractAuthModuleProvider` (`authenticate`, `register`, `validateCallback`). **No built-in phone or OTP provider**, but there is an official tutorial that builds a phone + OTP provider (and says it works for admin users too). | Customer phone + password (#213) = a custom `phonepass` provider (small). Phone OTP later (#536) = the tutorial's pattern with a BD SMS gateway. Facebook and Apple = custom providers (#217). Staff phone login (#1 question) = the same provider for actor `user`, only if the owner wants it. |
| **Payment providers** | Extend `AbstractPaymentProvider`: `initiatePayment`, `authorizePayment` (may return `pending_authorization`), `capturePayment`, `refundPayment`, `cancelPayment`, `getPaymentStatus`, `getWebhookActionAndData`… Webhooks arrive at `/hooks/payment/{identifier}_{id}` and run `processPaymentWorkflow`. Built-in `pp_system` behaves like cash on delivery. `completeCartWorkflow` locks the cart, creates the order, authorises payment, compensates (cancel/refund) on failure, and is idempotent. **It does not check that the payment amount equals the cart total.** | bKash, Nagad, SSLCOMMERZ, COD and pay-at-showroom are five small providers. **We must check the amount ourselves** in each provider (#500 already asks for it). Flow in `README.md` §4.3. |
| **Fulfilment providers** | Extend `AbstractFulfillmentProviderService`: `getFulfillmentOptions`, `validateFulfillmentData`, `calculatePrice`, `createFulfillment`, `cancelFulfillment`, `createReturnFulfillment`, documents/labels. | Pathao, Steadfast, RedX, Paperfly, eCourier = one provider each, sharing a `shipping` module for parcels, events and status mapping (#465). Sundarban = manual provider. |
| **Extension model** | Modules with data models; **module links** (`defineLink`, read-only links) read through `query.graph`; **workflows** with compensation per step, long-running async steps, locks; subscribers; scheduled jobs (cron); **worker mode** `server`/`worker`/`shared`. | Everything we need is supported without forking. Custom modules list: `data-model.md`. |
| **Admin extensions** | Widgets in injection zones (e.g. `product.details`), UI routes with sidebar items (`label`, `icon`, `rank`, `nested`), settings routes. No documented way to **hide or replace core pages or sidebar items**. Admin languages: about 35, **no Bengali**. | Launch admin = core admin + our widgets/routes (ADR 0005). Restricted roles still see some native pages that return 403 (owner question in #1 stands). #279 answer: no Bangla admin UI; extensions can be translated, core cannot without an upstream contribution. |
| **Translation module** | Content translation for products, categories and custom models; out of beta in 2.22.7 and installed by default. | Bangla product and category content uses this instead of ad-hoc metadata (ADR 0008). |
| **Pricing** | Prices per currency, price rules (region, customer group, …), quantity tiers, price lists (`sale`/`override`). `calculatePrices` returns **one** calculated and one original price per context. Two named prices per variant is **not** native. | Cash price = the Medusa price (what the cart charges). Card/EMI price = a display field in our `pricing_extras` module (ADR 0008 §4). |
| **Redis modules** | Recommended for production: Redis event bus, Redis workflow engine, Redis locking, `redisUrl` for sessions. The new Caching Module (Redis provider) is still **behind a feature flag**. | We use event bus, workflow engine and locking on Redis. The Caching Module stays off at launch (our caching is in Next.js and Cloudflare, ADR 0006). |
| **Search** | Official Meilisearch guide: a custom module, a sync workflow, subscribers on product events, and a reindex route. | Same pattern, extended to our custom fields (ADR 0007). |
| **Files** | S3 file provider with a documented Cloudflare R2 section (`region: auto`, endpoint, `file_url` = custom domain). | #22 as planned. |
| **Inventory** | Inventory items, levels per location (`stocked`, `reserved`, `incoming`), reservations; events `inventory-level.updated`, `reservation-item.*`. | Stock state and back-in-stock triggers listen to these events (#182, #324). |
| **Deployment** | "At least 2 GB RAM"; separate server and worker instances from the same code, admin disabled on the worker. The admin is served at `/app` or on a separate domain (`admin.backendUrl`). | Matches ADR 0006 §7 and `environments.md`. |

## Findings: Vendure (desk comparison, docs checked 3 Dec 2026)
| Point | Vendure 3.8.2 (12 Nov 2026) | Medusa 2.23.1 |
|---|---|---|
| Licence | **GPL-3.0-or-later** (free) or a paid Vendure Commercial Licence (since 2024; plugins may use other licences via a GPL exception) | MIT core. RBAC, audit and OIDC are Enterprise-licensed. |
| Roles and permissions | **Built in and free**: Role entity, Permission enum (CRUD per entity), custom permissions (`PermissionDefinition`, `@Allow`), channel-scoped roles. Field restrictions only on custom fields (`requiresPermission`). | Only with the Enterprise licence. Otherwise custom. |
| Auth | Separate shop and admin strategies; native (email/username + password) only; custom `AuthenticationStrategy`. No built-in 2FA or OTP found. | emailpass/Google/GitHub, custom providers, **built-in MFA**, official phone-OTP tutorial |
| Payments | `PaymentMethodHandler` (create, settle, cancel, refund); webhooks via a custom NestJS controller | `AbstractPaymentProvider`; built-in webhook route and workflow |
| Shipping | `ShippingCalculator`, `FulfillmentHandler`, custom fulfilment process | `AbstractFulfillmentProviderService` |
| Extensibility | Plugins, custom fields (now encryptable), EventBus, job queue + worker, scheduled tasks | Modules, links, workflows with compensation, subscribers, jobs, worker mode |
| Admin | New React Dashboard (Angular UI deprecated since 3.5) with extension points | React admin with widgets and UI routes |
| APIs | **GraphQL only** (Shop + Admin); REST only via plugin controllers | REST Store + Admin APIs and a JS SDK |
| Search | SQL default; Elasticsearch moved to a community package; **Typesense is a paid-plan feature**; Meilisearch only via an unvetted community plugin | Official Meilisearch guide |
| Community (GitHub stars, 3 Dec 2026) | ~8.6k | ~37.6k |

**Reading of the comparison:** under the no-paid-licences rule this comparison matters more, because Vendure's permissions are free and Medusa's are not. Vendure would save the RBAC module (roughly one sprint of #280's 16 sub-issues) and has permissions that are free and mature. Against that:
- We would switch every API in the backlog to GraphQL. #130, #494, #321, #337 and #367 are all written as REST routes.
- We would lose Medusa's built-in MFA and the official Meilisearch path.
- We would accept GPL obligations when the software is installed on client-owned servers (an owner/legal question, #1: who owns each VPS).
- We would re-plan an S0 that is already broken down for Medusa.

None of the other custom work (payments, couriers, brand, attributes, demand, installation, theme, audit) gets smaller with Vendure. With the public launch now on 10 Dec 2026 and engineers already building on Medusa, a switch would cost far more than the RBAC work it saves. **The evidence does not argue against the HANDOFF decision.**

## Decision
1. **Keep Medusa v2** (HANDOFF §2.4). Pin `@medusajs/*` to one exact version: **2.23.1** at scaffold time, 2.25.3 since issue 1727 ([upgrade notes](../../runbooks/medusa-upgrade.md)).
   Stack pins agreed with the lead (3 Dec 2026):

   | Package | Pin |
   |---|---|
   | `@medusajs/*` | 2.25.3 exact |
   | Payload | 3.94.x |
   | Next.js | ≥ 16.4.5 < 17, Cache Components off |
   | Node | 26 LTS |
   | pnpm | 12 |
   | Turborepo | 2.11 |

   See ADR 0001 and the README version table.
2. **Run Medusa as two processes** from one image: `server` (HTTP + admin) and `worker` (subscribers, jobs, workflows), with Redis event bus, Redis workflow engine and Redis locking. The Caching Module is off.
3. **Use what core gives us:** auth module + MFA, payment and fulfilment frameworks, promotions, draft orders, returns, Translation module, S3 file provider on R2, notifications.
4. **Build custom** (each one is a small Medusa module, provider or workflow; owners in `modules-and-apis.md`):
   - Access: `rbac` (roles, permission keys, enforcement middleware, field stripping, location scope, break-glass). We also add the "require MFA for all staff" check and login lockout/password policy.
   - `audit` (append-only)
   - Customer identity: `phonepass` auth provider + phone uniqueness (`identity` module); Facebook and Apple providers; phone OTP later
   - Payments: bKash, Nagad, SSLCOMMERZ, COD (with rules), pay at showroom; eligible-methods API, fee lines, amount check, reconciliation job
   - Couriers: Pathao, Steadfast, RedX, Paperfly, eCourier, manual (Sundarban), plus the `shipping` module (parcels, events, status maps, auto-pick rules, COD settlement)
   - Catalogue: `brand`, `attribute`, `pricing_extras` (cost, card price, price history), `availability`, `seo`
   - Store features: `demand`, `installation`, `settings` (business details #367), `theme`, `integrations` (encrypted credentials, logs, idempotent webhooks)
   - Search sync to Meilisearch, revalidation calls to the storefront
5. Admin UI for all of the above = Medusa admin extensions at launch (ADR 0005).

## 5. RBAC: build our own (Enterprise licence rejected)
Medusa's official RBAC and audit logs need a paid Enterprise licence. The owner's rule (3 Dec 2026) is **free and open-source software and free tiers only**, so that path is closed.
- **Launch (lead decision, 3 Dec 2026):** a minimal custom layer:
  - role → permission-key middleware on every `/admin/*` route, deny by default
  - cost and margin stripping
  - 10 seeded roles from `packages/permissions/default-matrix.json`
  - an append-only `audit` module
  - Cloudflare Access (free) in front of the admin; Medusa core MFA optional per user
- **After launch:** location scope, break-glass grants, custom-role editor, invite preview, Payload SSO.
- **Not used:** community RBAC plugins. They are free, but unvetted, and this is a security boundary.

## Consequences
- We stay on an MIT core with a large community and REST APIs that the storefront, Medusa admin extensions and the later B · Modern admin can all share (ADR 0005).
- Medusa ships often (weekly patches, minors with possible breaking changes). Upgrades must be planned: one minor per release cycle, tested on staging first.
- Security-sensitive custom code (permission enforcement, payment amount checks, webhook signatures) is ours to get right, so the security-engineer reviews each piece (WORKFLOW §3).
- Some native admin pages stay visible to restricted roles (they return 403). This is an owner question already in #1.
- No Bangla admin UI at launch; our own extensions can carry Bangla labels.

## Left out on purpose
- Medusa Cloud hosting and any Medusa Enterprise feature (paid; owner rule 3 Dec 2026).
- The Medusa Caching Module (feature-flagged).
- The Index Module.
- OIDC SSO.
- Community RBAC plugins (unvetted, and a security boundary).
- Laravel + Bagisto fallback: not needed, the team is TypeScript (HANDOFF §2.4).

## Sources (checked 3 Dec 2026)
| Claim | Source | Version / date |
|---|---|---|
| Latest 2.23.1, previous minor 2.22.7, engines `node >=22.22.0` | https://registry.npmjs.org/@medusajs/medusa | 2.23.1 (26 Nov 2026) |
| Node 20 dropped | https://github.com/medusajs/medusa/releases (v2.22.0) | 21 Oct 2026 |
| Same-version packages; minors may break | https://docs.medusajs.com/learn/update | docs for v2.23.1 |
| RBAC in core, Enterprise licence | https://github.com/medusajs/medusa/releases/tag/v2.22.3, https://docs.medusajs.com/resources/enterprise/rbac | 4 Nov 2026; docs v2.23.1 |
| RBAC concepts, field filtering, custom policies, admin guards | https://docs.medusajs.com/resources/enterprise/rbac/concepts, …/define-policies, …/admin-customizations | docs v2.23.1 |
| Enterprise packages (rbac, audit, auth-oidc) | https://github.com/medusajs/medusa/blob/develop/ENTERPRISE-LICENSE.md | Nov 2026 (branch name not double-checked) |
| Auth providers, actor types, custom provider | https://docs.medusajs.com/resources/commerce-modules/auth/auth-providers, …/auth-identity-and-actor-types | docs v2.23.1 |
| Phone + OTP tutorial | https://docs.medusajs.com/resources/how-to-tutorials/tutorials/phone-auth | docs v2.23.1 |
| MFA (TOTP, recovery codes) | https://docs.medusajs.com/resources/commerce-modules/auth/mfa, https://github.com/medusajs/medusa/releases/tag/v2.15.5 | 29 May 2026 |
| Payment provider reference, webhooks | https://docs.medusajs.com/resources/references/payment/provider, https://docs.medusajs.com/resources/commerce-modules/payment/webhook-events | docs v2.23.1 |
| completeCartWorkflow | https://docs.medusajs.com/resources/references/medusa-workflows/completeCartWorkflow | docs v2.23.1 |
| Fulfilment provider reference | https://docs.medusajs.com/resources/references/fulfillment/provider | page undated |
| Module links, compensation, long-running workflows, scheduled jobs, worker mode | https://docs.medusajs.com/learn/fundamentals/module-links, …/workflows/compensation-function, …/workflows/long-running-workflow, …/scheduled-jobs, https://docs.medusajs.com/learn/production/worker-mode | docs v2.23.1 |
| Admin widgets, UI routes, translations; no Bengali | https://docs.medusajs.com/learn/fundamentals/admin/widgets, …/admin/ui-routes, …/admin/translations; `packages/admin/dashboard/src/i18n/languages.ts` (develop) | docs v2.23.1, 3 Dec 2026 |
| Caching module behind a flag; Redis modules recommended | https://docs.medusajs.com/resources/infrastructure-modules/caching, https://docs.medusajs.com/learn/deployment/general | docs v2.23.1 |
| Meilisearch guide | https://docs.medusajs.com/resources/integrations/guides/meilisearch | docs v2.23.1 |
| S3 provider with R2 | https://docs.medusajs.com/resources/infrastructure-modules/file/s3 | docs v2.23.1 |
| Price rules, one calculated price | https://docs.medusajs.com/resources/commerce-modules/pricing/price-rules, …/pricing/price-calculation | docs v2.23.1 |
| Inventory concepts and events | https://docs.medusajs.com/resources/commerce-modules/inventory/concepts, https://docs.medusajs.com/resources/references/events | docs v2.23.1 |
| Vendure version, licence | https://www.npmjs.com/package/@vendure/core, https://github.com/vendurehq/vendure/blob/master/LICENSE.md | 3.8.2 (12 Nov 2026) |
| Vendure roles, permissions, custom permissions | https://docs.vendure.io/current/framework/core-concepts/roles.md, …/developer-guide/custom-permissions.md | 3.8 |
| Vendure auth, payments, shipping, fulfilment | https://docs.vendure.io/current/framework/core-concepts/auth, https://docs.vendure.io/current/framework/reference/typescript-api/payment/payment-method-config-options.md, https://docs.vendure.io/guides/core-concepts/shipping/, https://docs.vendure.io/reference/typescript-api/fulfillment/fulfillment-handler | 3.8 |
| Vendure dashboard, search, Typesense plan | https://docs.vendure.io/current/framework/reference/core-plugins/admin-ui-plugin.md, https://docs.vendure.io/current/core/core-concepts/search, https://docs.vendure.io/current/guides/capabilities/typesense-search-engine.md | 3.8 |
| GitHub stars | GitHub API | 3 Dec 2026 |

**Unverified:**
- Whether RBAC hides core admin pages.
- A "force MFA for all admins" setting.
- Whether custom price-rule attributes are accepted in the store pricing context.
- Whether Vendure has built-in 2FA (none found).
