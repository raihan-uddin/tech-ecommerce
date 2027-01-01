// WCAG AA contrast pairs and the check the build, the tests and the admin
// Theme & Layout screen share (#41, #353).
import { contrastRatio } from "./color.ts";
import type { Appearance } from "./semantic.ts";

export type PairKind = "text" | "non-text";

export interface ContrastPair {
  fg: string;
  bg: string;
  /** 4.5 for text up to 18px; 3 for non-text UI (WCAG 1.4.11). */
  min: number;
  kind: PairKind;
  use: string;
}

const t = (fg: string, bg: string, use: string): ContrastPair => ({
  fg,
  bg,
  min: 4.5,
  kind: "text",
  use,
});
const ui = (fg: string, bg: string, use: string): ContrastPair => ({
  fg,
  bg,
  min: 3,
  kind: "non-text",
  use,
});

export const CONTRAST_PAIRS: readonly ContrastPair[] = [
  t("text-primary", "surface-page", "body text on page"),
  t("text-primary", "surface-card", "body text on card"),
  t("text-secondary", "surface-page", "secondary text on page"),
  t("text-secondary", "surface-card", "secondary text on card"),
  t("text-muted", "surface-page", "muted text on page"),
  t("text-muted", "surface-card", "muted text on card"),
  t("brand-primary-text", "surface-page", "links on page"),
  t("brand-primary-text", "surface-card", "links on card"),
  t("brand-primary-text", "brand-primary-soft", "chip / info badge"),
  t("brand-accent-text", "surface-page", "accent text on page"),
  t("brand-accent-text", "surface-card", "price on card"),
  t("brand-accent-text", "brand-accent-soft", "accent badge"),
  t("text-secondary", "brand-accent-soft", "cash price box label (198:3407)"),
  t(
    "text-muted",
    "brand-accent-soft",
    "former price and out-of-stock price in the cash box (198:3409)",
  ),
  t("brand-on-primary", "brand-primary", "primary button label"),
  t("brand-on-accent", "brand-accent", "buy button label"),
  t("brand-on-highlight", "brand-highlight", "highlight badge label"),
  t("text-inverse", "brand-primary-dark", "header bar text"),
  t("text-inverse", "surface-dark", "footer text"),
  t("text-inverse", "surface-dark-2", "footer bottom row"),
  t("text-inverse-muted", "brand-primary-dark", "header secondary text"),
  t("text-muted", "brand-primary-dark", "header bar: account and cart second line"),
  t("text-muted", "surface-dark", "footer links and secondary text"),
  t("text-muted", "surface-dark-2", "footer service strip second line"),
  t("text-inverse-muted", "surface-dark", "footer secondary text"),
  t("brand-highlight", "surface-dark", "dark toast Undo action (252:45158)"),
  ui("text-inverse-muted", "surface-dark", "dark toast close icon"),
  t("text-inverse-muted", "surface-dark-2", "footer bottom row"),
  t("text-inverse", "surface-hero", "home hero title and side banners"),
  t("text-inverse", "promo-orange-from", "promo banner text (198:242)"),
  t("text-inverse", "promo-orange-to", "promo banner text (198:242)"),
  t("text-inverse", "promo-teal-from", "promo banner text (198:249)"),
  t("text-inverse", "promo-teal-to", "promo banner text (198:249)"),
  t("text-inverse", "promo-purple-from", "promo banner text (198:256)"),
  t("text-inverse", "promo-purple-to", "promo banner text (198:256)"),
  t("text-inverse-muted", "surface-hero", "home hero subtitle"),
  t("text-inverse-subtle", "surface-hero", "home hero inactive slide tab"),
  t("text-inverse-subtle", "surface-dark", "admin rail labels (B · Modern 149:2443)"),
  t("text-inverse", "surface-dark-active", "admin rail current item"),
  ui("focus-ring-inverse", "surface-dark-active", "focus outline on the admin rail's current item"),
  t("text-primary", "surface-tile", "admin tile value (149:2627)"),
  t("text-secondary", "surface-tile", "admin tile secondary text"),
  t("text-muted", "surface-tile", "admin tile label (149:2626)"),
  t("text-primary", "brand-primary-soft", "text on selected chip"),
  t("text-secondary", "brand-primary-soft", "policy summary bullets (252:59683)"),
  ui("status-success-text", "brand-primary-soft", "policy summary check icon"),
  t("status-success-text", "surface-card", "in stock"),
  t("status-success-text", "surface-page", "success text on page"),
  t("status-success-text", "status-success-soft", "success alert text"),
  t("status-warning-text", "surface-card", "low stock / expected"),
  t("status-warning-text", "surface-page", "warning text on page"),
  t("status-warning-text", "status-warning-soft", "warning alert text"),
  t("status-danger-text", "surface-card", "out of stock / errors"),
  t("status-danger-text", "surface-page", "error text on page"),
  t("status-danger-text", "status-danger-soft", "error alert text"),
  t("text-primary", "status-success-soft", "body text in success alert"),
  t("text-primary", "status-warning-soft", "body text in warning alert"),
  t("text-primary", "status-danger-soft", "body text in error alert"),
  t("status-on-success", "status-success", '"New" badge'),
  t("status-on-warning", "status-warning", "warning badge"),
  t("status-on-danger", "status-danger", "discount badge"),
  ui("brand-primary", "surface-card", "primary button edge on card"),
  ui("brand-highlight", "brand-primary-dark", "highlight on header bar"),
  ui("brand-highlight", "surface-dark", "footer contact icons"),
  ui("focus-ring", "surface-card", "focus outline on card"),
  ui("focus-ring", "surface-page", "focus outline on page"),
  ui("focus-ring-inverse", "surface-dark", "focus outline in footer, compare tray, dark toast"),
  ui("focus-ring-inverse", "surface-dark-2", "focus outline on footer service strip"),
  ui("focus-ring-inverse", "brand-primary-dark", "focus outline on header bar"),
  ui("focus-ring-inverse", "surface-hero", "focus outline on home and campaign hero"),
  ui("border-strong", "surface-card", "input border"),
  ui("rating", "surface-card", "rating stars"),
];

