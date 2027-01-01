# Design system specification

**Status:** draft for review, 3 Dec 2026. Source: Figma `XlHxTqtXj2tf95Hhx6WPWV`, read only.
**Covers issues:** A-06 tokens (#37–#42), A-07 UI kit (#43, #44), C-14 Theme & Layout (#353).

This is the spec `packages/tokens` and `packages/ui` follow. Every number here was read from Figma by script; nothing is copied by eye.

| Source | What it holds |
|---|---|
| `packages/tokens/figma/variables.json` | Verbatim export of every variable, mode, alias and text style (hash-verified) |
| `packages/tokens/figma/export-variables.js` | The read-only `use_figma` script that produces it |
| `packages/tokens/figma/save-export.mjs` | Saves a raw export and checks its hash; `--check` re-verifies the committed file |
| `packages/tokens/figma/contrast-report.mjs` | WCAG report for every theme × appearance (section 8) |

**Re-running the export:** run `export-variables.js` through `use_figma` (or a dev plugin), save the raw return to a file, then `node packages/tokens/figma/save-export.mjs <file>`. On an unchanged Figma file the result is byte-identical (sorted, no timestamps). Current hash: `a18d7d8f`.

---

## 1. What Figma contains

| Item | Count | Notes |
|---|---|---|
| Variable collections | **2** | `Theme Colors` (10 modes, 50 variables), `Appearance` (Light/Dark, 13 variables) |
| Variables | **63** | All `COLOR`. No number, string, spacing, radius or font variables |
| Text styles | **11** | All Inter; none bound to variables |
| Effect styles | **0** | Shadows are typed on each layer (section 5.3) |
| Paint / grid styles | **0 / 0** | |
| Components on 47:19608 | **105** | 70 icons, 27 UI components (13 with variants), 4 logo sets + 4 app-icon/avatar components |

### 1.1 How the two collections fit together

```
Theme Colors (mode = palette)                Appearance (mode = Light / Dark)
  brand/primary        = raw hex per palette
  surface/card  ──alias──▶ appearance/surface/card ──Light──▶ _light/surface/card (Theme Colors, raw hex)
                                                  └─Dark───▶ _dark/surface/card  (Theme Colors, raw hex)
```

- 24 semantic variables in `Theme Colors` are what designers apply (`brand/*`, `surface/*`, `text/*`, `border/*`, `status/*`).
- 13 of them alias into `Appearance`, which aliases back into the `_light/*` or `_dark/*` helpers in `Theme Colors`. So a dark value can still differ per palette (e.g. `_dark/brand/primary-text`). The other 26 variables in `Theme Colors` are those helpers.
- 11 are raw per palette and **do not change in dark mode**: `brand/primary`, `brand/primary-dark`, `brand/accent`, `brand/highlight`, `brand/on-primary`, `brand/on-accent`, `brand/on-highlight`, `text/inverse`, `status/success|warning|danger`.

### 1.2 Variable list

| Group | Variables | Changes with appearance? |
|---|---|---|
| brand | primary, primary-dark, primary-soft, primary-text, on-primary, accent, accent-soft, accent-text, on-accent, highlight, on-highlight | only `primary-soft`, `primary-text`, `accent-soft`, `accent-text` |
| surface | page, card, dark, dark-2 | all four |
| text | primary, secondary, muted, inverse | all but `inverse` |
| border | default, strong | both |
| status | success, warning, danger | none |

---

## 2. Palettes and client mapping

The mode names name the clients, and the pages set them explicitly, so the mapping is **certain**:

- 283:1159 (TMEBD desktop) and 283:1160 (TMEBD mobile/tablet) set `Theme Colors = Client · The Mihan Engineer’s` on the page and on all 72 + 10 frames.
- 271:2 (Arvex desktop) sets `Theme Colors = Client · Arvex Technologies` on the page and on 65 frames.
- The logo components agree: Mihan Logo (61:1052) uses `#1769E0` + `#2B2F36` (= TMEBD `brand/primary` + `brand/primary-dark`); Arvex Logo (61:1545) uses `#1F4FE0` + `#0B1530` (= Arvex `brand/primary` + `brand/accent`/`primary-dark`).

| Mode id | Figma mode name | Proposed theme id | Who |
|---|---|---|---|
| 56:0 | Client · The Mihan Engineer’s | `tmebd` | **TMEBD (launch)** |
| 77:0 | Mihan · Option 2 · Blue + Amber | `tmebd-opt2` | TMEBD alternative |
| 77:1 | Mihan · Option 3 · Navy + Green | `tmebd-opt3` | TMEBD alternative |
| 56:1 | Client · Arvex Technologies | `arvex` | **Arvex** |
| 77:2 | Arvex · Option 2 · Navy + Amber | `arvex-opt2` | Arvex alternative |
| 2:0 (default) | Theme 1 · Blue + Orange | `blue-orange` | Template / demo |
| 17:0 | Theme 2 · Emerald + Amber | `emerald-amber` | Template (showcase 46:24194) |
| 17:1 | Theme 3 · Crimson + Sky | `crimson-sky` | Template (46:24591) |
| 17:2 | Theme 4 · Yellow + Black | `yellow-black` | Template (46:24988) |
| 17:3 | Theme 5 · Violet + Pink | `violet-pink` | Template (46:25385) |

Ids follow `clients/<id>` (`tmebd`), not the "mihan" used in #38. There is no "Arvex Option 3", although #37/#38 expect one.

### 2.1 Light values per palette (raw `brand/*`)

| Theme | primary | primary-dark | primary-text | primary-soft | accent | accent-text | accent-soft | highlight | on-primary | on-accent | on-highlight |
|---|---|---|---|---|---|---|---|---|---|---|---|
| **tmebd** | #1769E0 | #2B2F36 | #1462C9 | #DCEBFC | #374151 | #374151 | #E5E7EB | #4FA3FF | #FFFFFF | #FFFFFF | #0F172A |
| tmebd-opt2 | #1769E0 | #0F2F5C | #1462C9 | #DCEBFC | #F59E0B | #B45309 | #FEF3C7 | #FBBF24 | #FFFFFF | #1F2937 | #1F2937 |
| tmebd-opt3 | #1769E0 | #0B1F3A | #1462C9 | #DCEBFC | #047857 | #047857 | #D1FAE5 | #34D399 | #FFFFFF | #FFFFFF | #0B1F3A |
| **arvex** | #1F4FE0 | #0B1530 | #1C44C9 | #E3EAFF | #0B1530 | #0B1530 | #E6E9F2 | #5B8CFF | #FFFFFF | #FFFFFF | #0B1530 |
| arvex-opt2 | #1F4FE0 | #0B1530 | #1C44C9 | #E3EAFF | #F59E0B | #B45309 | #FEF3C7 | #FBBF24 | #FFFFFF | #0B1530 | #0B1530 |
| blue-orange | #1D4ED8 | #1E3A8A | #1D4ED8 | #DBEAFE | #C2410C | #C2410C | #FFEDD5 | #F97316 | #FFFFFF | #FFFFFF | #111827 |
| emerald-amber | #047857 | #064E3B | #047857 | #D1FAE5 | #F59E0B | #B45309 | #FEF3C7 | #F59E0B | #FFFFFF | #1F2937 | #1F2937 |
| crimson-sky | #BE123C | #881337 | #BE123C | #FFE4E6 | #0369A1 | #0369A1 | #E0F2FE | #38BDF8 | #FFFFFF | #FFFFFF | #0F172A |
| yellow-black | #FACC15 | #111827 | #A16207 | #FEF9C3 | #111827 | #111827 | #E5E7EB | #FACC15 | #111827 | #FFFFFF | #111827 |
| violet-pink | #6D28D9 | #4C1D95 | #6D28D9 | #EDE9FE | #DB2777 | #BE185D | #FCE7F3 | #F472B6 | #FFFFFF | #FFFFFF | #1F2937 |

Shared by every palette (light → dark): `surface/page` #F3F5F9 → #0B0F1A, `surface/card` #FFFFFF → #131A2A, `surface/dark` #0B1220 → #070B14, `surface/dark-2` #111A2E → #0E1424, `text/primary` #0F172A → #F1F5F9, `text/secondary` #475569 → #CBD5E1, `text/muted` #64748B → #94A3B8, `text/inverse` #FFFFFF (both), `border/default` #E2E8F0 → #243049, `border/strong` #CBD5E1 → #334155, `status/success` #16A34A, `status/warning` #F59E0B, `status/danger` #DC2626 (both).

Dark-only brand values (`_dark/brand/*`) for the two clients: tmebd primary-text #4587E6, primary-soft #142D56, accent-text #4587E6, accent-soft #1C2333; arvex primary-text #5E80E9, primary-soft #162756, accent-text #5E80E9, accent-soft #11192B. Full table: `variables.json`.

**Note on the TMEBD accent.** TMEBD's `brand/accent` is charcoal #374151, so under rule G1 ("accent = buy/commit") its Buy Now buttons are dark grey, not blue. That is how 283:1159 is drawn. In dark mode `accent-text` turns blue (#4587E6), so accent text changes hue between light and dark. The same happens for Arvex (navy → blue).

---

## 3. Semantic tokens (code)

Code uses the Figma semantic names, with a `color-` prefix. Light/dark comes from the build, so components never mention appearance.

| Code token (CSS var) | Figma variable | Used for (from components and 283:1159) |
|---|---|---|
| `--color-brand-primary` | brand/primary | Primary button fill, focus border, active pagination, selected states |
| `--color-brand-primary-dark` | brand/primary-dark | Header top bar / dark header background |
| `--color-brand-primary-soft` | brand/primary-soft | Info badge, category tile icon circle, selected chip |
| `--color-brand-primary-text` | brand/primary-text | Links, Ghost button, Info badge text |
| `--color-brand-on-primary` | brand/on-primary | Text/icons on primary |
| `--color-brand-accent` | brand/accent | **Buy / commit** buttons only (G1) |
| `--color-brand-accent-soft` | brand/accent-soft | Accent badge background |
| `--color-brand-accent-text` | brand/accent-text | **Product price**, accent badge text |
| `--color-brand-on-accent` | brand/on-accent | Text on accent |
| `--color-brand-highlight` | brand/highlight | CTA/badge on the dark header bar (cart count) |
| `--color-brand-on-highlight` | brand/on-highlight | Text on highlight |
| `--color-surface-page` | surface/page | Page background, disabled input fill |
| `--color-surface-card` | surface/card | Cards, inputs, modals, secondary button |
| `--color-surface-dark` | surface/dark | Footer, tooltip |
| `--color-surface-dark-2` | surface/dark-2 | Footer bottom row |
| `--color-text-primary` | text/primary | Body text, headings |
| `--color-text-secondary` | text/secondary | Specs, breadcrumb links, rating count |
| `--color-text-muted` | text/muted | Captions, helper text, EMI line, placeholders |
| `--color-text-inverse` | text/inverse | Text on dark surfaces and on status fills |
| `--color-border-default` | border/default | Card borders, dividers |
| `--color-border-strong` | border/strong | Input, secondary button, stepper borders |
| `--color-status-success` | status/success | "New" badge, in-stock dot, success alert |
| `--color-status-warning` | status/warning | Rating stars, low stock / expected, warning alert |
| `--color-status-danger` | status/danger | Discount badge, out of stock, errors |

### 3.1 Stock states (from S-01, 235:9416)

There is no stock component in Figma; the state is a 12px line inside the product card. Code needs a `StockStatus` component with these tokens:

| State | Rule (HANDOFF §2.6) | Text | Colour token |
|---|---|---|---|
| In stock | 4+ | "● In stock · official warranty" | status/success (fails AA, see 8) |
| Low stock | 1–3 left | "● Only 2 left — order soon" | status/warning (fails AA) |
| Expected | 0 + open PO | "● Out of stock · expected ~12 Dec" | status/warning (fails AA) |
| Out of stock | 0, no PO | "● Out of stock" + **Notify me** (Secondary button) | status/danger |

### 3.2 Tokens the code needs that Figma lacks

Proposed (derived values; owner/designer to confirm, then add to Figma so the export carries them):

| Token | Light | Dark | Why |
|---|---|---|---|
| `--color-status-success-text` | #15803D | #4ADE80 | AA-safe stock/success text; #15803D is already used raw 7× on 283:1159 |
| `--color-status-warning-text` | #B45309 | #FBBF24 | AA-safe low-stock / expected text |
| `--color-status-danger-text` | #DC2626 | #F87171 | danger text on dark cards fails today |
| `--color-status-{success,warning,danger}-soft` | status @10% | status @16% | alert/badge tints, now done with layer opacity |
| `--color-status-info` | = brand/primary | = brand/primary | Alert "Info" uses brand/primary |
| `--color-overlay` | #050B1A @55% | same | modal/drawer scrim (raw today) |
| `--color-focus-ring` | brand/primary @18% | same | Input focus ring is hard-coded `#1D4ED8` (Theme 1 blue) |
| `--color-rating` | = status/warning | same | stars |
| `--color-focus-ring-inverse` | = text/inverse | same | focus ring on dark surfaces (footer, compare tray, header bar, hero): the brand ring is ~2.4:1 there (issue 1494). Put the `focus-inverse` utility on the dark container. |

---

## 4. Typography

### 4.1 Families

| Role | Family | Weights seen | Notes |
|---|---|---|---|
| Latin UI and body | **Inter** | 400, 500, 600, 700, 800 (900 once, footer payment mark) | All 11 text styles |
| Bangla text and **৳** | **Hind Siliguri** | 400, 600, 700 | Used directly, no text style |
| Theme display font (G6) | Poppins (TMEBD) / Montserrat (Arvex) | – | **Not in Figma**: no style or node on 283:1159 uses them. Ship `--font-display` = Inter until the designer adds them |

**Font stack rule:** `--font-sans: "Inter", "Hind Siliguri", system-ui, sans-serif`. Inter has no Bengali glyphs, so ৳ (U+09F3) and every Bangla character fall through to Hind Siliguri with no extra markup. Declare Hind Siliguri's `@font-face` with `unicode-range: U+0964-0965, U+0980-09FE, U+200C-200D, U+25CC` so English pages never download it unless a ৳ is on the page (it always is, on product pages: budget it). Use `font-display: swap`; subset Inter to Latin.

### 4.2 Scale (text styles)

| Token | Figma style | Family / weight | Size / line height | Letter spacing |
|---|---|---|---|---|
| `display` | Display | Inter 700 | 40 / 48 | 0 |
| `h1` | H1 | Inter 700 | 32 / 40 | 0 |
| `h2` | H2 | Inter 700 | 24 / 32 | 0 |
| `h3` | H3 | Inter 600 | 18 / 26 | 0 |
| `price` | Price | Inter 700 | 18 / 24 | 0 |
| `body-lg` | Body/Large | Inter 400 | 16 / 24 | 0 |
| `body` | Body | Inter 400 | 14 / 20 | 0 |
| `body-medium` | Body/Medium | Inter 500 | 14 / 20 | 0 |
| `body-semibold` | Body/Semibold | Inter 600 | 14 / 20 | 0 |
| `caption` | Caption | Inter 400 | 12 / 16 | 0 |
| `caption-semibold` | Caption/Semibold | Inter 600 | 12 / 16 | 0 |

On 283:1159, 1,842 text layers outside instances use a style and at least 1,345 are detached. The common detached sizes are **13** (≈200), **15** (≈80), **11** (30), **20** (≈40), **22** (10) and 24/800 (logo wordmarks). Proposal: add `body-sm` 13/18 (mobile minimum, G8) and `h4` 20/28; map 15 → body-lg, 22 → h2; **11px is below the G8 minimum (12) and must not ship.**

### 4.3 Bangla rules

1. Bangla text and the ৳ sign always render in Hind Siliguri (the font stack does this; never put ৳ in a Latin-only font).
2. Line height: Figma uses the Latin values (14/20, 12/16) for Bangla. Hind Siliguri's tall vowel signs and conjuncts clip at that ratio, so in code `:lang(bn)` raises line height to **1.6** for body (14 → 22.4) and **1.5** for captions (12 → 18); headings keep their value + 4px. Confirm against B01–B03 screenshots during the UI kit work.
3. Size: Bangla reads smaller than Inter at the same px; keep ≥14px for body and ≥13px for captions in `/bn`.
4. Conjuncts: never set `letter-spacing` on Bangla (breaks conjuncts), never use `text-transform`, keep `font-feature-settings` default (needs `akhn`, `blwf`, `pres`, `abvs`, `blws`), and do not split strings between a consonant and its ্ (hasanta) or around ZWJ/ZWNJ (U+200C/U+200D, keep them in the subset).
5. Numbers in `/bn`: Bengali digits (০–৯) are the localization specialist's call; the font supports both.

---

## 5. Spacing, radius, shadows

Figma has **no variables or styles** for any of these. Values below come from histograms of every auto-layout frame, radius and effect on 283:1159 (31,563 nodes) and the components on 47:19608.

### 5.1 Spacing (4px base, Tailwind-compatible)

| Token | px | Uses on 283:1159 (gap + padding) |
|---|---|---|
| `0.5` | 2 | 134 |
| `1` | 4 | 152 |
| `1.5` | 6 | 1,043 |
| `2` | 8 | 994 |
| `2.5` | 10 | 1,169 |
| `3` | 12 | 1,287 |
| `3.5` | 14 | 1,446 |
| `4` | 16 | 1,022 |
| `5` | 20 | 729 |
| `6` | 24 | 663 |
| `7` | 28 | 76 |
| `8` | 32 | 95 |
| `10` | 40 | 51 |
| `12` | 48 | 43 (also the vertical gap between home sections) |
| `16` | 64 | 35 |
| `20` | 80 | 23 |
| `30` | 120 | 112 (desktop page gutter) |

Off-scale values in Figma: **7** (318, header top bar), **18** (432), **11** (128), **22** (72), **3** (86), **5** (18). Map 7 → 8, 18 → 16 or 20, 11 → 12, 22 → 24, 3 → 4, 5 → 4 unless the designer says otherwise.

### 5.2 Radius

| Token | px | Used by | Count |
|---|---|---|---|
| `radius-xs` | 4 | Badge, checkbox | 78 |
| `radius-sm` | 6 | Header search parts, small chips | 148 |
| `radius-md` | 8 | Button, input, pagination, stepper, tooltip | 427 |
| `radius-lg` | 10 | Alert, header search, mobile header | 148 |
| `radius-xl` | 12 | **Card** (product, category tile), sections | 445 |
| `radius-2xl` | 16 | Modal | 136 |
| `radius-3xl` | 20 | Pills, hero blocks | 202 |
| `radius-full` | 9999 | Avatars, dots, toggles (Figma uses 999) | 145 |

Off-scale: 14 (93), 3 (39), 18, 24, 28, 30, 2, 17. `--radius-card` is a component token (default 12) because Theme & Layout (#353) lets a client change corner radius.

### 5.3 Shadows

| Token | Value | Source |
|---|---|---|
| `shadow-card` | 0 2px 8px rgb(15 23 41 / 0.05) | Product card; 108 uses |
| `shadow-dropdown` | 0 8px 24px rgb(15 23 41 / 0.06) | Menus, 5 uses |
| `shadow-sticky` | 0 4px 16px rgb(0 0 0 / 0.18) | Compact sticky header 125:63310 |
| `shadow-overlay` | 0 16px 40px rgb(15 23 41 / 0.20) | Modal 47:19590 (page uses 0.18 / 0.20 / 0.22 variants) |
| `shadow-focus` | 0 0 0 3px var(--color-focus-ring) | Input focus (Figma: 3px #1D4ED8 @18%, and 4px #1769E0 @16% on the page) |
| `shadow-pressed` | inset 0 2px 4px rgb(0 0 0 / 0.22) | Button pressed state |
| `blur-backdrop` | backdrop-filter: blur(24px) | Glass panels on hero / drawer, 8 uses |

The shadow colour #0F1729 is one step off `text/primary` #0F172A; use `text/primary` in code.

---

## 6. Breakpoints, layout and grid

| Frame | Width | Page gutter | Content width | Source |
|---|---|---|---|---|
| Mobile | 390 | 16 | 358 | TM-01 198:10554, Header / Mobile 27:14551 |
| Tablet | 834 | 32 | 770 | TT-01..05 255:32786…, Header / Tablet 40:15897 |
| Desktop | 1440 | 120 | **1200** | T-01 198:4 "Body" frame, all headers/footers |

Proposed Tailwind `screens`: `md: 768px` (tablet layout, 32 gutter), `lg: 1024px` (desktop layout), `xl: 1280px` (container fixed at 1200, centred). Below 768 is the mobile layout with 16 gutter. The design frames are the checkpoints QA compares against (390 / 834 / 1440).

**Desktop grid:** 1200 container; product grid = **5 columns × 232px, 10px gap** (198:230, wrap); product rail = 5 × 222 with 10 gap inside 1148 (198:167). Vertical gap between home sections = 48. There are **no layout grids** on any frame, so code uses CSS grid: `grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 10px` at `xl`. Mobile and tablet column counts are not specified by a grid either; take them from TM-02 / TT-02 when building the category page.

---

## 7. Component inventory

Instances counted on 283:1159 (4,007 instances, of which 3,183 icons). **S1** = needed for slice S1 (catalogue import & home).

| Component | Node | Variants / props | Uses on 283:1159 | S1 |
|---|---|---|---|---|
| Header / Desktop v2 | 45:16722 | – | 58 | **S1** |
| Header / Desktop v2 · Compact (sticky) | 125:63310 | – | 0 (drawn on F-03b) | **S1** |
| Header / Desktop v1 (alternative) | 3:10 | – | 0 (Variations V1) | later (C-14) |
| Header / Tablet | 40:15897 | – | 0 on desktop page | **S1** |
| Header / Mobile | 27:14551 | – | 0 on desktop page | **S1** |
| Header / Checkout (minimal) | 133:20694 | – | 1 | S4 |
| Bottom Nav / Mobile | 27:14730 | Active: Home, Categories, PC Builder, Cart, Account | – | **S1** |
| Footer / Desktop | 3:153 | – | 51 | **S1** |
| Logo | 17:5188 | 34 variants | 114 | **S1** |
| Mihan Logo / Arvex Logo | 61:1052 / 61:1545 | 47 / 28 variants (layout, tagline, colour) | via Logo | **S1** (assets) |
| App icon / social avatar | 59:810, 59:830, 59:1048, 59:1056 | – | – | S1 (favicon) |
| Button | 2:234 | Variant: Primary, Accent, Secondary, Ghost · Size: md (40), lg (48) · State: Default, Hover, Pressed, Disabled, Loading | 267 | **S1** |
| Input | 47:19492 | State: Default, Focus, Error, Disabled, Filled · Label, Value | 44 | **S1** (search) |
| Checkbox | 3:316 | State: Off, On | 123 | **S1** (filters) |
| Radio | 47:19585 | Selected: true/false | 0 | S2 |
| Toggle | 47:19578 | On: true/false | 0 | S2 |
| Badge | 2:243 | Type: Discount, New, Info, Accent | 10 (+ inside cards) | **S1** |
| Product Card | 2:244 | Name, Specs, Price, Old Price, Show Old Price, Badge, Show Badge, Image (swap), EMI | 108 | **S1** |
| Skeleton / Product Card | 47:19601 | – | 0 | **S1** |
| Category Tile | 3:317 | Name, Count, Icon (swap) | 0 (redrawn) | **S1** |
| Section Title | 3:323 | Title, Subtitle, Show Link | 8 | **S1** |
| Breadcrumb | 3:291 | Crumb 1–3 | 29 | **S1** |
| Pagination | 47:19538 | – | 0 (redrawn) | **S1** |
| Rating | 47:19553 | Count | 0 (redrawn) | **S1** |
| Tabs | 47:19537 | Style: Underline, Pill | 0 | S2 (product page) |
| Quantity Stepper | 47:19565 | Qty | 0 | S3 (cart) |
| Alert / Toast | 47:19518 | Type: Success, Error, Warning, Info | 0 | S3 |
| Tooltip | 47:19586 | Text | 0 | S2 |
| Modal | 47:19590 | Title, Body | 0 | S2 (quick view) |
| Account Sidebar | 21:7612 | Active: 11 account sections | 11 | S7 |
| Icons | 2:38 … 237:10817 | 70 icons, 24×24 | 3,183 | **S1** |

**Needed for S1 but not a Figma component** (build in `packages/ui` from the frames): `Price` (price + old price + saving, `price` text style, ৳ in Hind Siliguri), `StockStatus` (3.1), `EmiLine` (only when the EMI add-on is on), `ProductRail`, mega menu / category dropdown (F-07b 252:44870), `LanguageToggle` (EN / বাং), WhatsApp floating button (in T-01).

---

## 8. Contrast audit (WCAG 2.x AA)

Run `node packages/tokens/figma/contrast-report.mjs` for the full table (25 pairs × 10 palettes × 2 appearances = 500 checks). **100 fail.** Text pairs need 4.5:1 (all checked text is ≤ 18px); non-text (UI borders, focus) needs 3:1.

### 8.1 TMEBD and Arvex

| Pair | Where it shows | tmebd light | tmebd dark | arvex light | arvex dark | Suggested fix (code tokens; Figma unchanged) |
|---|---|---|---|---|---|---|
| status/success text on card | "In stock" line (12px) | **3.30** | 5.27 | **3.30** | 5.27 | `status-success-text` #15803D light (5.02) |
| status/warning text on card | "Only n left", "Expected" | **2.15** | 8.09 | **2.15** | 8.09 | `status-warning-text` #B45309 light (5.02) |
| status/danger text on card | "Out of stock", form errors | 4.83 | **3.60** | 4.83 | **3.60** | `status-danger-text` #F87171 dark (6.28) |
| text/inverse on status/success | "New" badge | **3.30** | **3.30** | **3.30** | **3.30** | badge fill #15803D (5.02) |
| text/muted on surface/page | captions placed on the grey page | **4.36** | 7.46 | **4.36** | 7.46 | muted #5B6B80 (4.98 on page, 5.44 on card), or keep muted text on cards only |
| primary-text on primary-soft | Info badge / selected chip | 4.79 | **3.81** | 6.43 | **3.94** | dark primary-text #7BA7F0 (tmebd, 5.60) / #7A9CF5 (arvex, 5.42) |
| accent-text on accent-soft | Accent badge | 8.33 | **4.38** | 14.86 | 4.79 | dark tmebd accent-text #6EA2EE (6.03) |
| brand/primary vs card (non-text) | button edge, focus | 5.08 | 3.42 | 6.46 | **2.69** | arvex dark: add a 1px border-strong ring, or lighten primary in dark |
| border/strong vs card (non-text) | input and secondary-button border | **1.48** | **1.68** | **1.48** | **1.68** | advisory: inputs need a 3:1 boundary (1.4.11); #7C8798 light (3.64), #64748B dark (3.65) |

Everything else passes for both clients: body, secondary text, links, prices, button labels (on-primary 5.08 / 6.46; on-accent 10.31 / 18.04), header bar, footer.

### 8.2 Other palettes (same failures as above, plus)

- **yellow-black light:** `brand/primary` #FACC15 vs card 1.53 (yellow button edge on white; label passes because on-primary is #111827).
- **violet-pink dark:** primary vs card 2.44; primary-text on primary-soft 4.10; accent-text on accent-soft 3.96.
- **blue-orange dark:** primary vs card 2.59; primary-text/accent-text on their soft backgrounds 3.93 / 3.85.
- **crimson-sky dark:** primary vs card 2.76; soft-chip pairs 4.15 / 3.84.
- **emerald-amber / tmebd-opt2 / tmebd-opt3 / arvex-opt2 dark:** primary-text on primary-soft 3.71–3.94; tmebd-opt3 accent pair 3.71.

The status-colour, muted-on-page and border failures repeat in every palette because those values are shared.

**Build rule (#41):** fail CI on any text pair below 4.5 and any non-text pair below 3. Today that blocks every palette, so the token build must ship the fixes in 3.2 (as code-side overrides with a comment pointing at this section) until the designer updates Figma. The owner decides whether border/strong is in the gate (advisory now).

---

## 9. Proposed token architecture for code

> **As built (#39, #40, #42; see `packages/tokens/README.md`).** This section is the proposal; the shipped package differs in a few names, and the code is the reference.
> - Runtime CSS variables use a `--tn-` prefix, not `--color-` (`--tn-brand-primary`, `--tn-text-muted`, `--tn-radius-card`). The prefix is needed because Tailwind v4 owns `--color-*` inside `@theme`.
> - Tailwind is v4: the "preset" is `dist/tailwind.css` (`@theme inline`) and there is no JS preset. Text colours are `fg-*` and borders are `line-*` (`text-fg-muted`, `border-line-strong`).
> - Lead decisions (3 Dec 2026):
>   - Theme ids are `tmebd` and `arvex`, defined in `clients/<id>/theme.json`.
>   - `data-appearance` controls dark mode. It is off for shoppers at launch.
>   - Inter is used at launch.
>   - Off-scale values are snapped.
>   - `border-strong` and the other non-text pairs are advisory.
>   - Arvex Option 3 is dropped.
> - Contrast fixes shipped:
>   - In `src/semantic.ts`:
>     - `status-*-text` (warning #B45309 / #FBBF24 only).
>     - **Reverted to Figma (owner, 4 Dec 2026, issue 933):** `text-muted` #64748B (dark #94A3B8), `status-success` and `status-success-text` #16A34A, `status-danger-text` #DC2626, in light and dark. Their AA failures are advisory (`FIGMA_WINS` in `src/contrast.ts`). New `text-inverse-muted` #CBD5E1 for subtitles on dark surfaces.
>     - **AA again (owner, 1 Jan 2027, issue 2400):** `text-muted` #59697F / #AEB1C6, `status-success` #16873C, `status-success-text` #167B36 / #16A74C, `status-danger-text` #D12323 / #DC6666 (light / dark); `FIGMA_WINS` is empty. The header bar's account and cart second lines use `text-inverse-muted`. Figma's variables are to be updated to these values.
>   - In the theme files: lighter dark `brand-primary-text` / `brand-accent-text` per theme.
>   - The focus ring uses `brand-primary-text`; on dark surfaces `focus-ring-inverse` (white) via the `focus-inverse` utility (issue 1494).
>   - All 10 themes pass every other AA text pair in light and dark.
> - Theme & Layout (issue 353, 4 Dec 2026): admin switches only what is designed: the palette (the client's Figma modes) and shopper dark mode (off). Card style, corner and heading-font switches wait for Figma (§10 item 10); see `packages/tokens/README.md`.

### 9.1 Layers

1. **Primitive** (generated, never used by apps): the raw hex per palette straight from `variables.json`, e.g. `--tn-tmebd-brand-primary: #1769E0`. Spacing, radius, shadow and type primitives come from sections 4–5 (hand-maintained in `packages/tokens/src/scale.json` until Figma has number variables).
2. **Semantic** (what apps and `packages/ui` use): `--color-*` from section 3, `--font-*`, `--text-*`, `--space-*`, `--radius-*`, `--shadow-*`. One name per role, values switch by theme and appearance.
3. **Component** (only where a client switch exists or a component needs its own knob): `--radius-card`, `--button-radius`, `--header-bg` (= brand/primary-dark), `--price-color` (= brand/accent-text), `--card-shadow`.

### 9.2 CSS output

```css
/* tokens/base.css: non-colour tokens, loaded always */
:root { --space-1: 4px; --radius-md: 8px; --font-sans: "Inter", "Hind Siliguri", system-ui, sans-serif; … }

/* tokens/themes/tmebd.css: only the active theme file is loaded */
[data-theme="tmebd"] { --color-brand-primary: #1769E0; --color-surface-card: #FFFFFF; … }
[data-theme="tmebd"][data-appearance="dark"] { --color-surface-card: #131A2A; --color-brand-primary-text: #4587E6; … }
@media (prefers-color-scheme: dark) {
  [data-theme="tmebd"][data-appearance="system"] { /* same as dark block */ }
}
```

- Theme selector: `data-theme="<id>"` on `<html>`, ids from section 2.
- Appearance: `data-appearance="light|dark|system"` (#39). The brief mentions `.dark`; pick one. Recommendation: `data-appearance`, and configure Tailwind with `darkMode: ['selector', '[data-appearance="dark"]']` so `dark:` utilities still work. If `.dark` is preferred, the generator emits `.dark` instead; it is one line in the build.
- Only the active theme file loads (#39 acceptance); the dark block lives in the same file.

### 9.3 Tailwind preset

Colours map to variables, never to hex: `colors.brand.primary = 'var(--color-brand-primary)'`, `colors.surface.card`, `colors.text.muted` (as `textColor` to avoid `text-text-*`: use `fg.primary` / `fg.muted` in the preset), `colors.status.success`. `fontSize` from section 4.2 with line heights, `spacing` = Tailwind defaults plus `30: 120px`, `borderRadius` from 5.2, `boxShadow` from 5.3, `screens` from 6. Arbitrary values (`bg-[#…]`, `p-[13px]`) are blocked by the lint rule (#42).

### 9.4 Naming rules

- kebab-case, `group-role[-variant]`, mirroring Figma paths with `/` → `-` (`brand/primary-soft` → `--color-brand-primary-soft`).
- Figma helper variables (`_light/*`, `_dark/*`, `appearance/*`) are never exposed; they only feed the generator.
- New semantic tokens go into Figma first, then into the export; code-only tokens (3.2 fixes) carry a `/* not in Figma: see design-system.md §8 */` comment and are removed when Figma catches up.
- Theme ids are lowercase client ids (`tmebd`, `arvex`) plus `-optN`; template themes are named by colours.

### 9.5 Mapping to the issues

| Issue | What this spec gives it |
|---|---|
| #38 export | Done in this branch as `packages/tokens/figma/variables.json`; the build converts it to DTCG (`src/figma.json`) if we keep that name |
| #39 CSS + Tailwind | Sections 3, 4.2, 5, 6, 9 |
| #40 fonts | Section 4 |
| #41 contrast | Section 8 and `contrast-report.mjs` pairs |
| #42 lint | 9.3 last line; allow-list = generated `tokens/*.css` and SVG logos |
| #43 / #44 UI kit | Section 7 |
| #353 Theme & Layout | Section 2 ids, `--radius-card`, `--font-display` |

---

## 10. Gaps and inconsistencies in Figma

1. **Only colours are variables.** No spacing, radius, shadow (0 effect styles) or font-family variables, and text styles are not bound to variables. Code keeps those scales in a hand-maintained file until Figma has them; "tokens generated from Figma" is only true for colour today.
2. **Status colours fail AA as text** in light mode (success 3.30, warning 2.15) and danger fails in dark (3.60). Designers already patch this by hand: `#15803D` text appears 7× raw on 283:1159.
3. **Status, accent, highlight and `brand/primary` ignore Appearance.** Dark mode keeps light-mode status colours and primary, which causes the dark failures in section 8.
4. **Hard-coded colours on the master page:** 517 raw solid paints vs 6,233 bound (7.7%). Most are white/black overlays (fine as tokens `overlay`/`on-image`), but some will not follow the theme: `#1D4ED8` (Theme 1 blue, 7×) and `#1769E0` (TMEBD blue in focus/glow shadows) on a TMEBD page, `#2B2F36` raw, `#0B1830`, `#6366F1` (indigo, 4×), `#C71F1F`, near-duplicates `#E3E8F0` vs `#E2E8F0` and `#F4F5F7` vs `#F3F5F9`. Payment and brand marks (`#E2136E` bKash, `#EC1C24`, `#F42A41`, `#006A4E`, Visa/Mastercard colours) are legitimate brand colours and should stay as logo assets, not tokens.
5. **Input focus ring is hard-coded** to `#1D4ED8` @18% in the Input component (47:19492), so on TMEBD/Arvex it shows Theme 1 blue.
6. **৳ in Inter:** 118 text layers with ৳ are set in Inter (including the price layer inside the Product Card component, e.g. `I198:168;2:253`), against 381 in Hind Siliguri. Breaks the HANDOFF rule; the code font stack fixes it automatically.
7. **Detached text:** at least 1,345 detached text layers on 283:1159 (sizes 11, 13, 15, 20, 22 not in the scale; 11px below the G8 minimum). There is no Bangla text style; Bangla uses Latin line heights.
8. **Components redrawn instead of used:** Pagination, Rating, Category Tile, Tabs, Quantity Stepper, Alert/Toast, Tooltip, Modal, Skeleton and the compact sticky header have **0 instances** on 283:1159, although the screens show them. The code must follow the component, and screens may drift from it; QA should compare against the component.
9. **Mode set does not match the issues:** #37/#38 expect "Options 2–3" for both clients; Arvex has only Option 2. Template default mode is Theme 1, not a client.
10. **Theme display fonts (G6) are not in Figma:** HANDOFF/design-review say Mihan → Poppins, Arvex → Montserrat "already exist", but no style or node on 283:1159 or the components uses them.
11. **Helper structure:** the 26 `_light/*` / `_dark/*` helpers live in `Theme Colors` with all 10 modes, and 18 of them have the same value in every mode. It works, but a designer can accidentally make a palette-specific surface colour. Appearance variables have empty scopes (hidden from pickers), which is correct.
12. **Accent hue flips in dark mode** for TMEBD (charcoal → blue) and Arvex (navy → blue); see 2.1 note.
13. **Shadow colour `#0F1729`** is one off `text/primary` `#0F172A`; three opacities (18/20/22%) exist for the same overlay shadow.
14. **No layout grids** on any frame; column structure is implicit in auto-layout.
15. **Mobile coverage on the TMEBD page is thin:** 283:1160 has 4 mobile (390) and 6 tablet (834) frames; most mobile screens are only on the generic page 47:19611 (already noted in HANDOFF).

## 11. Questions for the owner / designer

1. Accept the code-side contrast fixes in 3.2 / 8.1 now, and have the designer copy them into Figma (new `*-text` status variables, dark status values)? Until then the CI gate would fail every palette.
2. Is `border/strong` (inputs, 1.48:1) in the AA gate, or advisory?
3. Theme ids: `tmebd` / `arvex` (matching `clients/<id>`) instead of `mihan`?
4. Dark-mode selector: `data-appearance` (issue #39) or `.dark` (this brief)?
5. Display fonts: ship Inter everywhere at launch, or should the designer add Poppins (TMEBD) / Montserrat (Arvex) heading styles first?
6. Is TMEBD's charcoal accent (#374151) for Buy Now buttons final, given G1 "accent = buy/commit"?
7. Should the off-scale spacing (7, 11, 18, 22) and radius (14) values be snapped as proposed in 5.1 / 5.2?
8. Arvex Option 3: drop from the issues, or will the designer add it?
