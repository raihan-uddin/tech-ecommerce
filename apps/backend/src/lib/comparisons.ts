import type { MedusaContainer } from "@medusajs/framework/types";
import { MedusaError, Modules, ProductStatus } from "@medusajs/framework/utils";
import { COMPARISON_MODULE } from "../modules/comparison";
import type ComparisonModuleService from "../modules/comparison/service";
import { publicStaffName } from "./staff-name";

// "X vs Y" comparison pages (issue 194; technical-seo-spec §2): staff pick two products and write
// a short verdict in English and বাংলা, with an author byline. The page lives at
// `/compare/{a}-vs-{b}` (the products' current handles, in the order staff entered them); the
// storefront sends the reverse order there with a 301. Shown while published and both products
// are published; the storefront also keeps it out of search unless both products are indexable.

/** Most comparisons one installation keeps (the storefront loads them all, like filter pages). */
export const MAX_COMPARISONS = 500;
/** Verdict length per language (a short answer, not an article). */
export const VERDICT_MAX = 1500;

export type Verdict = { en: string; bn: string };

/** Text in both languages (Bangla may be empty: the storefront then shows nothing on /bn). */
export type L10nText = { en: string; bn: string };
export type L10nList = { en: string[]; bn: string[] };
export const BADGES = ["best_value", "best_performance"] as const;
export type Badge = (typeof BADGES)[number];

/** One product's side of the page (F-49 252:60422). */
export type SideContent = {
  pros: L10nList;
  cons: L10nList;
  /** "Best for esports, students …": one line under the price. */
  best_for: L10nText;
  badge: Badge | null;
};

/** The page's written content (issue 194): the staff's own words, not the product's. */
export type ComparisonContent = {
  a: SideContent;
  b: SideContent;
  /** The "Our verdict" card: the longer answer below the specs. */
  our_verdict: L10nText;
  /** The author card: "Senior Hardware Reviewer" and one or two sentences. */
  author_role: L10nText;
  author_bio: L10nText;
};

/** Limits per field (characters, list items). */
export const CONTENT_LIMITS = {
  item: 160,
  items: 8,
  bestFor: 160,
  ourVerdict: 3000,
  role: 80,
  bio: 300,
} as const;

type ProductRef = { id: string; handle: string; title: string; status: string };

export type ComparisonView = {
  id: string;
  product_a_id: string;
  product_b_id: string;
  /** As they are now; null when the product was deleted. */
  product_a: { handle: string; title: string } | null;
  product_b: { handle: string; title: string } | null;
  /** Locale-free page path, or null when a product is gone. */
  path: string | null;
  verdict: Verdict;
  author_name: string;
  author_url: string | null;
  content: ComparisonContent | null;
  published: boolean;
  /** The shop shows it: published and both products published. */
  live: boolean;
  updated_at: string;
};

/** A live page as the Store API returns it (handles, not ids). */
export type StoreComparison = {
  path: string;
  product_a: string;
  product_b: string;
  /** The products' names, for links to the page ("Related comparisons"). */
  title_a: string;
  title_b: string;
  verdict: Verdict;
  /** Null when the saved name cannot be shown (issue 1736): the page then shows the shop's name. */
  author_name: string | null;
  author_url: string | null;
  /** The page's written content, or null (not written yet). */
  content: ComparisonContent | null;
  updated_at: string;
};

export const comparisonPath = (a: string, b: string) => `/compare/${a}-vs-${b}`;

/** The saved comparisons, oldest first, with their products' current handle, name and status. */
export async function listComparisonViews(
  container: MedusaContainer,
  filter: { id?: string } = {},
): Promise<ComparisonView[]> {
  const rows = await container
    .resolve<ComparisonModuleService>(COMPARISON_MODULE)
    .listComparisons(filter, { order: { created_at: "ASC" }, take: null });
  if (!rows.length) return [];
  const ids = [...new Set(rows.flatMap((r) => [r.product_a_id, r.product_b_id]))];
  const products = (await container
    .resolve(Modules.PRODUCT)
    .listProducts(
      { id: ids },
      { select: ["id", "handle", "title", "status"], take: null },
    )) as ProductRef[];
  const byId = new Map(products.map((p) => [p.id, p]));
  const ref = (p: ProductRef | undefined) => (p ? { handle: p.handle, title: p.title } : null);

  return rows.map((row) => {
    const a = byId.get(row.product_a_id);
    const b = byId.get(row.product_b_id);
    return {
      id: row.id,
      product_a_id: row.product_a_id,
      product_b_id: row.product_b_id,
      product_a: ref(a),
      product_b: ref(b),
      path: a && b ? comparisonPath(a.handle, b.handle) : null,
      verdict: row.verdict as Verdict,
      author_name: row.author_name,
      author_url: row.author_url,
      content: (row.content as ComparisonContent | null) ?? null,
      published: row.published,
      live:
        row.published &&
        a?.status === ProductStatus.PUBLISHED &&
        b?.status === ProductStatus.PUBLISHED,
      updated_at: new Date(row.updated_at).toISOString(),
    };
  });
}

