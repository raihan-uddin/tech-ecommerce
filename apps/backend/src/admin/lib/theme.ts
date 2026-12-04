import type { ThemeSettings } from "@technova/clients/settings";
import type { Text } from "./i18n";
import type { MyPermissions } from "./permissions";

// Theme & Layout screen (issue 358). Every control picks from a fixed list; the server checks the
// same lists (`@technova/clients/settings`) and the shop's own palettes on save.

export type { ThemeSettings };
export type Palette = { id: string; label: string; figmaMode: string };
export type ThemeOptions = { palettes: Palette[]; defaults: ThemeSettings };

export const RADIUS_NAMES: Record<ThemeSettings["radius"], Text> = {
  sharp: { en: "Sharp (8px)", bn: "কম গোল (8px)" },
  rounded: { en: "Rounded (12px)", bn: "গোল (12px)" },
  soft: { en: "Soft (16px)", bn: "বেশি গোল (16px)" },
};
/** Card corner in px, for the preview only (the storefront uses the radius tokens). */
export const RADIUS_PX: Record<ThemeSettings["radius"], number> = {
  sharp: 8,
  rounded: 12,
  soft: 16,
};
export const CARD_STYLE_NAMES: Record<ThemeSettings["card_style"], Text> = {
  elevated: { en: "Border and soft shadow", bn: "বর্ডার ও হালকা শ্যাডো" },
  flat: { en: "Border only", bn: "শুধু বর্ডার" },
};
export const HEADING_FONT_NAMES: Record<ThemeSettings["heading_font"], string> = {
  inter: "Inter",
  poppins: "Poppins",
  montserrat: "Montserrat",
};
export const FLAG_NAMES: Record<keyof ThemeSettings["flags"], { label: Text; help: Text }> = {
  installation: {
    label: { en: "Installation service", bn: "ইনস্টলেশন সার্ভিস" },
    help: {
      en: "Shows the installation wording on product pages, the home page and the footer.",
      bn: "প্রোডাক্ট পেজ, হোম পেজ ও ফুটারে ইনস্টলেশনের লেখা দেখায়।",
    },
  },
  shopper_dark_mode: {
    label: { en: "Dark mode for shoppers", bn: "ক্রেতাদের জন্য ডার্ক মোড" },
    help: {
      en: "Adds a light / dark switch to the shop's header.",
      bn: "দোকানের হেডারে লাইট / ডার্ক সুইচ যোগ করে।",
    },
  },
};

/** The four colours a palette card shows, plus the text colours for the preview buttons. */
export const SWATCH_VARIABLES = {
  primary: "brand/primary",
  primaryDark: "brand/primary-dark",
  accent: "brand/accent",
  highlight: "brand/highlight",
  onPrimary: "brand/on-primary",
  onAccent: "brand/on-accent",
} as const;
export type Swatches = Record<keyof typeof SWATCH_VARIABLES, string>;

type FigmaExport = {
  collections: {
    name: string;
    variables: { name: string; valuesByMode: Record<string, unknown> }[];
  }[];
};

/**
 * A palette's colours, read from the Figma variable export (`packages/tokens/figma`): these
 * `brand/*` variables hold one plain colour per mode. Null when the mode is not in the export.
 */
export function swatches(figma: FigmaExport, figmaMode: string): Swatches | null {
  const variables = figma.collections.find((c) => c.name === "Theme Colors")?.variables ?? [];
  const out: Record<string, string> = {};
  for (const [key, name] of Object.entries(SWATCH_VARIABLES)) {
    const value = variables.find((v) => v.name === name)?.valuesByMode[figmaMode];
    if (typeof value !== "string") return null;
    out[key] = value;
  }
  return out as Swatches;
}

/** What the signed-in role may do here (the server enforces both). */
export function themeAccess(me: MyPermissions | undefined) {
  const has = (k: string) => !!me?.permissions.includes(k);
  return { view: has("theme.view"), publish: has("theme.edit") && has("theme.publish") };
}
