# Backlog drafting brief (shared by all 4 drafting agents)

Goal: draft the COMPLETE GitHub backlog for this project as epics with sub-issues, with full detail. You only DRAFT JSON. Do NOT create GitHub issues, write code, commit, or edit any Figma or repo file.

Repo: /Users/raihanuddin/PycharmProjects/tech-ecommerce. Read first: docs/HANDOFF.md and docs/WORKFLOW.md (architecture, repo layout, roles, issue rules). Then the specs for your area in docs/.

KEY DECISION: at launch the admin is **Medusa's ready-made admin + Medusa admin extensions** (UI routes/widgets in apps/backend/src/admin) for what it lacks. Content is edited in Payload's admin. The custom Next.js admin from Figma 142:2 "B · Modern" is built AFTER launch (milestone "P4 · Admin growth"), replacing Medusa admin screen by screen.

Figma file key: XlHxTqtXj2tf95Hhx6WPWV. Load the Figma tools with ToolSearch `select:mcp__plugin_figma_figma__create_session,mcp__plugin_figma_figma__get_metadata,mcp__plugin_figma_figma__get_screenshot`. Call create_session (fileKey + short task) first and pass its sessionId afterwards. Use get_metadata on page/section nodes to list frames (names + ids); go one level deeper into sections if needed. Outputs can be large: work section by section. READ ONLY. Link format: https://www.figma.com/design/XlHxTqtXj2tf95Hhx6WPWV/?node-id=<id with - instead of :>. If Figma fails, use the screen lists in the docs and say so in your report.

## Output
Write ONE file at the path given in your prompt, valid JSON (check it with `python3 -m json.tool <file>`):
```json
{
  "area": "B",
  "epics": [
    {
      "id": "B-01",
      "title": "Product page (PDP)",
      "milestone": "S3 · Product page & stock states",
      "labels": ["type:epic", "area:storefront", "priority:p0"],
      "depends_on": ["A-03"],
      "body": "markdown",
      "subs": [
        { "title": "PDP: gallery with zoom and video", "milestone": "S3 · Product page & stock states",
          "labels": ["type:feature", "area:storefront", "priority:p0"], "body": "markdown" }
      ]
    }
  ],
  "left_to_others": ["things you saw that belong to another area, and which area"],
  "open_questions": ["anything needing the owner's decision"]
}
```
Titles: short and specific, prefixed by the feature ("PDP: …", "Admin Orders: …"). No numbers in titles.

## Body template (epics and subs)
```
## Summary
one or two sentences
## Figma
- [Frame name](link) (node id): desktop + mobile frames
## Spec
- docs/<file>.md §x
## Details
concrete fields, states, rules, edge cases, API endpoints/modules, data
## Acceptance criteria
- [ ] testable item
## Dependencies
- epic ids / other issues
## Out of scope
- …
```
Epic bodies summarise the goal and what "done" means for the whole feature; subs carry the detail. A sub must be closable by ONE PR (split bigger ones). Vertical slices: a feature's backend (Medusa module/API/tests), storefront and admin parts are subs of the SAME epic unless the boundaries below say otherwise. Include tests, mobile, EN/বাংলা, accessibility and SEO details where relevant. Be exhaustive: every screen, state, setting and rule in the specs/Figma should land in some sub. Don't invent features not in Figma/specs/HANDOFF; if something seems missing, put it in open_questions.

## Milestones (use EXACTLY these names)
- S0 · Foundation
- S1 · Catalogue import & Home
- S2 · Category, filters & search
- S3 · Product page & stock states
- S4 · Cart, checkout & accounts
- S5 · Payments, couriers & orders
- S6 · Theme & Layout
- S7 · CMS, content & Bangla
- S8 · Hardening & launch
- P2 · CCTV Package Builder
- P3 · Security, Network & PC builders
- P4 · Admin growth
- Arvex rollout

## Labels (use only these)
type:epic, type:feature, type:chore, type:client-input, type:research, area:storefront, area:admin, area:backend, area:cms, area:infra, area:data, area:seo, area:integration, area:design, area:builder, priority:p0 (needed for launch), priority:p1 (launch nice-to-have), priority:p2 (later), platform:mobile, client:tmebd, client:arvex, phase:post-launch

## Area boundaries (stay in yours; list the rest in left_to_others)
- **A: Foundation, data and ops.** Monorepo, docker services, CI/CD, environments, staging/prod VPS, Cloudflare, R2, backups, monitoring/logging, security baseline, packages/tokens (from Figma variables) + packages/ui base components (from Design System 47:19608), i18n framework. Data: ERP import into Medusa, data cleanup, ~850 unresearched products (data/tmebd/RESEARCH_BRIEF.md), attribute sheet, photos, stock count. Client inputs and accounts (type:client-input). Launch checklist and go-live. Arvex rollout. Ids A-xx.
- **B: Storefront.** Every customer-facing page in 283:1159 (desktop) + 283:1160 (mobile/tablet), plus the backend those pages need: header/footer/nav/mega-menu, home (hero A/B/C + dynamic), category, filters, search (Meilisearch), PDP, stock states (notify me, request product, similar items), compare, wishlist, cart, checkout UI, accounts (register/login, phone-unique, social login, forgot password), customer dashboard/orders, public order tracking page, reviews/Q&A, brand pages, static/legal page templates, 404/500, and technical SEO per page type (docs/technical-seo-spec.md: URLs, schema, sitemaps, canonical, filter indexing). Ids B-xx.
- **C: Admin.** (a) LAUNCH: configure and extend **Medusa admin** for everything staff need to run the shop: roles/permissions (staff never see cost price), audit log, catalogue, categories & filter attributes (indexable filter whitelist), inventory/showroom locations, orders, customers, returns/RMA if in scope, reviews moderation, Demand (B16 notify/request list), Home hero (B17), installation bands, Theme & Layout end-to-end (admin switch + storefront applying presets/tokens/feature flags), settings (legal ids, templates). (b) POST-LAUNCH, milestone "P4 · Admin growth": the custom B · Modern admin app from Figma 142:2, one epic per area with subs per screen (B01–B17; A01–A20 as module reference), plus promotions engine, automations/Copilot, purchasing/POS, insights, owner mobile app (B12). NOT C: payments (B13), shipments/couriers (B14), builder rules (B15), integrations hub (B07), SEO center (A09), content: those are D. Ids C-xx.
- **D: Integrations, content, SEO ops, builders.** Payment gateways (bKash, Nagad, SSLCOMMERZ, COD, EMI add-on) incl. admin settings + checkout payment-step logic; couriers (Pathao, Steadfast, RedX, Paperfly, eCourier, Sundarban manual) incl. admin settings, webhooks, tracking data feed; SMS/OTP (later), email; integrations hub (B07) and connectors; analytics (GA4, Meta Pixel/CAPI, Merchant Center, Search Console, Bing/IndexNow); Payload CMS (pages, blog, FAQ, menus, EN/বাংলা, /bn routing); SEO center (A09); off-site/launch SEO (docs/seo-research.md); Package Builder, all phases (Figma 283:1161, docs/package-builder-spec.md, B15 rules). At launch admin parts are Medusa admin extensions or Payload; B · Modern versions go to P4. Ids D-xx.
