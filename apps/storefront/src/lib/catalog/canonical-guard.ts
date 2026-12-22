import {
  canonicalHandle,
  canonicalProblem,
  type CanonicalProblem,
} from "@technova/clients/canonical-target";
import { isRedirectedToSuccessor, productNoindex, type ProductRecord } from "./products.ts";

/** What the guard looks up; the product page passes the catalogue's own readers. */
export interface CanonicalLookups {
  isCategory(handle: string): Promise<boolean>;
  product(handle: string): Promise<Pick<ProductRecord, "thumbnail" | "metadata"> | null>;
}

/** Overrides already reported, so a page that renders again logs nothing more. */
const reported = new Set<string>();

/** Tests only. */
export function resetCanonicalReports(): void {
  reported.clear();
}

/**
 * A product's canonical override, or null when it must not be used (issue 1324). Google ignores a
 * canonical that points at a noindex page, a redirect or a page that does not exist, and may drop
 * both pages, so the page falls back to its own canonical. Checked on every render, so a target
 * that changes after staff saved the override is caught too. Paths this check cannot judge (the
 * home page, categories, the shop's own pages) are kept. The first time an override is refused it
 * is logged, once per override and reason.
 */
export async function usableCanonical(
  path: string | null,
  ownHandle: string,
  look: CanonicalLookups,
  warn: (message: string) => void = console.warn,
): Promise<string | null> {
  if (!path) return null;
  const handle = canonicalHandle(path);
  if (!handle || handle === ownHandle || (await look.isCategory(handle))) return path;
  const target = await look.product(handle);
  const problem: CanonicalProblem | null = canonicalProblem({
    exists: target !== null,
    redirected: target !== null && isRedirectedToSuccessor(target),
    noindex: target !== null && productNoindex(target),
  });
  if (!problem) return path;
  const key = `${ownHandle} ${path} ${problem}`;
  if (!reported.has(key)) {
    reported.add(key);
    warn(`canonical override of /${ownHandle} ignored: ${path} is ${problem} (issue 1324)`);
  }
  return null;
}
