# ADR 0007: Search with Meilisearch, indexed from Medusa events

- **Status:** Proposed (3 Dec 2026), for owner review. Meilisearch is a HANDOFF stack decision (§2.4); this ADR covers how it is used.
- **Issues:** #160 (epic B-05), #161 index and sync, #162 autocomplete, #163 results page, #155 facet API, #310 attribute definitions, #183 listing rules, #285 (no cost fields in any index)

## Context

- Search must be typo-tolerant, find model numbers with or without separators (`IPC3612LB` = `IPC-3612LB`), rank exact model matches first and in-stock before out-of-stock, and offer facets (category, brand, spec attributes, price, availability) (#161).
- Category listing pages need the same facets (#155). They could come from Postgres or from Meilisearch.
- Customers type English, Banglish and Bangla (`ক্যামেরা`).
- The catalogue is small: about 1,232 TMEBD products, fewer for Arvex.

Facts from current docs:

- Meilisearch **v1.59.0** (30 Nov 2026) is the latest stable release.
- **Bengali has no dedicated tokenizer** in Meilisearch/charabia. Bengali text falls back to the default pipeline, which splits on whitespace and punctuation. `localizedAttributes` accepts the locale code `ben`.
- Settings we need: `filterableAttributes` (with `facetSearch` and `filter.comparison` features), `sortableAttributes`, `synonyms`, `typoTolerance` (with `disableOnAttributes` and `disableOnNumbers`), and `faceting.maxValuesPerFacet` (default 100).
- Keys: a master key (≥ 16 bytes), an admin key that never leaves the server, and a search key that is safe for the browser. Tenant tokens exist, but we don't need them.
- Minimum RAM is 256 MB.

## Options

| Option                                                                     | Verdict                                                                                             |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Postgres full-text search (`tsvector`) for search and facets               | No typo tolerance and weak facet counts, and Bangla needs custom dictionaries. Rejected for search. |
| **Meilisearch for search and for category facets, fed from Medusa events** | **Chosen**: one index serves the search page, autocomplete and category listings with facet counts. |
| Meilisearch with a hybrid (embedder) for Bangla                            | More RAM, plus an embedding model or API. Left out for now (see below).                             |

## Decision

### 1. One index per installation: `products`

One document per product (one variant per product by default, ADR 0008). Fields:

| Field                                                                                                 | Use                                                                                                                                       |
| ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `id`, `handle`                                                                                        | key, link                                                                                                                                 |
| `title_en`, `title_bn`                                                                                | searchable (`localizedAttributes`: `*_en` → `eng`, `*_bn` → `ben`)                                                                        |
| `model`, `model_compact`                                                                              | searchable; `model_compact` = model with `-`, `/` and spaces removed, so `IPC3612LB` matches                                              |
| `brand`, `brand_handle`                                                                               | searchable + filterable                                                                                                                   |
| `category_handles[]`, `category_names_en[]`, `category_names_bn[]`                                    | filterable / searchable (all ancestors, so a parent category facet works)                                                                 |
| `attrs.<key>`                                                                                         | typed attribute values from `product_attribute_value` (ADR 0008): enum values as strings, numbers as numbers (filterable with comparison) |
| `key_specs_text`                                                                                      | searchable, low rank (display specs flattened)                                                                                            |
| `price` (cash), `card_price`                                                                          | filterable (comparison) + sortable                                                                                                        |
| `stock_state`, `in_stock` (bool), `stock_rank` (0 in stock, 1 low, 2 expected, 3 out, 4 discontinued) | filterable + sortable                                                                                                                     |
| `discount_pct`, `rating`, `sales_90d`, `created_at`                                                   | sortable                                                                                                                                  |
| `thumbnail`, `call_for_price`                                                                         | display only                                                                                                                              |

**Never indexed:** cost, margin, supplier or any other role-protected field (#285).

### 2. Ranking and settings

- `searchableAttributes` in order: `model`, `model_compact`, `title_en`, `title_bn`, `brand`, `category_names_en`, `category_names_bn`, `key_specs_text`.
- `rankingRules`: `words`, `typo`, `proximity`, `attribute`, `exactness`, `stock_rank:asc`, `sort`. In-stock items win ties; out-of-stock items sit at the end but are never hidden (package-builder-spec §3, #183).
- **Amended 13 Dec 2026** (owner report: "cc" and "cct" showed CCA cables and camera stands before CCTV cameras). As built: `searchableAttributes` are `category_names_en`, `category_names_bn`, `model_number`, `model_compact`, `brand`, `title`. The category comes first, so a short query means the category ("cc" → CCTV), not a product whose model or title holds a word starting the same ("DS-1LN6UU/CCA", "CCTV camera stand"). A model number still finds its product first, because its words match that product only. `rankingRules` are `words`, `sort`, `typo`, `proximity`, `attribute`, `exactness`, `stock_rank:asc`, `quality_rank:asc`. `quality_rank` (document field: 0 with a photo and a price, +1 without a photo, +1 without a price) puts what a shopper can act on first among equals. The Store API fallback ranks its matches in the storefront with the same order (`apps/storefront/src/lib/catalog/search-rank.ts`). A settings or document change needs `search:reindex` after the deploy.
- **Amended 24 Dec 2026** (issue 1714). The product's Bangla name (metadata `title_bn`, issue 303) is in the document twice: `title_bn`, composed Unicode (NFC), is only shown; `title_bn_words`, the **last** searchable attribute, is searched. Both are absent when a product has no Bangla name. `title_bn_words` holds the name's Bangla words only: Latin words are in the English title already, and a number on its own is indexed in Bangla digits. In the same way an English term no longer has Bangla synonyms (Bangla terms keep their English ones). So nothing an English query searches is in the Bangla name, and English results do not depend on it. This is needed because Meilisearch's `attribute` rule compares a word's position whatever field it is in, also with `attributesToSearchOn`: on the TMEBD catalogue (1,229 products, 66 English queries) that option still changed the order of 9 queries, the word split of none. The storefront composes every query (NFC). Not built: `title_en` (it is `title`) and `localizedAttributes` (Meilisearch has no Bangla tokenizer). Numbers: `packages/clients/src/bangla-search.ts` holds the rules of both sides. In a query with Bangla letters the storefront writes a number before a Bangla word in Bangla digits before it asks the index, and one-way synonyms (৪ → 4; 0 to 128 and the common sizes) still find it in English titles, so "4 মেগাপিক্সেল" and "৪ মেগাপিক্সেল" are one query. Zero-width joiners are dropped on both sides. If that finds nothing, it asks once more with the text as typed, within the same time limit, so an index not yet re-indexed after the deploy still answers. A number anywhere else stays as typed, because it finds the start of a word or its unit ("ক্যামেরা 4" and "4 MP ক্যামেরা" find "4MP"). Limits: a number joined to a Bangla word ("4-মেগাপিক্সেল") is not folded; and the Store API fallback (index down) does not search Bangla names. Needs `search:reindex` after the deploy.
- `typoTolerance.disableOnAttributes: ['model_compact']` and `disableOnNumbers: true`, so `4MP` never matches `8MP`.
- `synonyms` from `clients/<id>/search/synonyms.json`, for example `cc camera` → `cctv camera`, `ক্যামেরা` → `camera`, `ডিভিআর` → `dvr`. Staff can extend them later via an admin setting (P4).
- `faceting.maxValuesPerFacet: 100`; facet search on for `brand`.

### 3. Sync from Medusa (in the worker)

```mermaid
flowchart LR
    E["Medusa events<br/>product.* · product-variant.* · price changes<br/>inventory-level.* · product-category.*<br/>brand.* · attribute.* · availability.*"] --> S[subscriber: queue handle]
    S --> B[(Redis set<br/>pending product ids)]
    B -->|every 10 s| W["workflow sync-search-products<br/>Query graph → build docs → addDocuments / deleteDocuments"]
    W --> M[(Meilisearch products)]
    J["scheduled job nightly 03:00<br/>full reindex to products_tmp + swapIndexes"] --> M
    A["settings change: attribute is_filter / category facets"] --> C["update filterableAttributes"] --> M
```

- Subscribers only record **which products changed**. A worker workflow rebuilds those documents through Medusa **Query** (product + variant + price + inventory + brand + attributes + availability links) and upserts them in batches. Deleted or unpublished products are removed.
- The same 10 s batch feeds storefront revalidation (ADR 0006), so search and pages update together.
- A nightly full reindex into a temporary index plus an atomic `swapIndexes` repairs any missed event. It is also the command used after the import (#64): `pnpm --filter backend search:reindex`.
- Medusa's own Meilisearch integration guide follows the same subscriber/workflow pattern (see ADR 0002 sources). We write our own small module because our documents join custom modules.

### 4. Who queries it

| Caller                                                              | How                                                                                                                                                                                      | Key                                                     |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Autocomplete (#162), browser                                        | `GET /api/search/suggest` on the shop's own host → storefront server → Meilisearch over the internal Docker network. The browser never talks to Meilisearch, and Caddy has no path to it | search-only key limited to index `products`, server env |
| Search results page `/search?q=` (#163), server-rendered, `noindex` | storefront server → Meilisearch over the internal Docker network                                                                                                                         | same                                                    |
| Category listing pages and facets (#155)                            | storefront server → Meilisearch with `filter: category_handles = "<handle>"`, facets from that category's `category_attribute` set                                                       | same                                                    |
| Indexer                                                             | worker → Meilisearch                                                                                                                                                                     | admin key (server only)                                 |

The master key is used only by deploy scripts to create the other keys.

Category pages read **product lists and facets from Meilisearch**, but **product details and the cart price from Medusa**. If Meilisearch is down, category pages fall back to a Medusa Store API list without facets (degraded, logged), and search shows an error state.

### 5. Bangla

- Bangla words are space-separated, so the default pipeline gives usable word matches. There is no stemming or Bangla-specific normalisation.
- Product names are mostly English model numbers, so most queries hit `model` and `title_en` anyway.
- Our mitigations are synonyms for common Bangla and Banglish terms and `title_bn` with `ben` locale.
- **Unverified:** real-world quality of Bangla queries. The localization-specialist builds a test list of 50 Bangla/Banglish queries in S2. If recall is poor, the next step is hybrid search with a multilingual embedder (a separate decision, more RAM).

## Consequences

- One search engine serves search, autocomplete and category facets, so there is no second facet implementation in Postgres.
- Search can be up to ~10 s behind admin edits, and the nightly reindex repairs drift.
- Meilisearch holds no secret data, so a leaked search key reveals only the public catalogue.
- About 512 MB of the VPS memory budget (ADR 0006).

## Left out on purpose

- Hybrid/vector search and AI embedders.
- Search analytics dashboards (P4 Insights).
- Search-as-you-type for CMS content (blog, guides).
- An admin-side Meilisearch index (the Medusa admin uses its own list endpoints; no cost fields can leak through search).
- Tenant tokens: one index, one audience.

## Sources (checked 3 Dec 2026)

| Claim                                                                                      | Source                                                                                                                         | Version / date            |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------- |
| Latest stable v1.59.0                                                                      | https://github.com/meilisearch/meilisearch/releases                                                                            | 30 Nov 2026               |
| Language support; Bengali not listed                                                       | https://www.meilisearch.com/docs/learn/resources/language, https://github.com/meilisearch/charabia                             | v1.59 docs, charabia main |
| `localizedAttributes`, `filterableAttributes` features, synonyms, typo tolerance, faceting | https://www.meilisearch.com/docs/reference/api/settings                                                                        | v1.59 docs                |
| Keys and their exposure                                                                    | https://www.meilisearch.com/docs/learn/security/basic_security                                                                 | v1.59 docs                |
| Minimum RAM 256 MB; dataset should fit in RAM                                              | https://www.meilisearch.com/docs/resources/self_hosting/overview, https://www.meilisearch.com/docs/resources/internals/storage | v1.59 docs                |
| Medusa Meilisearch integration guide                                                       | see ADR 0002 sources                                                                                                           |                           |
