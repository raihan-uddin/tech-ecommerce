# @technova/tokens

Design tokens generated from the Figma variables (file `XlHxTqtXj2tf95Hhx6WPWV`, "Theme Colors" × "Appearance"). Spec: `docs/design/design-system.md`. Owner: design-system engineer.

## Use in an app

```css
/* app/globals.css */
@import "tailwindcss";
@import "@technova/tokens/tailwind.css"; /* Tailwind v4 theme: token utilities only */
@import "@technova/tokens/base.css"; /* fonts, radius, shadows, type scale, Bangla line heights */
@import "@technova/tokens/fonts.css"; /* self-hosted Inter + Hind Siliguri + the theme display fonts */
```

Load **one** theme file for the client, `@technova/tokens/themes/<theme id>.css` (ids are in `clients/<id>/theme.json`), and set the attributes on `<html>`:

```html
<html lang="en" data-theme="<theme id>" data-appearance="light">
  <!-- light | dark | system -->
</html>
```

Dark mode is off for shoppers at launch; `data-appearance="dark"` / `"system"` already work.

Utilities: `bg-brand-primary`, `bg-brand-accent text-brand-on-accent` (buy buttons), `text-fg-primary|secondary|muted`, `border-line-default|strong`, `text-status-success-text`, `bg-surface-card`, `rounded-card|button|input|badge`, `shadow-card`, `text-body|caption|price|h1…`, `max-w-page`, `px-gutter`. Tailwind's default palette, radii, shadows and font sizes are removed, so `bg-blue-500` does not exist. Outside Tailwind use the CSS variables: `var(--tn-brand-primary)`.

Fonts: `font-family` is `"Inter", "Hind Siliguri"`, so Bangla and ৳ render in Hind Siliguri with no extra markup. English pages download Inter (47 KB) plus a 2.4 KB taka-only face; the full Bengali face (~72 KB per weight) loads only when Bangla text is shown. Bangla UI labels on English pages (the "বাং" / "বাংলা" language switch) use `font-bangla-ui`: a 2.7 KB "Hind Siliguri UI" subset with just those glyphs (SemiBold), so English pages never download the full Bengali file. Until Hind Siliguri arrives, "Hind Siliguri Fallback" shows the device's Noto Sans Bengali scaled to the same width and height, so the page does not move (issue 2015; nothing to download; Windows and Apple devices show their own font unscaled). With `next/font/local`, take the files from `dist/fonts/` (`manifest.json` lists them) and preload only Inter.

## Commands

| Command                                                                                                                                                                                                                                                                               | What it does                                                                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `CLIENT=<id> pnpm --filter @technova/tokens build` (one installation = one client: only `clients/<id>/theme.json` is built; `TN_INCLUDE_TEMPLATES=1` adds the template themes; without `CLIENT` every theme is built for dev/Storybook; a Figma mode with no theme file is a warning) | `dist/`: `base.css`, `themes/<id>.css`, `tokens.css` (all themes), `tailwind.css`, `fonts.css` + `fonts/`, `tokens.json`, JS API. **Fails if any theme breaks a WCAG AA text pair** (except the Figma-wins tokens, see below). |
| `… test`                                                                                                                                                                                                                                                                              | Figma export hash, mode mapping, contrast gate, type scale vs Figma, Tailwind compile, fonts (৳ subset, 120 KB budget), lint rule                                                                                              |
| `… contrast`                                                                                                                                                                                                                                                                          | Markdown contrast table of the shipped tokens (`--failures` for failures only)                                                                                                                                                 |
| `… contrast:propose`                                                                                                                                                                                                                                                                  | Proposes the nearest passing colour for each failing pair                                                                                                                                                                      |
| `node figma/save-export.mjs <raw.json>`                                                                                                                                                                                                                                               | Saves a new Figma export (see `figma/export-variables.js`); `--check` verifies the committed one                                                                                                                               |
| `tn-check-hardcoded [paths]`                                                                                                                                                                                                                                                          | Flags hex/rgb colours and arbitrary Tailwind values (`bg-[#…]`, `text-[13px]`). ESLint: `import tokens from "@technova/tokens/eslint"` then `tokens.configs.recommended`                                                       |

