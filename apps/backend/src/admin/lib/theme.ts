import { DEFAULT_ON_FLAGS, type ThemeSettings } from "@technova/clients/settings";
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
  security_builder: {
    label: { en: "Security builder", bn: "সিকিউরিটি বিল্ডার" },
    help: {
      en: "The door access and attendance builder. Keep it off: its pages are not ready yet.",
      bn: "দরজার অ্যাক্সেস ও হাজিরার বিল্ডার। বন্ধ রাখুন: এর পেজগুলো এখনো তৈরি হয়নি।",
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
  store_pickup: {
    label: { en: "Store pickup", bn: "স্টোর পিকআপ" },
    help: {
      en: "Lets shoppers collect orders at the showroom and pay there. Off: checkout offers home delivery only; orders already placed for pickup are not changed.",
      bn: "গ্রাহকরা শোরুম থেকে অর্ডার নিতে ও সেখানে টাকা দিতে পারেন। বন্ধ থাকলে চেকআউটে শুধু হোম ডেলিভারি থাকে; আগে দেওয়া পিকআপ অর্ডার বদলায় না।",
    },
  },
  wishlist: {
    label: { en: "Wishlist", bn: "উইশলিস্ট" },
    help: {
      en: "The heart in the header, on product cards and product pages, and the account's wishlist page. Switching it off keeps every saved item. Price-drop alerts already set from the wishlist keep working and can be cancelled under Account → Alerts.",
      bn: "হেডার, পণ্যের কার্ড ও পণ্যের পেজের হার্ট এবং অ্যাকাউন্টের উইশলিস্ট পেজ। বন্ধ করলেও সেভ করা সব পণ্য থেকে যায়। উইশলিস্ট থেকে চালু করা দাম কমার অ্যালার্ট চলতে থাকে এবং অ্যাকাউন্ট → অ্যালার্ট থেকে বাতিল করা যায়।",
    },
  },
  compare: {
    label: { en: "Compare products", bn: "পণ্য তুলনা" },
    help: {
      en: "The compare icon in the header, the Compare buttons on product cards and product pages, and the compare page. Your X vs Y pages stay.",
      bn: "হেডারের তুলনা আইকন, পণ্যের কার্ড ও পণ্যের পেজের তুলনা বাটন এবং তুলনার পেজ। আপনার X বনাম Y পেজগুলো থাকে।",
    },
  },
  reviews: {
    label: { en: "Product reviews", bn: "পণ্যের রিভিউ" },
    help: {
      en: "The star rating under the product name, the Reviews tab and the rating search engines show. Switching it off keeps every review; staff can still moderate them.",
      bn: "পণ্যের নামের নিচের স্টার রেটিং, রিভিউ ট্যাব এবং সার্চ ইঞ্জিনে দেখানো রেটিং। বন্ধ করলেও সব রিভিউ থেকে যায়; স্টাফ তখনও সেগুলো যাচাই করতে পারেন।",
    },
  },
  qna: {
    label: { en: "Product questions & answers", bn: "পণ্যের প্রশ্ন ও উত্তর" },
    help: {
      en: "The Questions tab on product pages, where shoppers ask and you answer. Switching it off keeps every question and answer.",
      bn: "পণ্যের পেজের প্রশ্ন ট্যাব, যেখানে গ্রাহক প্রশ্ন করেন ও আপনি উত্তর দেন। বন্ধ করলেও সব প্রশ্ন ও উত্তর থেকে যায়।",
    },
  },
  bangla_site: {
    label: { en: "Bangla site (/bn)", bn: "বাংলা সাইট (/bn)" },
    help: {
      en: "Shows the Bangla version of the shop at /bn and the language switch. When off, /bn pages send shoppers to the same page in English and search engines get the English pages only. The admin stays in both languages.",
      bn: "/bn ঠিকানায় দোকানের বাংলা সংস্করণ ও ভাষা পরিবর্তনের সুইচ দেখায়। বন্ধ থাকলে /bn পেজগুলো গ্রাহককে একই পেজের ইংরেজি সংস্করণে পাঠায় এবং সার্চ ইঞ্জিন শুধু ইংরেজি পেজ পায়। অ্যাডমিন দুই ভাষাতেই থাকে।",
    },
  },
};

/**
 * A flag as the shop reads it: a saved value, else on for a flag added after themes were
 * published (`DEFAULT_ON_FLAGS`, issue 1434), else off.
 */
export function flagOn(flags: Partial<ThemeSettings["flags"]>, flag: keyof ThemeSettings["flags"]) {
  const value = flags[flag];
  return typeof value === "boolean"
    ? value
    : (DEFAULT_ON_FLAGS as readonly string[]).includes(flag);
}

/** `theme` with each default-on flag it has no value for filled in as on. */
export function withDefaultOnFlags<T extends { flags: Partial<ThemeSettings["flags"]> }>(
  theme: T,
): T {
  const missing = DEFAULT_ON_FLAGS.filter((f) => typeof theme.flags[f] !== "boolean");
  if (!missing.length) return theme;
  return {
    ...theme,
    flags: { ...theme.flags, ...Object.fromEntries(missing.map((f) => [f, true])) },
  };
}

/**
 * The Bangla site switch is a long-term decision, not a quick test (lead, 19 Dec 2026): shown under
 * the switch, and confirmed before a draft, publish or rollback changes it.
 */
export const BANGLA_SITE_WARNING: Text = {
  en: "Turning this off removes the Bangla pages from Google; after turning it back on, Google can take weeks to list them again.",
  bn: "এটি বন্ধ করলে বাংলা পেজগুলো Google থেকে সরে যায়; আবার চালু করার পর Google-এ সেগুলো আবার দেখাতে কয়েক সপ্তাহ লাগতে পারে।",
};

/**
 * The feature switches the screen offers: every flag, except the Bangla site for a client built
 * without Bangla (client.json `features.bangla` false, the default theme's seed): there is no /bn
 * to switch on.
 */
export function shownFlags(defaults: ThemeSettings): (keyof ThemeSettings["flags"])[] {
  const all = Object.keys(FLAG_NAMES) as (keyof ThemeSettings["flags"])[];
  return all.filter((flag) => flag !== "bangla_site" || defaults.flags.bangla_site !== false);
}

type FlagsOf = { flags: Partial<ThemeSettings["flags"]> };

/** Whether `next` turns the Bangla site on or off compared with `current` (a missing value is on). */
export function banglaSiteChanges(next: FlagsOf, current: FlagsOf): boolean {
  return flagOn(next.flags, "bangla_site") !== flagOn(current.flags, "bangla_site");
}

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

type Choice = { label: Text; help: Text };

/**
 * Layout switches (issues 361–363), each a designed option in Figma. `default` is what a theme
 * saved before the switch existed shows (the look the shop had).
 */
export const LAYOUT_CHOICES = {
  header: {
    title: { en: "Header style (desktop)", bn: "হেডারের ধরন (ডেস্কটপ)" },
    help: {
      en: "The top of every page on computers. Phones and tablets keep the same header.",
      bn: "কম্পিউটারে প্রতিটি পেজের উপরের অংশ। ফোন ও ট্যাবলেটে হেডার একই থাকে।",
    },
    default: "v2",
    options: {
      v2: {
        label: { en: "v2 · Mega menu + search", bn: "v2 · মেগা মেনু + সার্চ" },
        help: {
          en: "Dark bar with the search, and a menu panel under each category.",
          bn: "সার্চসহ গাঢ় বার, প্রতিটি ক্যাটাগরির নিচে মেনু প্যানেল।",
        },
      },
      v1: {
        label: { en: "V1 · Browse categories", bn: "V1 · সব ক্যাটাগরি" },
        help: {
          en: "White bar with the search, and a colour bar with one button that lists every category.",
          bn: "সার্চসহ সাদা বার, আর রঙিন বারে একটি বাটন যা সব ক্যাটাগরি দেখায়।",
        },
      },
    },
  },
  home_layout: {
    title: { en: "Home layout", bn: "হোম পেজের লেআউট" },
    help: {
      en: "The order and weight of the home page sections. Your products, offers and photos stay the same.",
      bn: "হোম পেজের অংশগুলোর ক্রম ও গুরুত্ব। আপনার পণ্য, অফার ও ছবি একই থাকে।",
    },
    default: "a",
    options: {
      a: {
        label: { en: "A · Classic grid", bn: "A · ক্লাসিক গ্রিড" },
        help: {
          en: "Category icons, service highlights and the flash deal under the hero.",
          bn: "হিরোর নিচে ক্যাটাগরি আইকন, সার্ভিসের তথ্য ও ফ্ল্যাশ ডিল।",
        },
      },
      b: {
        label: { en: "B · Editorial", bn: "B · এডিটোরিয়াল" },
        help: {
          en: "Large category photos and fewer rows: no flash deal or promo banners.",
          bn: "বড় ক্যাটাগরি ছবি ও কম সারি: ফ্ল্যাশ ডিল বা প্রোমো ব্যানার নেই।",
        },
      },
      c: {
        label: { en: "C · Deals first", bn: "C · আগে ডিল" },
        help: {
          en: "A sale bar above the header, the flash deal first, and your first three hero slides as small offer tiles instead of the hero. For price-driven shoppers.",
          bn: "হেডারের উপরে সেল বার, প্রথমে ফ্ল্যাশ ডিল, আর হিরোর বদলে আপনার প্রথম তিনটি হিরো স্লাইড ছোট অফার টাইল হিসেবে। দাম দেখে কেনা গ্রাহকদের জন্য।",
        },
      },
    },
  },
  login: {
    title: { en: "Sign-in page", bn: "সাইন-ইন পেজ" },
    help: {
      en: "The look of the sign-in, register and password pages on computers.",
      bn: "কম্পিউটারে সাইন-ইন, রেজিস্টার ও পাসওয়ার্ড পেজের চেহারা।",
    },
    default: "c",
    options: {
      c: {
        label: { en: "C · In-site", bn: "C · সাইটের ভেতরে" },
        help: {
          en: "The form card first, with a dark panel of your products beside it.",
          bn: "আগে ফর্ম কার্ড, পাশে আপনার পণ্যের গাঢ় প্যানেল।",
        },
      },
      a: {
        label: { en: "A · Classic", bn: "A · ক্লাসিক" },
        help: {
          en: "A dark panel with your tagline and benefits, the form card beside it.",
          bn: "আপনার ট্যাগলাইন ও সুবিধাসহ গাঢ় প্যানেল, পাশে ফর্ম কার্ড।",
        },
      },
      b: {
        label: { en: "B · Modern split", bn: "B · মডার্ন স্প্লিট" },
        help: {
          en: "A large photo panel, the form beside it without a card.",
          bn: "বড় ছবির প্যানেল, পাশে কার্ড ছাড়া ফর্ম।",
        },
      },
    },
  },
  heading_font: {
    title: { en: "Heading font", bn: "শিরোনামের ফন্ট" },
    help: {
      en: "The font of page and section titles. Body text stays Inter; Bangla text and ৳ stay Hind Siliguri.",
      bn: "পেজ ও অংশের শিরোনামের ফন্ট। সাধারণ লেখা Inter থাকে; বাংলা লেখা ও ৳ Hind Siliguri থাকে।",
    },
    default: "inter",
    options: {
      inter: {
        label: { en: "Inter", bn: "Inter" },
        help: { en: "The same font as the body text.", bn: "সাধারণ লেখার একই ফন্ট।" },
      },
      poppins: {
        label: { en: "Poppins", bn: "Poppins" },
        help: { en: "Rounded and friendly.", bn: "গোলাকার ও বন্ধুসুলভ।" },
      },
      montserrat: {
        label: { en: "Montserrat", bn: "Montserrat" },
        help: { en: "Wide and modern.", bn: "চওড়া ও আধুনিক।" },
      },
    },
  },
} as const satisfies {
  [K in LayoutKey]: {
    title: Text;
    help: Text;
    default: ThemeSettings[K];
    options: Record<ThemeSettings[K], Choice>;
  };
};
export type LayoutKey = "header" | "home_layout" | "login" | "heading_font";
export const LAYOUT_KEYS = Object.keys(LAYOUT_CHOICES) as LayoutKey[];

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
  value: StoredTheme;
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
 * A theme as stored: one saved before a switch existed has no value for it (`hero` and the
 * layout switches read as their defaults).
 */
export type StoredTheme = Omit<ThemeSettings, "hero" | LayoutKey | "flags"> &
  Partial<Pick<ThemeSettings, "hero" | LayoutKey>> & { flags: Partial<ThemeSettings["flags"]> };

/**
 * Two themes are the same look when every choice matches, reading a missing `hero` as A, a
 * missing layout switch as its default and a missing optional flag as off (on for a default-on
 * flag), so a theme saved before a switch existed is not a "change".
 */
export function sameTheme(a: StoredTheme | null | undefined, b: StoredTheme | null | undefined) {
  if (!a || !b) return a === b;
  const norm = (t: StoredTheme) => ({
    palette: t.palette,
    hero: t.hero ?? "a",
    ...Object.fromEntries(LAYOUT_KEYS.map((k) => [k, t[k] ?? LAYOUT_CHOICES[k].default])),
    flags: Object.fromEntries(
      Object.keys(FLAG_NAMES)
        .sort()
        .map((k) => [k, flagOn(t.flags, k as keyof ThemeSettings["flags"])]),
    ),
    // An empty slot and a missing `logos` are the same look (the built-in logo).
    logos: LOGO_SLOTS.map((s) => t.logos?.[s]?.url ?? null),
  });
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
}

/** Logo slots (issue 357, Figma A08): what each is for, shown on the slot. */
export type LogoSlot = keyof NonNullable<ThemeSettings["logos"]>;
export const LOGO_SLOTS: LogoSlot[] = ["light", "dark", "footer", "mark"];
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
  mark: {
    label: { en: "Square mark (icon)", bn: "বর্গাকার মার্ক (আইকন)" },
    help: {
      en: "The browser tab icon and the app icon on phones. Square, at least 512 x 512 px. Changes when published (not in a preview).",
      bn: "ব্রাউজার ট্যাবের আইকন ও ফোনের অ্যাপ আইকন। বর্গাকার, কমপক্ষে 512 x 512 px। প্রকাশ করলে বদলায় (প্রিভিউতে নয়)।",
    },
    dark: false,
  },
};
/** The server's limit for a logo (2 MB). */
export const MAX_LOGO_BYTES = 2 * 1024 * 1024;
/** What a logo may be (the server checks the bytes; SVG is not accepted). */
export const LOGO_ACCEPT = "image/png,image/webp,image/jpeg";

/** The version a live theme came from: the newest version with the same look, if any. */
export function liveVersion(versions: ThemeVersion[], live: StoredTheme | null) {
  return versions.find((v) => sameTheme(v.value, live))?.version ?? null;
}
