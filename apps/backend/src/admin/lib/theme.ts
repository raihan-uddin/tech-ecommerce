import type { ThemeSettings } from "@technova/clients/settings";
import type { Text } from "./i18n";
import type { MyPermissions } from "./permissions";

// Theme & Layout screen (issue 358). Only what is designed in Figma can be picked; the server
// checks the schema (`@technova/clients/settings`) and the shop's own palettes on save.

export type { ThemeSettings };
export type Palette = { id: string; label: string; figmaMode: string };
export type ThemeOptions = { palettes: Palette[]; defaults: ThemeSettings };

export const FLAG_NAMES: Record<keyof ThemeSettings["flags"], { label: Text; help: Text }> = {
  package_builder: {
    label: { en: "Package Builder", bn: "প্যাকেজ বিল্ডার" },
    help: {
      en: "Shows the CCTV Package Builder, its menu links and its prices. Switch on once the builder rules and product data are ready.",
      bn: "সিসিটিভি প্যাকেজ বিল্ডার, এর মেনু লিংক ও দাম দেখায়। বিল্ডারের নিয়ম ও পণ্যের তথ্য তৈরি হলে চালু করুন।",
    },
  },
  installation: {
    label: { en: "Installation service", bn: "ইনস্টলেশন সার্ভিস" },
    help: {
      en: "Shows the installation wording on product pages, the home page and the footer.",
      bn: "পণ্যের পেজ, হোম পেজ ও ফুটারে ইনস্টলেশনের লেখা দেখায়।",
    },
  },
  shopper_dark_mode: {
    label: { en: "Dark mode for shoppers", bn: "গ্রাহকদের জন্য ডার্ক মোড" },
    help: {
      en: "Adds a light / dark switch to the shop's header.",
      bn: "দোকানের হেডারে লাইট / ডার্ক সুইচ যোগ করে।",
    },
  },
};

/** Home hero versions (Figma 246:14417). Only the chosen one is sent to shoppers. */
export const HERO_NAMES: Record<ThemeSettings["hero"], { label: Text; help: Text }> = {
  a: {
    label: { en: "A · Slider and side banners", bn: "A · স্লাইডার ও পাশের ব্যানার" },
    help: {
      en: "Several offers in tabs, with two banners beside them.",
      bn: "ট্যাবে কয়েকটি অফার, পাশে দুটি ব্যানার।",
    },
  },
  b: {
    label: { en: "B · Photo and search", bn: "B · ছবি ও সার্চ" },
    help: {
      en: "One offer with a large search box, shortcuts and your service highlights under it.",
      bn: "একটি অফার, বড় সার্চ বক্স, শর্টকাট এবং নিচে আপনার সার্ভিসের তথ্য।",
    },
  },
  c: {
    label: { en: "C · Story", bn: "C · স্টোরি" },
    help: {
      en: "One offer as a large photo card, with the two banners beside it.",
      bn: "একটি অফার বড় ছবির কার্ডে, পাশে দুটি ব্যানার।",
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

/**
 * What the signed-in role may do here (the server enforces all three): look, save or discard a
 * draft (theme.edit), publish and roll back (theme.edit + theme.publish).
 */
export function themeAccess(me: MyPermissions | undefined) {
  const has = (k: string) => !!me?.permissions.includes(k);
  return {
    view: has("theme.view"),
    edit: has("theme.edit"),
    publish: has("theme.edit") && has("theme.publish"),
  };
}

/** Theme drafts and versions (issue 354), as `/admin/theme/draft` and `/versions` return them. */
export type ThemeDraft = {
  value: ThemeSettings;
  updated_by: string | null;
  updated_by_email: string | null;
  updated_at: string;
};
export type ThemeVersion = {
  version: number;
  value: ThemeSettings;
  note: string;
  by: string | null;
  by_email: string | null;
  at: string;
  rollback_of: number | null;
};

/** The server's note on the look that was live before the first versioned publish. */
export const LIVE_BEFORE_VERSIONS_NOTE = "Live before versions";

/** Longest version note (the server's limit too). */
export const MAX_NOTE_LENGTH = 140;

/**
 * Two themes are the same look when every choice matches, reading a missing `hero` as A and a
 * missing optional flag as off, so a theme saved before a switch existed is not a "change".
 */
export function sameTheme(
  a: ThemeSettings | null | undefined,
  b: ThemeSettings | null | undefined,
) {
  if (!a || !b) return a === b;
  const norm = (t: ThemeSettings) => ({
    palette: t.palette,
    hero: t.hero ?? "a",
    flags: Object.fromEntries(
      Object.keys(FLAG_NAMES)
        .sort()
        .map((k) => [k, Boolean((t.flags as Record<string, boolean | undefined>)[k])]),
    ),
    // An empty slot and a missing `logos` are the same look (the built-in logo).
    logos: LOGO_SLOTS.map((s) => t.logos?.[s]?.url ?? null),
  });
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
}

/** Logo slots (issue 357, Figma A08): what each is for, shown on the slot. */
export type LogoSlot = keyof NonNullable<ThemeSettings["logos"]>;
export const LOGO_SLOTS: LogoSlot[] = ["light", "dark", "footer"];
export const LOGO_NAMES: Record<LogoSlot, { label: Text; help: Text; dark: boolean }> = {
  light: {
    label: { en: "Header (light)", bn: "হেডার (লাইট)" },
    help: {
      en: "For light backgrounds: the phone header and the menu.",
      bn: "হালকা ব্যাকগ্রাউন্ডের জন্য: ফোনের হেডার ও মেনু।",
    },
    dark: false,
  },
  dark: {
    label: { en: "Header (dark)", bn: "হেডার (ডার্ক)" },
    help: {
      en: "For the dark header bar. Also the social share image and, without its own, the footer.",
      bn: "গাঢ় হেডার বারের জন্য। সোশ্যাল শেয়ারের ছবিতেও, আর আলাদা লোগো না থাকলে ফুটারেও।",
    },
    dark: true,
  },
  footer: {
    label: { en: "Footer", bn: "ফুটার" },
    help: {
      en: "For the dark footer. Empty = the dark header logo.",
      bn: "গাঢ় ফুটারের জন্য। খালি থাকলে ডার্ক হেডারের লোগো।",
    },
    dark: true,
  },
};
/** The server's limit for a logo (2 MB). */
export const MAX_LOGO_BYTES = 2 * 1024 * 1024;
/** What a logo may be (the server checks the bytes; SVG is not accepted). */
export const LOGO_ACCEPT = "image/png,image/webp,image/jpeg";

/** The version a live theme came from: the newest version with the same look, if any. */
export function liveVersion(versions: ThemeVersion[], live: ThemeSettings | null) {
  return versions.find((v) => sameTheme(v.value, live))?.version ?? null;
}
