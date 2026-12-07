# @technova/ui

Shared React components for the storefront (and later the B · Modern admin), built from the Figma Design System page (47:19608) and its use on the master design (283:1159). Styles come only from `@technova/tokens`: no hex, no arbitrary Tailwind values (`pnpm lint` enforces it).

## Use in the storefront

- The package exports TypeScript source. Add it to `transpilePackages` in `next.config` and let Tailwind scan it:
  ```css
  @import "tailwindcss";
  @import "@technova/tokens/tailwind.css";
  @source "../../../packages/ui/src";
  ```
- Components are server-component friendly. Only files marked `"use client"` ship JS (today: `QuantityStepper`).
- All visible text comes from props, so EN and বাংলা strings live in the app. Bangla and ৳ render in Hind Siliguri through the token font stack.

| Export                                                                | Figma                               | Notes                                                                                                                                                       |
| --------------------------------------------------------------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Button`, `ButtonLink`, `IconButton`, `buttonClasses`                 | Button 2:234                        | `variant`: primary, accent (buy / commit only, G1), secondary, ghost. `size`: md 40 px (44 px touch target below md), lg 48 px. `loading` sets `aria-busy`. |
| Icons `@technova/ui/icons` (`IconSearch`, `IconCart`, …, `iconNames`) | Icons 2:34, 71 icons                | 24 px grid, `currentColor`, `size` 16/18/20/24. Decorative unless `title` is set. One export per icon.                                                      |
| `Input`, `Select`, `Checkbox`, `Radio`, `Toggle`                      | 47:19492, 3:316, 47:19585, 47:19578 | Native controls. Label, helper and error are linked by `aria-describedby`; the error has `role="alert"`. `Input` takes `prefix` (e.g. `+880`).              |
| `QuantityStepper` (client)                                            | 47:19565                            | `min`/`max` (pass stock), arrow keys, Home/End, `aria-live`. `name` renders a hidden input.                                                                 |
| `Badge`                                                               | 2:243                               | discount, new, info, accent                                                                                                                                 |
| `Logo`                                                                | 17:5188                             | `logo={{ light, dark }}` from `clients/<id>/` (never hard-coded here); `name` = business name from settings (alt text).                                     |

### Commerce

| Export                                                       | Figma                    | Notes                                                                                                                                                                                                                                                                          |
| ------------------------------------------------------------ | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Price`, `PriceBlock`, `formatPrice` (`@technova/ui/format`) | card 2:244, PDP 198:3333 | ৳ with Latin digits and lakh grouping on both locales. `PriceBlock` shows the cash/online price and the card (regular) price; the card price is display-only until online payments launch.                                                                                     |
| `StockBadge`                                                 | S-01 235:9416            | `state`: `in_stock`, `low_stock` (with `qty`), `out_of_stock`. No "Expected" at launch. Pass translated text as children.                                                                                                                                                      |
| `Rating`                                                     | none (issue 1074)        | Read-only stars, 0 to 5 in half steps, `rating` token. `size`: sm, md, lg. `showValue` (on by default: the stars alone are below 3:1) shows "4.5", `count` shows "(12)". One `role="img"`; `label` is required and carries the whole message. No input: reviews are issue 190. |
| `ProductCard`, `ProductCardSkeleton`                         | 2:244, 47:19601          | One link target (stretched title link) plus separate `action` / `secondaryActions` slots. Out of stock: muted price and image, no discount badge or former price. `image` takes `{ src, alt }` or a node (next/image). `emi` only when the EMI flag is on.                     |
| `SectionTitle`, `CategoryTile`                               | 3:323, 3:317             | Heading with "View all" link; category link tile with icon, name and count.                                                                                                                                                                                                    |

### Navigation

| Export                                      | Figma    | Notes                                                                                                                                                               |
| ------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Breadcrumb`                                | 3:291    | `nav` > `ol`, last item `aria-current="page"`. The app renders the BreadcrumbList JSON-LD from the same items.                                                      |
| `Pagination`, `pageHref`, `paginationRange` | 47:19538 | Crawlable `<a href>` links: page 1 is the bare path (self-canonical), others `?page=n`, other query params kept. `rel` prev/next, `aria-current`. Server component. |
| `Tabs` (client)                             | 47:19537 | WAI-ARIA tabs (Underline, Pill): one tab stop, arrows, Home/End. Every panel stays in the HTML (`hidden`), so it is indexed.                                        |

**No English defaults:** every visible string is a required prop (`StockBadge` children, `stockLabel`, `cashLabel`/`cardLabel`, `compareAtLabel` whenever `compareAt` is set, stepper button labels), so nothing ships untranslated on `/bn`.

## Commands

```
pnpm --filter @technova/tokens build   # all themes (no CLIENT) for Storybook
pnpm --filter @technova/ui test        # Vitest + Testing Library + axe
pnpm --filter @technova/ui storybook   # theme, appearance and EN/বাংলা toolbar; viewports 390/834/1440
pnpm --filter @technova/ui icons       # regenerate icon components from src/icons/icons.json
```

Re-exporting icons from Figma: run `scripts/export-icons.figma.js` with `use_figma` (two slices), merge the outputs, then `node scripts/icons-from-figma.ts <merged.json>` and `pnpm icons`.
