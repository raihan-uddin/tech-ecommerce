import "server-only";
import { FetchError } from "@medusajs/js-sdk";
import type {
  BuildResult,
  EvaluateRequest,
  OptionsResult,
  OptionStep,
  Place,
} from "@technova/clients/builder";
import { getStorefrontSettings } from "../data/settings.ts";
import { MedusaUnavailableError } from "../data/store.ts";
import { medusa } from "../medusa.ts";
import { siteTheme } from "../theme.ts";

// The CCTV Package Builder's Store API (contract: @technova/clients/builder). Prices, stock and
// totals always come from these answers; the storefront never works them out itself.

/**
 * The builder is on: the published theme's `package_builder` switch, else the client's
 * `features.packageBuilder` (the backend decides the same way, so pages and API agree).
 */
export async function builderOn(): Promise<boolean> {
  return siteTheme((await getStorefrontSettings())?.theme).flags.package_builder;
}

/** POST to a builder route, never cached (prices are today's). null = the builder is off (404). */
async function post<T>(path: string, body: object): Promise<T | null> {
  try {
    return await medusa().client.fetch<T>(path, {
      method: "POST",
      body,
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

/** The choosable products of one step (disabled ones carry their reason). null = off. */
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
      cache: "no-store",
    });
  } catch (err) {
    if (err instanceof FetchError && err.status === 404) return null;
    throw err;
  }
}

export const evaluate = (req: EvaluateRequest) =>
  post<BuildResult>("/store/builder/cctv/evaluate", req);

/**
 * A package for a place and an exact indoor / outdoor split (Quick quote, ready-made packages):
 * the engine picks every part, HD analog first, then IP, as its own quick quote does. The quick
 * quote route takes one camera count and "both", which it splits in half; the spot picker (P-00)
 * knows the real split, so this asks `evaluate` with it.
 */
export async function quickPackage(
  place: Place,
  cameras: { indoor: number; outdoor: number },
): Promise<BuildResult | null> {
  let first: BuildResult | null = null;
  for (const system of ["analog", "ip"] as const) {
    const result = await evaluate({ answers: { place, cameras, system } });
    if (!result) return null;
    if (result.status === "ok") return result;
    first ??= result;
  }
  return first;
}