Test page: build, then open `demo/index.html` and switch theme and appearance (no rebuild).

## Where values come from

1. `figma/variables.json`: verbatim Figma export (never edit by hand; hash-checked).
2. `src/semantic.ts`: semantic token → Figma variable, plus code-side tokens and contrast fixes (each with a `note`).
3. `clients/<id>/theme.json` and `themes/templates.json`: theme id → Figma mode, plus per-theme overrides (dark brand text). Client names live only there.
4. `src/scales.ts`: spacing, radius, shadows, type scale, breakpoints (Figma has no variables for these yet).

## Figma wins over the contrast fixes (owner, 4 Dec 2026)

The storefront follows Figma's exact colours in light and dark. `text-muted` (#64748B light, #94A3B8 dark), `status-success` and `status-success-text` (#16A34A) and `status-danger-text` (#DC2626) are the Figma variables, although some of their text pairs are below WCAG AA (muted on page 4.36, success text 3.30, danger text on page 4.42). Pairs that use one of these tokens (`FIGMA_WINS` in `src/contrast.ts`) are **advisory** while the token has exactly Figma's value for that appearance: the build reports them and does not fail. Any other value, and every other text pair, still blocks the build. `text-inverse-muted` (#CBD5E1) is the subtitle colour Figma uses raw on dark surfaces; its pairs on the header bar and footer are blocking (a theme that fails gets an override in its theme file).

## Payload CMS admin (issue 589)

The build also writes `dist/payload-admin/<theme id>.css` (`payloadAdminCss` in `src/css.ts`): the theme's `brand-primary`, `brand-on-primary` and `focus-ring` for light (`:root`) and dark (`html[data-theme="dark"]`, Payload's attribute), `--font-body` = the token sans stack, a 2 px focus outline, and Payload's primary button in the brand colour (95% brightness on hover, as `packages/ui` Button). Payload's neutrals are kept. The storefront inlines the client's default palette's file in the CMS admin (`apps/storefront/src/payload/admin-theme.ts`); `test/payload-admin.test.ts` checks every value against the tokens for each client.

## Theme & Layout (issue 353)

What a shop may switch in admin is only what is designed in Figma:

| Switch                 | Choices                                                        | How                                                                                         |
| ---------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Palette                | the themes in `clients/<id>/theme.json` (designed Figma modes) | `data-theme` + that theme's CSS                                                             |
| Dark mode for shoppers | off (default) · on                                             | `data-appearance="system"`; a shopper's choice sets `light` / `dark`                        |
| Home hero              | A slider (default) · B photo and search · C story              | only the published version is rendered; hero A's slide tabs are a client chunk of their own |

A new palette is a new Figma mode plus an entry in the client's `theme.json`; the build fails if it breaks a WCAG AA text pair, so it cannot reach the admin list. Card corners and card style are not switches: Figma has one card. `--tn-radius-card` and `--tn-shadow-card` are the tokens such a switch would override once it is designed.

**Display font (#698):** `displayFont` (`"poppins"` or `"montserrat"`, omitted = Inter) on a theme in `clients/<id>/theme.json` sets `--tn-font-display` in that theme's CSS, used through the `font-display` utility. The stack is `"Poppins", "Poppins Fallback", "Inter", "Hind Siliguri", …`, so Bangla and ৳ still render in Hind Siliguri. The Latin-only files (Poppins 600/700 about 8 KB each, Montserrat variable 37 KB) are in `fonts.css`; the browser fetches a face only when text uses it, so an English page is Inter 47 KB + taka + one display font, under the 120 KB budget. `Poppins Fallback` and `Montserrat Fallback` are local Arial scaled with `size-adjust` and the ascent/descent/line-gap overrides computed from `@capsizecss/metrics`, so the swap does not shift the layout. Adding a font: a `DISPLAY_FONTS` entry and its files in `src/fonts.ts`.
