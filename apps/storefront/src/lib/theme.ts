import "server-only";
import type {
  HeadingFont,
  HeaderVariant,
  HeroVariant,
  HomeLayout,
  LoginStyle,
  ThemeSettings,
} from "@technova/clients/settings";
import { themeFlagValue } from "@technova/clients/settings";
import { displayStack, isDisplayFont } from "@technova/tokens";
import type { LogoAsset, LogoSet } from "@technova/ui";
import { site } from "./site.ts";

// Theme & Layout (issue 353): the look the shop published in admin, applied on the server so
// cached pages are the same for every visitor. With nothing published (or nothing changed) the
// result is the build-time look. The page carries the CSS of that one palette only, inline
// (issue 359): no stylesheet holds palette colours, so no other palette is ever downloaded.

/** The client's palettes, id → CSS (next.config.ts), the default one included. */
const PALETTES: Record<string, string> = JSON.parse(process.env.TN_PALETTES ?? "{}");

/** Logo slots staff can upload (issue 357); `mark`: the square icon mark (issue 1423). */
export type ThemeLogoSlot = "light" | "dark" | "footer" | "mark";

export interface SiteTheme {
  /** `data-theme` on <html>. */
  palette: string;
  /** Inline CSS of the palette, the default one too (no stylesheet has palette colours). */
  css: string;
  /** Home hero version (issue 138); hero A unless the shop published B or C. */
  hero: HeroVariant;
  /** Desktop header style (issue 363): v2 unless the shop published v1. */
  header: HeaderVariant;
  /** Home layout preset (issue 362): A unless the shop published B or C. */
  homeLayout: HomeLayout;
  /** Sign-in page style (issue 363): C (in-site) unless the shop published A or B. */
  login: LoginStyle;
  /** Heading font (issue 361): Inter, the body font, unless the shop published a display font. */
  headingFont: HeadingFont;
  /** Feature flags (registry: `FEATURE_FLAGS` in @technova/clients). */
  flags: Required<ThemeSettings["flags"]>;
  /** Uploaded logos (issue 357), only the usable ones; an absent slot = the built-in logo. */
  logos: Partial<Record<ThemeLogoSlot, LogoAsset>>;
}

/**
 * Whether `url` may be shown as a logo: https on one of the client's domains or a subdomain
 * (media.<domain>, where uploads live). The backend checks the same on save; this keeps a value
 * from elsewhere (an older release, a hand edit) off the page and inside the CSP's img-src.
 */
export function isOwnImageUrl(url: unknown, domains: readonly string[] = site.domains): boolean {
  if (typeof url !== "string" || url.length > 500) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port) {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  return domains.some((d) => host === d || host.endsWith(`.${d}`));
}

/**
 * Stricter, for what this server itself fetches (the OG image's logo): https on the media host
 * only, `media.<domain>` (the R2 bucket's address, the backend's S3_FILE_URL), never the shop or
 * another subdomain.
 */
export function isMediaImageUrl(url: unknown, domains: readonly string[] = site.domains): boolean {
  if (!isOwnImageUrl(url, domains)) return false;
  const host = new URL(url as string).hostname.toLowerCase();
  return domains.some((d) => host === `media.${d}`);
}

function readLogos(raw: unknown, domains: readonly string[]): SiteTheme["logos"] {
  if (!raw || typeof raw !== "object") return {};
  const out: SiteTheme["logos"] = {};
  for (const slot of ["light", "dark", "footer", "mark"] as const) {
    const l = (raw as Record<string, unknown>)[slot] as
      { url?: unknown; width?: unknown; height?: unknown } | undefined;
    if (!l || typeof l !== "object" || !isOwnImageUrl(l.url, domains)) continue;
    const ok = (n: unknown) => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= 4096;
    if (!ok(l.width) || !ok(l.height)) continue;
    // The square mark: square and at least 512 px, as the backend checks on save.
    if (slot === "mark" && (l.width !== l.height || (l.width as number) < 512)) continue;
    out[slot] = { src: l.url as string, width: l.width as number, height: l.height as number };
  }
  return out;
}

/** `value` when it is one of `others`, else the default (anything unknown keeps today's look). */
function oneOf<D extends string, O extends string>(value: unknown, others: readonly O[], d: D) {
  return (others as readonly unknown[]).includes(value) ? (value as O) : d;
}

