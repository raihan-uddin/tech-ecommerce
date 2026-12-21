// Pure generators for the CSS outputs. The build script writes them to dist/.
import { displayStack } from "./fonts.ts";
import { COLOR_TOKENS } from "./semantic.ts";
import { BREAKPOINT, COMPONENT_RADIUS, FONT, LAYOUT, RADIUS, SHADOW, TEXT, rem } from "./scales.ts";
import type { ResolvedTheme } from "./model.ts";

const HEADER = (what: string) =>
  `/* @technova/tokens: ${what}. Generated from packages/tokens/figma/variables.json; do not edit. */\n`;

/** Runtime CSS variable for a token name. */
export const cssVar = (name: string) => `--tn-${name}`;

const decls = (entries: [string, string][], indent = "  ") =>
  entries.map(([k, v]) => `${indent}${k}: ${v};`).join("\n");

/** base.css: everything that does not depend on the theme. */
export function baseCss(): string {
  const vars: [string, string][] = [
    ["--tn-font-sans", FONT.sans],
    ["--tn-font-display", FONT.display],
    ["--tn-font-bangla", FONT.bangla],
    ["--tn-font-bangla-ui", FONT.banglaUi],
    ["--tn-font-mono", FONT.mono],
    ...Object.entries(RADIUS).map(([k, v]): [string, string] => [
      `--tn-radius-${k}`,
      v === 9999 ? "9999px" : rem(v),
    ]),
    ...Object.entries(COMPONENT_RADIUS).map(([k, v]): [string, string] => [`--tn-radius-${k}`, v]),
    ...Object.entries(SHADOW).map(([k, v]): [string, string] => [`--tn-shadow-${k}`, v]),
    ...TEXT.flatMap((t): [string, string][] => [
      [`--tn-text-${t.name}-size`, rem(t.size)],
      [`--tn-text-${t.name}-leading`, rem(t.leading)],
      [`--tn-text-${t.name}-weight`, String(t.weight)],
    ]),
    ["--tn-container", rem(LAYOUT.container)],
    ["--tn-container-max", rem(LAYOUT.containerMax)],
    ["--tn-desktop-margin", rem(LAYOUT.desktopMargin)],
    ["--tn-gutter", rem(LAYOUT.gutterMobile)],
    ["--tn-section-gap", rem(LAYOUT.sectionGap)],
  ];
  const bangla: [string, string][] = TEXT.map((t) => [`--tn-text-${t.name}-leading`, rem(t.bn)]);
  return (
    HEADER("base tokens (fonts, radius, shadows, type scale, layout)") +
    `:root {\n${decls(vars)}\n}\n\n` +
    `@media (min-width: ${BREAKPOINT.md}px) {\n  :root {\n    --tn-gutter: ${rem(LAYOUT.gutterTablet)};\n  }\n}\n\n` +
    "/* Bangla (design-system.md §4.3): taller line heights for Hind Siliguri. Never add letter-spacing or text-transform to Bangla text. */\n" +
    `:lang(bn) {\n${decls(bangla)}\n}\n`
  );
}

/** One theme file: light values, dark overrides, and "follow the system" dark. */
export function themeCss(theme: ResolvedTheme): string {
  const sel = `[data-theme="${theme.id}"]`;
  const light = Object.entries(theme.colors.light).map(([k, v]): [string, string] => [
    cssVar(k),
    v,
  ]);
  const darkDiff = Object.entries(theme.colors.dark)
    .filter(([k, v]) => theme.colors.light[k] !== v)
    .map(([k, v]): [string, string] => [cssVar(k), v]);
  const font: [string, string][] = theme.displayFont
    ? [["--tn-font-display", displayStack(theme.displayFont)]]
    : [];
  const darkBlock = decls(darkDiff, "    ");
  return (
    HEADER(`theme "${theme.id}" (${theme.label}; Figma mode "${theme.figmaMode}")`) +
    `${sel} {\n  color-scheme: light;\n${decls([...light, ...font])}\n}\n\n` +
    `${sel}[data-appearance="dark"] {\n  color-scheme: dark;\n${decls(darkDiff)}\n}\n\n` +
    `@media (prefers-color-scheme: dark) {\n  ${sel}[data-appearance="system"] {\n    color-scheme: dark;\n${darkBlock}\n  }\n}\n`
  );
}

