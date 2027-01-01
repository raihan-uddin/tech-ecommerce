// Semantic colour tokens: what apps and packages/ui use.
//
// Each token says where its value comes from:
//   figma  a variable in figma/variables.json (resolved per theme and appearance)
//   ref    another semantic token
//   value  a code-side value; only for contrast fixes and tokens Figma lacks.
//          Every one carries `note`, pointing at docs/design/design-system.md.
//   mix    `of` mixed over `over` (amount 0..1), computed at build time
//   alpha  `of` with an alpha channel
// A token may give one source for both appearances or `{ light, dark }`.
//
// Runtime CSS variable: `--tn-<name>`. Tailwind colour name: `tailwind`
// (e.g. bg-brand-primary, text-fg-muted, border-line-strong).

export type Appearance = "light" | "dark";

export type Source =
  | { figma: string }
  | { ref: string }
  | { value: string }
  | { mix: { of: string; over: string; amount: number } }
  | { alpha: { of: string; amount: number } };

export interface ColorTokenDef {
  name: string;
  tailwind: string;
  source: Source | { light: Source; dark: Source };
  use: string;
  /** Set when the value deliberately differs from Figma (code-side fix). */
  note?: string;
}

const FIX = "not in Figma: contrast fix, see docs/design/design-system.md §8";
const NEW = "not in Figma yet: see docs/design/design-system.md §3.2";
const RAW = "raw value in the Figma frames, no variable yet";
// Figma's orange campaign gradient (198:242), the same for every client. White text on it is
// below AA (2.8:1 and 3.6:1); Figma wins (owner, 4 Dec 2026): advisory in the contrast gate
// only at exactly these values (RAW_WINS in contrast.ts).
// Owner decision 1 Jan 2027 (issue 2400): muted text and the status colours pass AA on their
// real backgrounds, with the smallest change from Figma's values; Figma is to be updated.
const AA_2400 = `${FIX}; owner decision 1 Jan 2027, issue 2400`;
const PROMO_ORANGE = `${RAW}; below AA with white text, exempt at Figma's value only`;