/** The pages the shop shows: what `GET /store/comparisons` returns. */
export async function listStoreComparisons(container: MedusaContainer): Promise<StoreComparison[]> {
  return (await listComparisonViews(container))
    .filter((c) => c.live)
    .map((c) => ({
      path: c.path!,
      product_a: c.product_a!.handle,
      product_b: c.product_b!.handle,
      title_a: c.product_a!.title,
      title_b: c.product_b!.title,
      verdict: c.verdict,
      author_name: publicStaffName(c.author_name),
      author_url: publicStaffName(c.author_name) && c.author_url,
      content: c.content,
      updated_at: c.updated_at,
    }));
}

const invalid = (message: string) => new MedusaError(MedusaError.Types.INVALID_DATA, message);

/** The verdict as plain text in both languages: trimmed, not empty, no markup, not too long. */
export function checkedVerdict(verdict: { en: string; bn: string }): Verdict {
  const out = { en: verdict.en.trim(), bn: verdict.bn.trim() };
  for (const [lang, text] of Object.entries(out)) {
    const name = lang === "en" ? "English" : "Bangla";
    if (!text) throw invalid(`Write the ${name} verdict.`);
    if (text.length > VERDICT_MAX) {
      throw invalid(`The ${name} verdict is longer than ${VERDICT_MAX} characters.`);
    }
    if (/[<>]/.test(text)) throw invalid(`The ${name} verdict must be plain text.`);
  }
  return out;
}

// Written content is shown as text (React escapes it), so "<" and ">" are allowed: "4MP > 2MP"
// is honest copy. Only the length is limited.
function checkedText(value: unknown, max: number, what: string): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (text.length > max) throw invalid(`${what} is longer than ${max} characters.`);
  return text;
}

function checkedList(value: unknown, what: string): string[] {
  const list = (Array.isArray(value) ? value : [])
    .map((x) => (typeof x === "string" ? x.trim() : ""))
    .filter(Boolean);
  if (list.length > CONTENT_LIMITS.items) {
    throw invalid(`${what}: at most ${CONTENT_LIMITS.items} lines.`);
  }
  return list.map((x, i) => checkedText(x, CONTENT_LIMITS.item, `${what}, line ${i + 1}`));
}

type Loose = Record<string, unknown>;
const obj = (v: unknown): Loose => (v && typeof v === "object" ? (v as Loose) : {});
const both = <T>(v: unknown, check: (x: unknown, lang: string) => T) => ({
  en: check(obj(v).en, "English"),
  bn: check(obj(v).bn, "Bangla"),
});

/**
 * The page's written content, checked: text, trimmed, within the limits, empty lines
 * dropped, and the two products never carry the same badge. `null` clears it (the page then
 * shows the products' own pros and cons and stays out of search).
 */
export function checkedContent(raw: unknown): ComparisonContent | null {
  if (raw === null || raw === undefined) return null;
  const side = (v: unknown, name: string): SideContent => {
    const s = obj(v);
    const badge = s.badge ?? null;
    if (badge !== null && !BADGES.includes(badge as Badge)) {
      throw invalid(`${name}: unknown badge.`);
    }
    return {
      pros: both(s.pros, (x, lang) => checkedList(x, `${name} pros (${lang})`)),
      cons: both(s.cons, (x, lang) => checkedList(x, `${name} cons (${lang})`)),
      best_for: both(s.best_for, (x, lang) =>
        checkedText(x, CONTENT_LIMITS.bestFor, `${name} "Best for" (${lang})`),
      ),
      badge: badge as Badge | null,
    };
  };
  const c = obj(raw);
  const content: ComparisonContent = {
    a: side(c.a, "First product"),
    b: side(c.b, "Second product"),
    our_verdict: both(c.our_verdict, (x, lang) =>
      checkedText(x, CONTENT_LIMITS.ourVerdict, `Our verdict (${lang})`),
    ),
    author_role: both(c.author_role, (x, lang) =>
      checkedText(x, CONTENT_LIMITS.role, `Author role (${lang})`),
    ),
    author_bio: both(c.author_bio, (x, lang) =>
      checkedText(x, CONTENT_LIMITS.bio, `Author description (${lang})`),
    ),
  };
  if (content.a.badge && content.a.badge === content.b.badge) {
    throw invalid("Give each badge to one product only.");
  }
  return content;
}

/** The author is public: a name, never an email address or a user id (issue 1736). */
export function checkedAuthorName(name: string): string {
  const shown = publicStaffName(name);
  if (!shown) {
    throw invalid("The author name cannot be an email address or a user id: customers see it.");
  }
  return shown;
}

/** An author link must be an https address (it is shown on the public page). */
export function checkedAuthorUrl(url: string | null | undefined): string | null {
  const value = url?.trim();
  if (!value) return null;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw invalid("The author link must be a full https address.");
  }
  if (parsed.protocol !== "https:") throw invalid("The author link must be a full https address.");
  return parsed.toString();
}
