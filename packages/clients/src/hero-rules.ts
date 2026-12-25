/**
 * Dynamic hero rules (issue 139): which hero slides a visitor sees. A slide may be for an
 * audience (new visitors, returning visitors, returning visitors who viewed a category) and the
 * first slide may have an alternative that half of the visitors get (A/B).
 *
 * The home page's HTML is cached and the same for everyone (ADR 0006), so it holds the slides of
 * `EVERYONE`; the browser applies the rules after the page has loaded, from signals it keeps
 * itself (`tn_hero` in localStorage, only after the visitor accepted cookies). Nothing here is
 * read on the server per visitor.
 *
 * No dependencies on purpose: this file is part of the browser code.
 */

export const HERO_SEGMENTS = ["everyone", "new", "returning"] as const;
export type HeroSegment = (typeof HERO_SEGMENTS)[number];
export type HeroBucket = "a" | "b";

/** Who a slide is for; `category`: only returning visitors who viewed that category. */
export interface HeroAudience {
  segment: HeroSegment;
  category?: string | undefined;
}

/** What decides whether a slide shows to a visitor. A slide with neither is for everyone. */
export interface HeroRule {
  audience?: HeroAudience | undefined;
  /** One version of an A/B pair: shown to that half only. */
  bucket?: HeroBucket | undefined;
}

export interface HeroVisitor {
  segment: HeroSegment;
  viewedCategories: readonly string[];
  bucket: HeroBucket;
}

/** A visitor nothing is known about (no consent, or the server): what the cached page shows. */
export const EVERYONE: HeroVisitor = { segment: "everyone", viewedCategories: [], bucket: "a" };

/** How many slides the hero shows at once. */
export const HERO_SLIDES_SHOWN = 4;

export function heroRuleFits(rule: HeroRule, visitor: HeroVisitor): boolean {
  if (rule.bucket && rule.bucket !== visitor.bucket) return false;
  const a = rule.audience;
  if (!a || a.segment === "everyone") return true;
  if (a.segment !== visitor.segment) return false;
  return !a.category || visitor.viewedCategories.includes(a.category);
}

/** Whether any slide has a rule: without one the browser has nothing to decide. */
export const usesHeroRules = (slides: readonly HeroRule[]): boolean =>
  slides.some((s) => !!s.bucket || (!!s.audience && s.audience.segment !== "everyone"));

/**
 * The slides a visitor sees: those whose rule fits, in the saved order, at most `max`. Staff
 * decide the order: a slide for an audience shows before the slides saved after it. Never empty
 * while there is a slide for everyone: when no rule fits, the list of `EVERYONE` is used.
 */
export function selectHeroSlides<T extends HeroRule>(
  slides: readonly T[],
  visitor: HeroVisitor,
  max: number = HERO_SLIDES_SHOWN,
): T[] {
  const own = slides.filter((s) => heroRuleFits(s, visitor));
  return (own.length ? own : slides.filter((s) => heroRuleFits(s, EVERYONE))).slice(0, max);
}

// The visitor's signals, kept in the browser only.

/** How many viewed categories are remembered (the newest). */
export const VIEWED_MAX = 10;

/** The signals are dropped after this many days without a visit. */
export const SIGNALS_KEPT_DAYS = 90;

export interface HeroSignals {
  /** The Dhaka day (YYYY-MM-DD) of the first visit after consent. */
  seen: string;
  /** The Dhaka day of the latest visit: the signals expire SIGNALS_KEPT_DAYS after it. */
  last: string;
  /** Handles of the categories viewed (and their parent categories), oldest first. */
  cats: string[];
  /** The A/B half, once a first slide with an alternative was shown. */
  ab?: HeroBucket;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const HANDLE = /^[a-z0-9-]{1,100}$/;
const DAY_MS = 86_400_000;

/** The day in Asia/Dhaka, as YYYY-MM-DD. */
export function dhakaDay(now: number): string {
  // en-CA writes dates as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(now);
}

/**
 * The stored signals, or null when there are none, they are not ours, or the latest visit was
 * more than SIGNALS_KEPT_DAYS before `today` (the visitor then starts again as new).
 */
export function parseHeroSignals(
  raw: string | null | undefined,
  today: string,
): HeroSignals | null {
  let v: unknown;
  try {
    v = JSON.parse(raw ?? "null");
  } catch {
    return null;
  }
  if (!v || typeof v !== "object") return null;
  const { seen, last, cats, ab } = v as Record<string, unknown>;
  if (typeof seen !== "string" || !DAY.test(seen)) return null;
  // A record from before `last` existed counts from its first day.
  const latest = typeof last === "string" && DAY.test(last) ? last : seen;
  if (Date.parse(today) - Date.parse(latest) > SIGNALS_KEPT_DAYS * DAY_MS) return null;
  return {
    seen,
    last: latest,
    cats: (Array.isArray(cats) ? cats : [])
      .filter((c): c is string => typeof c === "string" && HANDLE.test(c))
      .slice(-VIEWED_MAX),
    ...(ab === "a" || ab === "b" ? { ab } : {}),
  };
}

/**
 * The signals after a page view on `today`. `categories`: on a category page, its handle last,
 * after its parent categories' (a sub-category view counts for its parents too).
 */
export function withVisit(
  signals: HeroSignals | null,
  today: string,
  categories: readonly string[] = [],
): HeroSignals {
  const viewed = categories.filter((c) => HANDLE.test(c));
  const cats = signals?.cats ?? [];
  return {
    ...signals,
    seen: signals?.seen ?? today,
    last: today,
    cats: viewed.length
      ? [...cats.filter((c) => !viewed.includes(c)), ...viewed].slice(-VIEWED_MAX)
      : cats,
  };
}

/**
 * The visitor the rules see, for someone who accepted cookies: "returning" from the day after
 * their first visit, "new" until then. `bucket` is their A/B half (`signals.ab` once assigned).
 */
export function heroVisitor(
  signals: HeroSignals | null,
  today: string,
  bucket: HeroBucket,
): HeroVisitor {
  return {
    segment: signals && signals.seen < today ? "returning" : "new",
    viewedCategories: signals?.cats ?? [],
    bucket,
  };
}

/**
 * Where each slide can stand for some visitor, in the saved order: `first` when no earlier slide
 * is always shown with it, `later` when an earlier slide can be shown with it. The page sends a
 * slide only in the forms it can take (the first slide is the page's h1).
 */
export function heroSlidePlaces(rules: readonly HeroRule[]): { first: boolean; later: boolean }[] {
  const restricted = (r: HeroRule) => !!r.audience && r.audience.segment !== "everyone";
  /** The two versions of an A/B pair are never shown together. */
  const together = (a: HeroRule, b: HeroRule) => !(a.bucket && b.bucket && a.bucket !== b.bucket);
  return rules.map((rule, i) => {
    const before = rules.slice(0, i).filter((r) => together(r, rule));
    return { first: !before.some((r) => !restricted(r)), later: before.length > 0 };
  });
}
