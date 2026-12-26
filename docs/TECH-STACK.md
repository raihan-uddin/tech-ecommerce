# Tech stack

**Agreed:** 2–3 Dec 2026 (HANDOFF §2). **Rule: free and open-source only; no paid services or licences.** One codebase for every client. Each client gets its own installation, which differs only in configuration (`clients/<id>/`).

## Overview
```
Customer ─▶ Cloudflare (DNS, CDN, WAF) ─▶ VPS (one per client)
                                           ├─ apps/storefront  Next.js + Tailwind + Payload CMS
                                           ├─ apps/backend     Medusa v2 (+ Medusa admin & extensions)
                                           ├─ PostgreSQL · Redis · Meilisearch
                                           └─ media ─▶ Cloudflare R2
Staff ─▶ Medusa admin (launch) / apps/admin B · Modern (after launch)
```

## Application
| Layer | Technology | Notes |
|---|---|---|
| Language | **TypeScript** everywhere | Node.js 26 (`engines` in package.json; Homebrew on the dev Mac) |
| Storefront | **Next.js** (App Router, React Server Components) | `apps/storefront`; SSR/ISR for SEO; `/bn` Bangla mirror. Oldest browsers: Next.js's default, Safari / iOS 16.4 and Chrome, Edge and Firefox 111 (no `browserslist` of our own) |
| Styling | **Tailwind CSS** + design tokens | Tokens exported from Figma variables into `packages/tokens`; one theme per client |
| UI components | `packages/ui` (React) | Shared by storefront and admin |
| Commerce backend | **Medusa v2** | `apps/backend`: products, prices, stock, cart, orders, payments, fulfilment; custom modules and workflows |
| Database | **PostgreSQL** | One database per client installation |
| Cache / queues | **Redis** | Medusa events, jobs, cache |
| Search | **Meilisearch** | Typo-tolerant search, facets, Bangla |
| CMS | **Payload CMS**, inside the storefront app | Pages, blog, FAQ, home hero, menus; EN + বাংলা |
| Admin (launch) | **Medusa admin + extensions** | UI routes and widgets in `apps/backend/src/admin` |
| Admin (after launch) | **Next.js `apps/admin`**, Figma 142:2 B · Modern | Replaces Medusa admin screen by screen (milestone P4) |
| Fonts | Design-system fonts; **Hind Siliguri** for Bangla and ৳ | |

## Integrations (configurable per client in admin)
| Area | Providers |
|---|---|
| Payments | bKash, Nagad, SSLCOMMERZ (cards; EMI as an optional add-on), cash on delivery |
| Couriers | Pathao, Steadfast, RedX, Paperfly, eCourier; Sundarban by manual entry |
| Messaging | Transactional email (Brevo or SMTP), BD SMS gateway (later, for OTP), WhatsApp |
| Analytics & feeds | GA4 + GTM, Meta Pixel + Conversions API, Google Merchant Center, Search Console, Bing + IndexNow |
| Login | Phone or email + password; Google / Facebook / Apple sign-in (a phone number is still required) |

## Tooling and delivery
| Area | Technology |
|---|---|
| Monorepo | **pnpm** workspaces + **Turborepo** |
| Local services | **Docker Compose** (PostgreSQL, Redis, Meilisearch) |
| CI/CD | **GitHub Actions**: lint, typecheck, tests, build for **every client**, Lighthouse budget |
| Tests | Unit and integration tests (Medusa test utils), **Playwright** end-to-end, axe accessibility |
| Hosting | One Linux VPS per client running one Docker Compose production stack (Arvex: a Contabo VPS in Singapore, chosen 13 Dec 2026; HANDOFF). Images are multi-arch capable (amd64 + arm64). **Cloudflare** free plan in front (tunnel, Access on the admin), **R2** for media, nightly backups |
| Design | **Figma** (file `XlHxTqtXj2tf95Hhx6WPWV`), master design 283:1159; backups on GitHub Release `design-backup-2026-12` |
| Work tracking | **GitHub issues** (93 epics, 620 issues) and milestones; `docs/BACKLOG.md` |
| AI team | Claude Code agents in `.claude/agents/` (see `docs/WORKFLOW.md` §3) with ECC, claude-seo and Karpathy plugins |

## Data
- One-time import from each client's Yii/MySQL ERP. **No ERP sync**; stock comes from a go-live count.
- Fallback if the team is PHP-only (not chosen): Laravel + Bagisto.