/**
 * Tailwind v4 theme ("preset"). Import after tailwindcss:
 *   @import "tailwindcss";
 *   @import "@technova/tokens/tailwind.css";
 * Default palettes, radii, shadows, fonts, type sizes and breakpoints are
 * removed so only token utilities exist (bg-blue-500 does not compile).
 */
export function tailwindCss(): string {
  const colors = COLOR_TOKENS.map((t): [string, string] => [
    `--color-${t.tailwind}`,
    `var(${cssVar(t.name)})`,
  ]);
  const text = TEXT.flatMap((t): [string, string][] => [
    [`--text-${t.name}`, `var(--tn-text-${t.name}-size)`],
    [`--text-${t.name}--line-height`, `var(--tn-text-${t.name}-leading)`],
    [`--text-${t.name}--font-weight`, `var(--tn-text-${t.name}-weight)`],
  ]);
  const entries: [string, string][] = [
    ["--color-*", "initial"],
    ["--color-transparent", "transparent"],
    ["--color-current", "currentColor"],
    ...colors,
    ["--font-*", "initial"],
    ["--font-sans", "var(--tn-font-sans)"],
    ["--font-display", "var(--tn-font-display)"],
    ["--font-bangla", "var(--tn-font-bangla)"],
    ["--font-bangla-ui", "var(--tn-font-bangla-ui)"],
    ["--font-mono", "var(--tn-font-mono)"],
    ["--default-font-family", "var(--tn-font-sans)"],
    ["--default-mono-font-family", "var(--tn-font-mono)"],
    ["--text-*", "initial"],
    ...text,
    ["--radius-*", "initial"],
    ...Object.keys(RADIUS).map((k): [string, string] => [`--radius-${k}`, `var(--tn-radius-${k})`]),
    ...Object.keys(COMPONENT_RADIUS).map((k): [string, string] => [
      `--radius-${k}`,
      `var(--tn-radius-${k})`,
    ]),
    ["--shadow-*", "initial"],
    ...Object.keys(SHADOW).map((k): [string, string] => [`--shadow-${k}`, `var(--tn-shadow-${k})`]),
    ["--breakpoint-*", "initial"],
    ...Object.entries(BREAKPOINT).map(([k, v]): [string, string] => [`--breakpoint-${k}`, rem(v)]),
    // `max-w-page` is used with `px-gutter` (border-box), so it adds the gutters to the content
    // width: content = 1200 at a 1440 viewport, then grows with 120 px margins up to 1440 (issue 870).
    [
      "--container-page",
      "calc(max(var(--tn-container), min(100vw - 2 * var(--tn-desktop-margin), var(--tn-container-max))) + 2 * var(--tn-gutter))",
    ],
    // Letter-spacing of small capitals labels ("WE ACCEPT", Figma 3:276: 0.88 px at 11 px).
    ["--tracking-label", "0.08em"],
    ["--spacing", "0.25rem"],
    ["--spacing-gutter", "var(--tn-gutter)"],
    ["--spacing-section", "var(--tn-section-gap)"],
    // 404 search (252:60051): 520 wide, 50 tall including the border.
    ["--container-search", rem(520)],
    ["--spacing-field", rem(50)],
    // Add-address tile height (F-35 252:54902). 170 px is off the 4 px grid. Width is spacing 100.
    ["--spacing-address-add", rem(170)],
    // Step pitch on the order tracking timeline (F-27 252:50857). 66 px is off the 4 px grid.
    ["--spacing-track-step", rem(66)],
    // Guest track order (252:51406): the card is 800 wide. The not-found bar (252:51452) is 54 tall.
    ["--container-track", rem(800)],
    ["--spacing-banner", rem(54)],
    // Auth style C (252:47619): fixed card and panel widths, the centred form column, the 5 px
    // strength meter, and the 89 px mobile register bar. Widths are spacing tokens so `w-*` exists.
    ["--spacing-auth-card", rem(656)],
    ["--spacing-auth-panel", rem(520)],
    ["--container-auth", rem(400)],
    ["--spacing-meter", rem(5)],
    ["--spacing-auth-bar", rem(89)],
    // Orders search (F-26 252:50312): 245 px, not on the 4 px grid.
    ["--spacing-order-search", rem(245)],
    // About hero (252:57897) is 292 tall. Contact (252:58318): form 776, info column 400.
    ["--spacing-about-hero", rem(292)],
    ["--container-contact-form", rem(776)],
    ["--spacing-contact-aside", rem(400)],
    // Icon tile of the content pages' cards (252:58318): 42.
    ["--spacing-tile", rem(42)],
    // Help Center (252:57421): hero 210 tall, search 640×52, topic icon tile 42.
    ["--container-help", rem(640)],
    ["--spacing-help-hero", rem(210)],
    ["--spacing-help-search", rem(52)],
    ["--spacing-help-tile", rem(42)],
    // Policy "In short" box (252:59683) padding is 18.
    ["--spacing-summary", rem(18)],
    // Mega menu promo tile (F-07b 252:44870): 230×174 is off the 4 px grid.
    ["--spacing-mega-promo-w", rem(230)],
    ["--spacing-mega-promo-h", rem(174)],
  ];
  return (
    HEADER("Tailwind v4 theme") +
    "/* Dark utilities follow data-appearance on <html> (lead decision 3 Dec 2026). */\n" +
    "@custom-variant dark {\n" +
    '  &:where([data-appearance="dark"], [data-appearance="dark"] *) {\n    @slot;\n  }\n' +
    "  @media (prefers-color-scheme: dark) {\n" +
    '    &:where([data-appearance="system"], [data-appearance="system"] *) {\n      @slot;\n    }\n  }\n}\n\n' +
    `@theme inline {\n${decls(entries)}\n}\n\n` +
    "/* A hit area of at least 44 px (spacing 11) centred on a small control: its look and the layout stay as they are (issue 761). Not inside a scroll container, where the area would be clipped. */\n" +
    "@utility tap-target {\n  position: relative;\n" +
    '  &::after {\n    content: "";\n    position: absolute;\n' +
    "    inset: min(0rem, calc((100% - var(--spacing) * 11) / 2));\n  }\n}\n\n" +
    "/* On a dark surface (footer, compare tray, header bar, hero), outline-focus-ring inside it uses the inverse ring, which stays >= 3:1 (issue 1494). Put it on the dark container, not around a light field inside it. */\n" +
    `@utility focus-inverse {\n  ${cssVar("focus-ring")}: var(${cssVar("focus-ring-inverse")});\n}\n`
  );
}

