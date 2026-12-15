"use server";

import type {
  BuildResult,
  EvaluateRequest,
  OptionsResult,
  OptionStep,
  Place,
} from "@technova/clients/builder";
import { evaluate, options, quickPackage } from "../builder/server.ts";
import { readyPackage } from "../builder/packages.ts";
import { MAX_CAMERAS, parseState } from "../builder/state.ts";
import { addLinesToCart, type PackageState } from "./cart.ts";

// CCTV Package Builder actions (issues 578, 582). The browser sends answers and picks only; the
// Store API prices them. `seen_prices` (what the customer was shown) only adds `price_changed`
// warnings; it never sets a price.

export type BuilderAnswer = { result: BuildResult } | { error: "off" | "unavailable" };

async function answer(run: () => Promise<BuildResult | null>): Promise<BuilderAnswer> {
  try {
    const result = await run();
    return result ? { result } : { error: "off" };
  } catch (err) {
    console.error("package builder call failed", err);
    return { error: "unavailable" };
  }
}

const PLACES = new Set(["home", "shop", "office", "factory", "warehouse", "other"]);
const count = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 ? (v as number) : -1);

export interface QuickAnswers {
  place: Place;
  indoor: number;
  outdoor: number;
}

/** Quick quote (P-00): the place and how many cameras go indoors and outdoors. */
export async function quickQuotePackage(req: QuickAnswers): Promise<BuilderAnswer> {
  const indoor = count(req?.indoor);
  const outdoor = count(req?.outdoor);
  if (!PLACES.has(req?.place) || indoor < 0 || outdoor < 0) return { error: "unavailable" };
  const total = indoor + outdoor;
  if (total < 1 || total > MAX_CAMERAS) return { error: "unavailable" };
  return answer(() => quickPackage(req.place, { indoor, outdoor }));
}

/** The full builder (P-02): the answers and picks, checked field by field, then priced. */
export async function evaluatePackage(
  state: unknown,
  seen?: Record<string, number>,
): Promise<BuilderAnswer> {
  const { answers, picks } = parseState(state);
  const seen_prices =
    seen && typeof seen === "object"
      ? Object.fromEntries(
          Object.entries(seen)
            .filter(([k, v]) => /^[A-Za-z0-9_-]{1,64}$/.test(k) && Number.isFinite(v) && v >= 0)
            .slice(0, 100),
        )
      : undefined;
  const req: EvaluateRequest = {
    answers,
    ...(Object.keys(picks).length ? { picks } : {}),
    ...(seen_prices && Object.keys(seen_prices).length ? { seen_prices } : {}),
  };
  return answer(() => evaluate(req));
}

const OPTION_STEPS = new Set<OptionStep>(["cameras", "recorder", "disk", "poe_switch"]);

/** The choices of one step for the current answers and picks (steps 4-6, P-02). */
export async function stepOptions(
  step: OptionStep,
  state: unknown,
): Promise<{ result: OptionsResult } | { error: "off" | "unavailable" }> {
  if (!OPTION_STEPS.has(step)) return { error: "unavailable" };
  const { answers, picks } = parseState(state);
  try {
    const result = await options(step, { answers, picks });
    return result ? { result } : { error: "off" };
  } catch (err) {
    console.error("package builder options failed", err);
    return { error: "unavailable" };
  }
}

/**
 * Add the package to the cart: priced again here (the browser's copy is never trusted), and only
 * a complete package with no blocking check. The cart then uses its own live prices.
 */
export async function addPackageToCart(
  source:
    | { kind: "quick"; req: QuickAnswers }
    | { kind: "full"; state: unknown }
    | { kind: "preset"; id: string },
): Promise<PackageState> {
  const preset = source?.kind === "preset" ? readyPackage(source.id) : null;
  const got =
    source?.kind === "quick"
      ? await quickQuotePackage(source.req)
      : source?.kind === "preset"
        ? preset
          ? await answer(() => quickPackage(preset.answers.place, preset.answers.cameras))
          : ({ error: "unavailable" } as const)
        : await evaluatePackage(source?.kind === "full" ? source.state : null);
  if (!("result" in got) || got.result.status !== "ok") return { status: "error" };
  return addLinesToCart(
    got.result.lines.map((l) => ({ variant_id: l.variant_id, quantity: l.quantity })),
  );
}
