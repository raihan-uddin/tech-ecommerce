import "server-only";
import { FetchError } from "@medusajs/js-sdk";
import type {
  BuildResult,
  EvaluateRequest,
  OptionsResult,
  OptionStep,
  Place,
  QuickQuoteRequest,
} from "@technova/clients/builder";
import type { SecurityEvaluateRequest, SecurityResult } from "@technova/clients/builder-security";
import { maskAddress } from "@technova/clients/private-paths";
import { unstable_cache } from "next/cache";
import { backendClientHeaders } from "../backend-headers.ts";
import { MedusaUnavailableError } from "../data/store.ts";
import { tags } from "../data/tags.ts";
import { bandInstallation, type CartEntry } from "./cart-package.ts";
import { READY_PACKAGES } from "./packages.ts";
import { decodeSecurity, securityRequest } from "./security-state.ts";
import type { SharedPackage } from "./shared.ts";
import { decodeState } from "./state.ts";
import { medusa } from "../medusa.ts";
import { currentTheme, previewTokenHeaders } from "../theme-preview.ts";

// The CCTV Package Builder's Store API (contract: @technova/clients/builder). Prices, stock and
// totals always come from these answers; the storefront never works them out itself.
// A shopper's own package (pages rendered for them, server actions) is asked with the shopper's
// IP, so the backend's per-IP rate limit counts each shopper, not this server. The hub's
// ready-made packages are the same for everyone: asked without an IP and shared for a minute.

/**
 * The builder is on: the published theme's `package_builder` switch, else the client's
 * `features.packageBuilder` (the backend decides the same way, so pages and API agree). In an
 * admin's draft preview, the draft's switch (issue 1423; the backend follows the preview token).
 */
export async function builderOn(): Promise<boolean> {
  return (await currentTheme()).flags.package_builder;
}

/** The Security builder's own switch (issue 609). */
export async function securityOn(): Promise<boolean> {
  return (await currentTheme()).flags.security_builder;
}

/** Either builder is on: saved packages and shared links of the ones that are on still open. */
export async function anyBuilderOn(): Promise<boolean> {
  const { flags } = await currentTheme();
  return flags.package_builder || flags.security_builder;
}

/** A shopper's headers (their IP) plus, in an admin's draft preview, the preview token. */
async function shopperHeaders(): Promise<Record<string, string>> {
  const [shopper, preview] = await Promise.all([backendClientHeaders(), previewTokenHeaders()]);
  return { ...shopper, ...preview };
}

/** POST to a builder route, never cached (prices are today's). null = the builder is off (404). */
async function post<T>(
  path: string,
  body: object,
  headers: Record<string, string>,
  signal?: AbortSignal,
): Promise<T | null> {
  try {
    return await medusa().client.fetch<T>(path, {
      method: "POST",
      body,
      headers,
      cache: "no-store",
      ...(signal ? { signal } : {}),
    });
  } catch (err) {
    if (err instanceof FetchError && err.status === 404) return null;
    if (err instanceof TypeError || (err instanceof FetchError && (err.status ?? 500) >= 500)) {
      throw new MedusaUnavailableError(`Medusa ${maskAddress(path)}: ${(err as Error).message}`, {
        cause: err,
      });
    }
    throw err;
  }
}

const evaluateWith = (
  req: EvaluateRequest,
  headers: Record<string, string>,
  signal?: AbortSignal,
) => post<BuildResult>("/store/builder/cctv/evaluate", req, headers, signal);

/** The choosable products of one step, for one shopper (their IP). null = the builder is off. */
export async function options(
  step: OptionStep,
  req: Pick<EvaluateRequest, "answers" | "picks">,
): Promise<OptionsResult | null> {
  try {
    return await medusa().client.fetch<OptionsResult>(`/store/builder/cctv/options/${step}`, {
      method: "GET",
      query: {
        answers: JSON.stringify(req.answers),
        ...(req.picks && Object.keys(req.picks).length ? { picks: JSON.stringify(req.picks) } : {}),
      },
      headers: await shopperHeaders(),
      cache: "no-store",
    });
  } catch (err) {
    if (err instanceof FetchError && err.status === 404) return null;
    throw err;
  }
}

/**
 * A shared package (issue 600) priced again now, asked with the viewer's IP. null = no such code,
 * or the builder is off (404). Never cached: prices and stock are today's.
 */
export async function sharedPackage(code: string): Promise<SharedPackage | null> {
  const path = `/store/builder/share/${encodeURIComponent(code)}`;
  try {
    const { share } = await medusa().client.fetch<{ share: SharedPackage }>(path, {
      method: "GET",
      headers: await shopperHeaders(),
      cache: "no-store",
    });
    return share;
  } catch (err) {
    if (err instanceof FetchError && err.status === 404) return null;
    if (err instanceof TypeError || (err instanceof FetchError && (err.status ?? 500) >= 500)) {
      throw new MedusaUnavailableError(`Medusa ${maskAddress(path)}: ${(err as Error).message}`, {
        cause: err,
      });
    }
    throw err;
  }
}