export const COLOR_TOKENS: readonly ColorTokenDef[] = [
  // brand
  {
    name: "brand-primary",
    tailwind: "brand-primary",
    source: { figma: "brand/primary" },
    use: "Primary button, selected states, active pagination",
  },
  {
    name: "brand-primary-dark",
    tailwind: "brand-primary-dark",
    source: { figma: "brand/primary-dark" },
    use: "Header bar background",
  },
  {
    name: "brand-primary-soft",
    tailwind: "brand-primary-soft",
    source: { figma: "brand/primary-soft" },
    use: "Info badge, selected chip, icon circles",
  },
  {
    name: "brand-primary-text",
    tailwind: "brand-primary-text",
    source: { figma: "brand/primary-text" },
    use: "Links, ghost button, text on primary-soft",
  },
  {
    name: "brand-on-primary",
    tailwind: "brand-on-primary",
    source: { figma: "brand/on-primary" },
    use: "Text and icons on primary",
  },
  {
    name: "brand-accent",
    tailwind: "brand-accent",
    source: { figma: "brand/accent" },
    use: "Buy / commit buttons only (rule G1)",
  },
  {
    name: "brand-accent-soft",
    tailwind: "brand-accent-soft",
    source: { figma: "brand/accent-soft" },
    use: "Accent badge background",
  },
  {
    name: "brand-accent-text",
    tailwind: "brand-accent-text",
    source: { figma: "brand/accent-text" },
    use: "Product price, accent badge text",
  },
  {
    name: "brand-on-accent",
    tailwind: "brand-on-accent",
    source: { figma: "brand/on-accent" },
    use: "Text on accent",
  },
  {
    name: "brand-highlight",
    tailwind: "brand-highlight",
    source: { figma: "brand/highlight" },
    use: "CTA / count badge on the dark header bar",
  },
  {
    name: "brand-on-highlight",
    tailwind: "brand-on-highlight",
    source: { figma: "brand/on-highlight" },
    use: "Text on highlight",
  },
  // surfaces
  {
    name: "surface-page",
    tailwind: "surface-page",
    source: { figma: "surface/page" },
    use: "Page background, disabled inputs",
  },
  {
    name: "surface-card",
    tailwind: "surface-card",
    source: { figma: "surface/card" },
    use: "Cards, inputs, modals, secondary button",
  },
  {
    name: "surface-dark",
    tailwind: "surface-dark",
    source: { figma: "surface/dark" },
    use: "Footer, tooltip",
  },
  {
    name: "surface-dark-2",
    tailwind: "surface-dark-2",
    source: { figma: "surface/dark-2" },
    use: "Footer bottom row",
  },
  {
    name: "surface-dark-active",
    tailwind: "surface-dark-active",
    source: { mix: { of: "text-inverse", over: "surface-dark", amount: 0.12 } },
    use: "Current item on the admin rail (B · Modern 149:2448: white at 12% on the rail)",
    note: RAW,
  },
  {
    name: "surface-tile",
    tailwind: "surface-tile",
    source: {
      light: { mix: { of: "brand-primary", over: "surface-card", amount: 0.03 } },
      dark: { mix: { of: "brand-primary", over: "surface-card", amount: 0.08 } },
    },
    use: "Admin tiles and rows inside a card (B · Modern 149:2625, 148:886: #F8FAFF, a faint brand tint)",
    note: RAW,
  },
  {
    name: "promo-orange-from",
    tailwind: "promo-orange-from",
    source: { value: "#F97316" },
    use: "Home promo banner gradient (198:242); white text on it",
    note: PROMO_ORANGE,
  },
  {
    name: "promo-orange-to",
    tailwind: "promo-orange-to",
    source: { value: "#EA580C" },
    use: "Home promo banner gradient (198:242); white text on it",
    note: PROMO_ORANGE,
  },
  {
    name: "promo-teal-from",
    tailwind: "promo-teal-from",
    source: { value: "#0F766E" },
    use: "Home promo banner gradient (198:249); white text on it",
    note: RAW,
  },
  {
    name: "promo-teal-to",
    tailwind: "promo-teal-to",
    source: { value: "#115E59" },
    use: "Home promo banner gradient (198:249); white text on it",
    note: RAW,
  },
  {
    name: "promo-purple-from",
    tailwind: "promo-purple-from",
    source: { value: "#7C3AED" },
    use: "Home promo banner gradient (198:256); white text on it",
    note: RAW,
  },
  {
    name: "promo-purple-to",
    tailwind: "promo-purple-to",
    source: { value: "#5B21B6" },
    use: "Home promo banner gradient (198:256); white text on it",
    note: RAW,
  },
  {
    name: "surface-hero",
    tailwind: "surface-hero",
    source: { value: "#0B1830" },
    use: "Home hero slider and side banner base (198:8, 198:38)",
    note: RAW,
  },
  // text (Tailwind: fg-*, so classes read text-fg-muted rather than text-text-muted)
  {
    name: "text-primary",
    tailwind: "fg-primary",
    source: { figma: "text/primary" },
    use: "Body text, headings",
  },
  {
    name: "text-secondary",
    tailwind: "fg-secondary",
    source: { figma: "text/secondary" },
    use: "Specs, breadcrumb links, rating count",
  },
  {
    name: "text-muted",
    tailwind: "fg-muted",
    source: { light: { value: "#59697F" }, dark: { value: "#AEB1C6" } },
    use: "Captions, helper text, EMI line, placeholders",
    note: `${AA_2400} (Figma #64748B / #94A3B8)`,
  },
  {
    name: "text-inverse",
    tailwind: "fg-inverse",
    source: { figma: "text/inverse" },
    use: "Text on dark surfaces",
  },
  {
    name: "text-inverse-muted",
    tailwind: "fg-inverse-muted",
    source: { value: "#CBD5E1" },
    use: "Subtitles and secondary text on dark surfaces",
    note: RAW,
  },
  {
    name: "text-inverse-subtle",
    tailwind: "fg-inverse-subtle",
    source: { value: "#94A3B8" },
    use: "Inactive tab labels on dark surfaces (hero slide tabs 198:24)",
    note: RAW,
  },
  // borders (Tailwind: line-*)
  {
    name: "border-default",
    tailwind: "line-default",
    source: { figma: "border/default" },
    use: "Card borders, dividers",
  },
  {
    name: "border-strong",
    tailwind: "line-strong",
    source: { figma: "border/strong" },
    use: "Input, secondary button, stepper borders",
  },
  // status
  {
    name: "status-success",
    tailwind: "status-success",
    source: { value: "#16873C" },
    use: 'Success fill: "New" badge, in-stock dot, Delivered badge, progress',
    note: `${AA_2400} (Figma #16A34A)`,
  },
  {
    name: "status-success-text",
    tailwind: "status-success-text",
    source: { light: { value: "#167B36" }, dark: { value: "#16A74C" } },
    use: "In-stock and success text",
    note: `${AA_2400} (Figma #16A34A)`,
  },
  {
    name: "status-success-soft",
    tailwind: "status-success-soft",
    source: {
      light: { mix: { of: "status-success", over: "surface-card", amount: 0.12 } },
      dark: { mix: { of: "status-success", over: "surface-card", amount: 0.18 } },
    },
    use: "Success alert / chip background (Figma: status/success at 12%)",
    note: NEW,
  },
  {
    name: "status-on-success",
    tailwind: "status-on-success",
    source: { ref: "text-inverse" },
    use: "Text on success fill",
    note: NEW,
  },
  {
    name: "status-warning",
    tailwind: "status-warning",
    source: { figma: "status/warning" },
    use: "Warning fill, rating stars, low-stock dot",
  },
  {
    name: "status-warning-text",
    tailwind: "status-warning-text",
    source: { light: { value: "#B45309" }, dark: { value: "#FBBF24" } },
    use: "Low stock, expected, warning text",
    note: `${FIX} (Figma #F59E0B is 2.15:1 as text)`,
  },
  {
    name: "status-warning-soft",
    tailwind: "status-warning-soft",
    source: {
      light: { mix: { of: "status-warning", over: "surface-card", amount: 0.1 } },
      dark: { mix: { of: "status-warning", over: "surface-card", amount: 0.18 } },
    },
    use: "Warning alert / chip background",
    note: NEW,
  },
  {
    name: "status-on-warning",
    tailwind: "status-on-warning",
    source: { value: "#0F172A" },
    use: "Text on warning fill",
    note: NEW,
  },
  {
    name: "status-danger",
    tailwind: "status-danger",
    source: { figma: "status/danger" },
    use: "Discount badge, error border, out-of-stock dot",
  },
  {
    name: "status-danger-text",
    tailwind: "status-danger-text",
    source: { light: { value: "#D12323" }, dark: { value: "#DC6666" } },
    use: "Out of stock and error text",
    note: `${AA_2400} (Figma #DC2626)`,
  },
  {
    name: "status-danger-soft",
    tailwind: "status-danger-soft",
    source: {
      light: { mix: { of: "status-danger", over: "surface-card", amount: 0.1 } },
      dark: { mix: { of: "status-danger", over: "surface-card", amount: 0.18 } },
    },
    use: "Error alert / chip background",
    note: NEW,
  },
  {
    name: "status-on-danger",
    tailwind: "status-on-danger",
    source: { ref: "text-inverse" },
    use: "Text on danger fill",
    note: NEW,
  },
  {
    name: "status-info",
    tailwind: "status-info",
    source: { ref: "brand-primary" },
    use: "Info alert (Figma uses brand/primary)",
    note: NEW,
  },
  {
    name: "status-info-soft",
    tailwind: "status-info-soft",
    source: { ref: "brand-primary-soft" },
    use: "Info alert background",
    note: NEW,
  },
  {
    name: "status-info-text",
    tailwind: "status-info-text",
    source: { ref: "brand-primary-text" },
    use: "Info text",
    note: NEW,
  },
  // misc
  {
    name: "rating",
    tailwind: "rating",
    source: { ref: "status-warning" },
    use: "Rating stars",
    note: NEW,
  },
  {
    name: "overlay",
    tailwind: "overlay",
    source: { value: "#050B1A8C" },
    use: "Modal / drawer scrim",
    note: NEW,
  },
  {
    name: "focus-ring",
    tailwind: "focus-ring",
    source: { ref: "brand-primary-text" },
    use: "Focus outline (2px); primary-text so it stays >= 3:1 in every theme and in dark",
    note: NEW,
  },
  {
    name: "focus-ring-inverse",
    tailwind: "focus-ring-inverse",
    source: { ref: "text-inverse" },
    use: "Focus outline on dark surfaces (footer, compare tray, header bar, hero); the focus-inverse utility switches focus-ring to it inside a dark container",
    note: NEW,
  },
  {
    name: "focus-ring-soft",
    tailwind: "focus-ring-soft",
    source: { alpha: { of: "brand-primary", amount: 0.18 } },
    use: "Focus halo on inputs (Figma: 3px at 18%)",
    note: NEW,
  },
] as const;

export const COLOR_TOKEN_NAMES = COLOR_TOKENS.map((t) => t.name);
