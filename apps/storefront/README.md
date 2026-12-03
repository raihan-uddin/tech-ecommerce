# apps/storefront

Next.js 16 (App Router, Cache Components off: ADR 0003/0006) + Tailwind v4 + `@technova/tokens`. Payload CMS mounts here later (#577). Pages are built from Figma 283:1159 (desktop) and 283:1160 / 47:19611 (mobile).

## Run

```bash
cp apps/storefront/.env.example apps/storefront/.env.local   # set MEDUSA_PUBLISHABLE_KEY
CLIENT=tmebd pnpm dev        # or: pnpm --filter @technova/storefront dev
CLIENT=arvex pnpm build
```

`next start` also reads `next.config.ts`, so `CLIENT` must be set at runtime too (the client's image sets it).

Without a reachable Medusa the home page shows a "temporarily unavailable" note and renders per request (it is not cached in that state).

## Layout

| Path                     | What                                                                                                                                                                                   |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/lib/site.ts`        | Public client config, inlined at build from `clients/<CLIENT>/client.json` (no contact details: those come from admin settings)                                                        |
| `src/lib/data/*`         | The only place that talks to Medusa (JS SDK, BD/BDT region, cache tags `product:`, `category:`, `listing`, `settings`). 404 → `null` → `notFound()`; outage → `MedusaUnavailableError` |
| `src/app/api/revalidate` | `POST` with `x-revalidate-timestamp` + `x-revalidate-signature: sha256=HMAC(REVALIDATE_SECRET, "<ts>.<body>")`, body `{"tags": [...]}`; returns the product URLs to purge              |
| `src/i18n/*`             | next-intl: English at `/`, Bangla at `/bn`, locale from the path only; `getAlternates()` / `pageAlternates()` for canonical + hreflang                                                 |
| `messages/{en,bn}.json`  | UI strings. Keys are typed (`pnpm typecheck` fails on unknown keys); `test/messages.test.ts` fails on missing/extra/empty keys                                                         |
| `@technova/ui/format`    | `formatPrice` (৳1,25,000, Latin digits on both locales), `formatDate`                                                                                                                  |

Theme: `<html data-theme>` = `client.json` `theme.preset`; only that theme's CSS is bundled (`client-theme.css` alias in `next.config.ts`). Fonts come from `@technova/tokens/fonts.css` (Inter; Hind Siliguri for বাংলা and ৳).