/**
 * Tokens that carry Figma's exact value although it is below AA in some
 * pairs: token -> the Figma variable's value per appearance (the same in
 * every theme mode; the tests check them against the export). Figma wins
 * (owner, 4 Dec 2026), so a failure is advisory while the token still has
 * exactly this value. Any other value stays in the gate.
 */
export const FIGMA_WINS: Readonly<Record<string, Record<Appearance, string>>> = {
  "text-muted": { light: "#64748B", dark: "#94A3B8" },
  "status-success": { light: "#16A34A", dark: "#16A34A" },
  "status-success-text": { light: "#16A34A", dark: "#16A34A" },
  "status-danger-text": { light: "#DC2626", dark: "#DC2626" },
};

/**
 * Raw Figma values (no Figma variable) that win although below AA: token -> value, both
 * appearances. Advisory only while the token has exactly this value; any other value is gated.
 */
export const RAW_WINS: Readonly<Record<string, string>> = {
  // Figma frame 198:242: the orange home promo banner gradient.
  "promo-orange-from": "#F97316",
  "promo-orange-to": "#EA580C",
};

export interface ContrastResult extends ContrastPair {
  fgValue: string;
  bgValue: string;
  ratio: number;
  pass: boolean;
}

/**
 * Check every pair against resolved colours (token name -> hex).
 * `gate` lists the failures that must block a build: text pairs only.
 * Non-text pairs are advisory (lead decision 3 Dec 2026), and so are pairs
 * that use a FIGMA_WINS or RAW_WINS token at its Figma value for this appearance.
 */
export function checkContrast(
  colors: Readonly<Record<string, string>>,
  appearance: Appearance,
  pairs: readonly ContrastPair[] = CONTRAST_PAIRS,
) {
  const results: ContrastResult[] = pairs.map((p) => {
    const fgValue = colors[p.fg];
    const bgValue = colors[p.bg];
    if (!fgValue || !bgValue) throw new Error(`missing colour for ${p.fg} / ${p.bg}`);
    const ratio = Math.round(contrastRatio(fgValue, bgValue) * 100) / 100;
    return { ...p, fgValue, bgValue, ratio, pass: ratio >= p.min };
  });
  const failures = results.filter((r) => !r.pass);
  const figmaWins = (token: string) =>
    FIGMA_WINS[token]?.[appearance] === colors[token]!.toUpperCase() ||
    RAW_WINS[token] === colors[token]!.toUpperCase();
  const blocks = (r: ContrastResult) => r.kind === "text" && !figmaWins(r.fg) && !figmaWins(r.bg);
  return {
    results,
    failures,
    gate: failures.filter(blocks),
    advisory: failures.filter((r) => !blocks(r)),
  };
}
