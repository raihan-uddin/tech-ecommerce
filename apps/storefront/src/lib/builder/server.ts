import "server-only";
import { FetchError } from "@medusajs/js-sdk";
import type {
  BuildResult,
  EvaluateRequest,
  OptionsResult,
  OptionStep,
  Place,
} from "@technova/clients/builder";
import { unstable_cache } from "next/cache";
import { backendClientHeaders } from "../backend-headers.ts";
import { getStorefrontSettings } from "../data/settings.ts";
import { MedusaUnavailableError } from "../data/store.ts";
import { tags } from "../data/tags.ts";
import { medusa } from "../medusa.ts";
import { siteTheme } from "../theme.ts";

// The CCTV Package Builder's Store API (contract: @technova/clients/builder). Prices, stock and
// totals always come from these answers; the storefront never works them out itself.
// A shopper's own package (pages rendered for them, server actions) is asked with the shopper's
// IP, so the backend's per-IP rate limit counts each shopper, not this server. The hub's
// ready-made packages are the same for everyone: asked without an IP and shared for a minute.

/**
 * The builder is on: the published theme's `package_builder` switch, else the client's
 * `features.packageBuilder` (the backend decides the same way, so pages and API agree).
 */
export async function builderOn(): Promise<boolean> {
  return siteTheme((await getStorefrontSettings())?.theme).flags.package_builder;
}

/** POST to a builder route, never cached (prices are today's). null = the builder is off (404). */
async function post<T>(
  path: string,
  body: object,
  headers: Record<string, string>,
): Promise<T | null> {
  try {
    return await medusa().client.fetch<T>(path, {
      method: "POST",
      body,
      headers,
      cache: "no-store",
    });
  } catch (err) {
    if (err instanceof FetchError && err.status === 404) return null;
    if (err instanceof TypeError || (err instanceof FetchError && (err.status ?? 500) >= 500)) {
      throw new MedusaUnavailableError(`Medusa ${path}: ${(err as Error).message}`, { cause: err });
    }
    throw err;
  }
}

const evaluateWith = (req: EvaluateRequest, headers: Record<string, string>) =>
  post<BuildResult>("/store/builder/cctv/evaluate", req, headers);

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
      headers: await backendClientHeaders(),
      cache: "no-store",
    });
  } catch (err) {
    if (err instanceof FetchError && err.status === 404) return null;
    throw err;
  }
}

/** A shopper's package, asked with the shopper's IP. */
export const evaluate = async (req: EvaluateRequest) =>
  evaluateWith(req, await backendClientHeaders());

/**
 * A package for a place and an exact indoor / outdoor split: the engine picks every part, HD
 * analog first, then IP, as its own quick quote does.
 */
async function quickPackageWith(
  place: Place,
  cameras: { indoor: number; outdoor: number },
  headers: Record<string, string>,
): Promise<BuildResult | null> {
  let first: BuildResult | null = null;
  for (const system of ["analog", "ip"] as const) {
    const result = await evaluateWith({ answers: { place, cameras, system } }, headers);
    if (!result) return null;
    if (result.status === "ok") return result;
    first ??= result;
  }
  return first;
}

/** Quick quote for one shopper (their answers, their IP). */
export const quickPackage = async (place: Place, cameras: { indoor: number; outdoor: number }) =>
  quickPackageWith(place, cameras, await backendClientHeaders());

/**
 * A ready-made package (hub): the same for every viewer, so asked without a viewer's IP and
 * shared for 60 s, or until a price change revalidates `listing` / `builder`. A crawl of the hub
 * therefore never spends shoppers' rate limit. Errors are not cached.
 */
export const sharedQuickPackage = unstable_cache(
  (place: Place, cameras: { indoor: number; outdoor: number }) =>
    quickPackageWith(place, cameras, {}),
  ["builder-ready-package"],
  { revalidate: 60, tags: [tags.builder, tags.listing] },
);