/** Colour tokens the Payload admin theme uses (`payloadAdminCss`). */
export const PAYLOAD_ADMIN_TOKENS = ["brand-primary", "brand-on-primary", "focus-ring"] as const;

/**
 * Payload CMS admin theme (issue 589): the theme's brand colours for light and dark, the token
 * font stack (Inter + Hind Siliguri for Bangla and ৳) and the 2 px focus outline, mapped onto
 * Payload's own variables. Payload sets data-theme="light" | "dark" on <html> and keeps its CSS
 * in `@layer payload-default`, so these unlayered rules win without !important. Neutrals stay
 * Payload's. Load fonts.css next to it for the faces.
 */
export function payloadAdminCss(theme: ResolvedTheme): string {
  const pick = (app: "light" | "dark") =>
    PAYLOAD_ADMIN_TOKENS.map((name): [string, string] => [cssVar(name), theme.colors[app][name]!]);
  const primary = ".btn--style-primary:not(.btn--disabled)";
  return (
    HEADER(`Payload admin theme "${theme.id}" (${theme.label})`) +
    `:root {\n${decls([
      ...pick("light"),
      ["--font-body", FONT.sans],
      ["--accessibility-outline", `2px solid var(${cssVar("focus-ring")})`],
    ])}\n}\n\n` +
    `html[data-theme="dark"] {\n${decls(pick("dark"))}\n}\n\n` +
    "/* Primary buttons as in packages/ui Button: brand fill, 95% brightness on hover. */\n" +
    `${primary} {\n${decls([
      ["--bg-color", `var(${cssVar("brand-primary")})`],
      ["--color", `var(${cssVar("brand-on-primary")})`],
      ["--hover-bg", "var(--bg-color)"],
      ["--hover-color", "var(--color)"],
    ])}\n}\n\n` +
    `${primary}:hover {\n  filter: brightness(0.95);\n}\n`
  );
}