/**
 * CSS for a heading font other than Inter (issue 361): the switch sets the display-font token
 * (`--tn-font-display`, the tokens' stack: the face, its metric-matched fallback so the swap does
 * not move the page, then Inter and Hind Siliguri for Bangla and ৳) and h1–h3 use it. `:root:root`
 * outranks a palette's own `displayFont`, which the storefront does not apply by itself. The face
 * downloads only because a heading uses it, so only the chosen font is requested. "" for Inter:
 * the default page gets no extra CSS.
 */
export function headingFontCss(font: HeadingFont): string {
  return isDisplayFont(font)
    ? `:root:root{--tn-font-display:${displayStack(font)}}:where(h1,h2,h3){font-family:var(--tn-font-display)}`
    : "";
}

/**
 * `saved` is `storefront.theme` from the Store API. Every value is checked again here: anything
 * this build does not know (a palette from a newer release, a missing field) keeps the default.
 */
export function siteTheme(
  saved: unknown,
  palettes: Record<string, string> = PALETTES,
  defaults = {
    palette: site.theme,
    installation: site.features.installation,
    packageBuilder: site.features.packageBuilder,
    domains: site.domains as readonly string[],
    /** The build has /bn (client.json `features.bangla`); the switch can only turn it off. */
    bangla: (site.locales as readonly string[]).includes("bn"),
  },
): SiteTheme {
  const s = (saved && typeof saved === "object" ? saved : {}) as Partial<ThemeSettings>;
  const palette =
    typeof s.palette === "string" && Object.hasOwn(palettes, s.palette)
      ? s.palette
      : defaults.palette;
  const flag = (value: unknown, fallback: boolean) =>
    typeof value === "boolean" ? value : fallback;
  return {
    palette,
    css: palettes[palette] ?? "",
    hero: oneOf(s.hero, ["b", "c"], "a"),
    header: oneOf(s.header, ["v1"], "v2"),
    homeLayout: oneOf(s.home_layout, ["b", "c"], "a"),
    login: oneOf(s.login, ["a", "b"], "c"),
    headingFont: oneOf(s.heading_font, ["poppins", "montserrat"], "inter"),
    flags: {
      installation: flag(s.flags?.installation, defaults.installation),
      shopper_dark_mode: flag(s.flags?.shopper_dark_mode, false),
      package_builder: flag(s.flags?.package_builder, defaults.packageBuilder),
      security_builder: flag(s.flags?.security_builder, false),
      // Default-on switches (`DEFAULT_ON_FLAGS`): a theme saved before them keeps them on.
      store_pickup: themeFlagValue(s.flags, "store_pickup"),
      wishlist: themeFlagValue(s.flags, "wishlist"),
      compare: themeFlagValue(s.flags, "compare"),
      reviews: themeFlagValue(s.flags, "reviews"),
      qna: themeFlagValue(s.flags, "qna"),
      // Bangla site (issue 1435): default-on, and never on in a build without /bn.
      bangla_site: defaults.bangla && themeFlagValue(s.flags, "bangla_site"),
    },
    logos: readLogos(s.logos, defaults.domains ?? site.domains),
  };
}

/** `asset` scaled down (never up) to fit a `maxW` × `maxH` slot. */
export function fitLogo(asset: LogoAsset, maxW: number, maxH: number): LogoAsset {
  const scale = Math.min(1, maxW / asset.width, maxH / asset.height);
  return {
    src: asset.src,
    width: Math.max(1, Math.round(asset.width * scale)),
    height: Math.max(1, Math.round(asset.height * scale)),
  };
}

/** Header logo slot in Figma (45:16762, 17:5194): 200 × 48. */
const SLOT = { width: 200, height: 48 };

/**
 * The logos the shell shows: each uploaded slot replaces the built-in one, fitted to the 200 × 48
 * logo slot; an empty slot keeps the built-in logo. The footer uses its own upload, then the
 * dark-background one.
 */
export function themeLogoSets(
  theme: Pick<SiteTheme, "logos">,
  builtIn: LogoSet,
): { shell: LogoSet; footer: LogoSet } {
  const fit = (a: LogoAsset | undefined) => a && fitLogo(a, SLOT.width, SLOT.height);
  const light = fit(theme.logos.light) ?? builtIn.light;
  const dark = fit(theme.logos.dark) ?? builtIn.dark ?? builtIn.light;
  const footerDark = fit(theme.logos.footer) ?? dark;
  return {
    shell: { light, dark },
    footer: { light, dark: footerDark },
  };
}
