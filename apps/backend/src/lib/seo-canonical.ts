import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { isRedirectedToSuccessor } from "./discontinued";
import { isProductionHost } from "./indexnow";
import { indexabilityRow, type IndexabilityProduct } from "./seo-indexability";

export type CanonicalProblem = "noindex" | "redirected" | "missing";

// The shared rules are TypeScript ESM, required by a non-literal specifier (as page-content.ts).
const specifier: string = "@technova/clients/canonical-target";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const shared = require(specifier) as {
  canonicalHandle(path: string): string | null;
  canonicalProblem(target: {
    exists: boolean;
    redirected?: boolean;
    noindex?: boolean;
  }): CanonicalProblem | null;
};

/**
 * A product's canonical override as staff may paste it (issue 304): a full URL of this shop
 * (a production domain, its www. form, or the storefront's own host, e.g. staging) becomes its
 * path, so the storefront builds the canonical with its own origin. Anything else is returned
 * unchanged, and the shared rule (`canonicalPath`) then refuses it: another domain, a query or
 * a fragment are never accepted.
 */
export function sameSiteCanonical(
  value: unknown,
  domains: readonly string[],
  storefrontUrl: string | undefined,
): unknown {
  if (typeof value !== "string" || !/^https?:\/\//i.test(value.trim())) return value;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return value;
  }
  if (url.search || url.hash || url.username || url.password) return value;
  let own = isProductionHost(url.host, domains);
  if (!own && storefrontUrl) {
    try {
      own = new URL(storefrontUrl).host.toLowerCase() === url.host.toLowerCase();
    } catch {
      own = false;
    }
  }
  return own ? url.pathname : value;
}

/**
 * Whether a canonical override points at a page that should not be anyone's canonical (issue
 * 1324): a noindex product, one that redirects to its successor, or a path that is not a
 * published product or a category. The same judgement as the storefront's, which also applies it
 * when it renders (`canonicalProblem` is shared). Paths it cannot judge (the home page, deeper
 * paths, the shop's own pages) and the product's own page are not a problem. Read only.
 */
export async function canonicalTargetProblem(
  container: MedusaContainer,
  path: string,
  ownHandle?: string,
): Promise<CanonicalProblem | null> {
  const handle = shared.canonicalHandle(path);
  if (!handle || handle === ownHandle) return null;
  const categories = (await container
    .resolve(Modules.PRODUCT)
    .listProductCategories(
      { handle, is_active: true, is_internal: false },
      { take: 1 },
    )) as unknown[];
  if (categories.length) return null;
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product",
    fields: ["id", "title", "handle", "status", "thumbnail", "metadata"],
    filters: { handle },
  });
  const [p] = data as (IndexabilityProduct | undefined)[];
  return shared.canonicalProblem({
    exists: p?.status === "published",
    redirected: isRedirectedToSuccessor(p?.metadata),
    noindex: p ? !indexabilityRow(p).indexable : false,
  });
}
