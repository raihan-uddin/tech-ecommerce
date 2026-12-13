import type { MedusaContainer } from "@medusajs/framework/types";
import { MedusaError, Modules, ProductStatus } from "@medusajs/framework/utils";
import { COMPARISON_MODULE } from "../modules/comparison";
import type ComparisonModuleService from "../modules/comparison/service";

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
  author_name: string;
  author_url: string | null;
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
      author_name: c.author_name,
      author_url: c.author_url,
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