/** A shopper's package, asked with the shopper's IP. */
export const evaluate = async (req: EvaluateRequest, signal?: AbortSignal) =>
  evaluateWith(req, await shopperHeaders(), signal);

/** A Security package (issue 609), asked with the shopper's IP. null = the builder is off. */
export const evaluateSecurity = async (req: SecurityEvaluateRequest, signal?: AbortSignal) =>
  post<SecurityResult>("/store/builder/security/evaluate", req, await shopperHeaders(), signal);

/**
 * The installation amount of each cart package priced by bands or per door, by package id (issue 592): the
 * package's own state priced again, the request the PDF quote sends. Asked only for those
 * packages (one request each); a package the engine cannot answer for now has no entry, and the
 * cart then shows no installation figure. Never part of what the customer pays. Not asked while
 * the builder is off (the route answers 404), and given 2 s: the cart and checkout never wait
 * longer for a line that is information only.
 */
export async function packageInstallations(
  entries: readonly CartEntry[],
): Promise<Record<string, number>> {
  const groups = entries.flatMap((e) =>
    e.kind === "package" && (e.install === "band" || e.install === "per_door") && e.edit ? [e] : [],
  );
  const out: Record<string, number> = {};
  if (!groups.length || !(await anyBuilderOn())) return out;
  const headers = await shopperHeaders();
  await Promise.all(
    groups.map(async (g) => {
      const timeout = AbortSignal.timeout(2000);
      const security = decodeSecurity(g.edit);
      const { answers, picks } = decodeState(g.edit);
      // Only a package whose door question was answered "no" can be in the cart.
      const request = security && securityRequest(security, false);
      const result = await (
        request
          ? evaluateSecurity(request, timeout)
          : evaluateWith(
              { answers, ...(Object.keys(picks).length ? { picks } : {}) },
              headers,
              timeout,
            )
      ).catch(() => null);
      const amount = bandInstallation(g, result);
      if (amount !== null) out[g.id] = amount;
    }),
  );
  return out;
}

/** Quick quote (P-00): place, the exact indoor / outdoor split and the customer's wishes. */
const quickPackageWith = (req: QuickQuoteRequest, headers: Record<string, string>) =>
  post<BuildResult>("/store/builder/cctv/quick-quote", req, headers);

/** Quick quote for one shopper (their answers, their IP). */
export const quickPackage = async (req: QuickQuoteRequest) =>
  quickPackageWith(req, await shopperHeaders());

/**
 * A ready-made package (hub): the same for every viewer, so asked without a viewer's IP and
 * shared for 60 s, or until a price change revalidates `listing` / `builder`. A crawl of the hub
 * therefore never spends shoppers' rate limit. Errors are not cached.
 */
export const sharedQuickPackage = unstable_cache(
  (place: Place, cameras: { indoor: number; outdoor: number }) =>
    quickPackageWith({ place, ...cameras }, {}),
  ["builder-ready-package"],
  { revalidate: 60, tags: [tags.builder, tags.listing] },
);

const READY_REQUESTS: QuickQuoteRequest[] = READY_PACKAGES.map((p) => ({
  place: p.answers.place,
  ...p.answers.cameras,
}));

/** Several Quick quotes in one call, answered in the order asked. */
const quickPackagesWith = (requests: QuickQuoteRequest[], headers: Record<string, string>) =>
  post<{ results: BuildResult[] }>("/store/builder/cctv/quick-quotes", { requests }, headers);

/**
 * The hub's ready-made packages in one call (issue 1582: three calls at once kept the backend
 * busy), shared like `sharedQuickPackage`.
 */
const sharedReadyPackages = unstable_cache(
  () => quickPackagesWith(READY_REQUESTS, {}),
  ["builder-ready-packages"],
  { revalidate: 60, tags: [tags.builder, tags.listing] },
);

/**
 * The hub's ready-made packages, priced (null where the engine could not answer). Shared, cached;
 * in an admin's draft preview asked with the preview token and never cached (the builder may be
 * off for everyone else).
 */
export async function readyPackagesPriced(): Promise<(BuildResult | null)[]> {
  const preview = await previewTokenHeaders();
  const answer = await (
    Object.keys(preview).length ? quickPackagesWith(READY_REQUESTS, preview) : sharedReadyPackages()
  ).catch(() => null);
  return READY_PACKAGES.map((_, i) => answer?.results[i] ?? null);
}
