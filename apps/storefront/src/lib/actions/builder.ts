"use server";

import type {
  BuildResult,
  CctvAnswers,
  EvaluateRequest,
  OptionsResult,
  OptionStep,
  Place,
  QuickQuoteRequest,
} from "@technova/clients/builder";
import { evaluate, options, quickPackage } from "../builder/server.ts";
import { readyPackage } from "../builder/packages.ts";
import { MAX_CAMERAS, parseState } from "../builder/state.ts";
import { getTranslations } from "next-intl/server";
import { editState, picksOf } from "../builder/cart-package.ts";
import { addBuilderPackage, type PackageState } from "./cart.ts";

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
  /** Quick quote Q3 (P-00): the customer keeps their recorder (its channels, when known). */
  has_recorder?: boolean;
  recorder_channels?: number;
  colour_at_night?: boolean;
  audio?: boolean;
}

/** The Quick quote request from the browser's answers, checked field by field; null if odd. */
function quickRequest(req: QuickAnswers): QuickQuoteRequest | null {
  const indoor = count(req?.indoor);
  const outdoor = count(req?.outdoor);
  if (!PLACES.has(req?.place) || indoor < 0 || outdoor < 0) return null;
  const total = indoor + outdoor;
  if (total < 1 || total > MAX_CAMERAS) return null;
  const channels = req.recorder_channels;
  return {
    place: req.place,
    indoor,
    outdoor,
    ...(req.has_recorder === true ? { has_recorder: true } : {}),
    ...(req.has_recorder === true && Number.isInteger(channels) && channels! > 0 && channels! <= 128
      ? { recorder_channels: channels }
      : {}),
    ...(req.colour_at_night === true ? { colour_at_night: true } : {}),
    ...(req.audio === true ? { audio: true } : {}),
  };
}

/** Quick quote (P-00): the place, how many cameras go indoors and outdoors, and Q3's wishes. */
export async function quickQuotePackage(req: QuickAnswers): Promise<BuilderAnswer> {
  const checked = quickRequest(req);
  if (!checked) return { error: "unavailable" };
  return answer(() => quickPackage(checked));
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
 * Add the package to the cart (issues 582, 594): priced here first (the browser's copy is never
 * trusted), and only a complete package with no blocking check. The cart gets the exact parts of
 * that price (as picks), so the backend, which prices it again, adds the same package as one
 * group with its installation. The cart then uses its own live prices.
 */
export async function addPackageToCart(
  source:
    | { kind: "quick"; req: QuickAnswers }
    | { kind: "full"; state: unknown }
    | { kind: "preset"; id: string },
): Promise<PackageState> {
  const preset = source?.kind === "preset" ? readyPackage(source.id) : null;
  const quick = source?.kind === "quick" ? quickRequest(source.req) : null;
  const got =
    source?.kind === "quick"
      ? await quickQuotePackage(source.req)
      : source?.kind === "preset"
        ? preset
          ? await answer(() =>
              quickPackage({ place: preset.answers.place, ...preset.answers.cameras }),
            )
          : ({ error: "unavailable" } as const)
        : await evaluatePackage(source?.kind === "full" ? source.state : null);
  if (!("result" in got) || got.result.status !== "ok") return { status: "error" };
  const answers: CctvAnswers = quick
    ? {
        place: quick.place,
        cameras: { indoor: quick.indoor ?? 0, outdoor: quick.outdoor ?? 0 },
        ...(quick.has_recorder ? { has_recorder: true } : {}),
        ...(quick.recorder_channels ? { recorder_channels: quick.recorder_channels } : {}),
        ...(quick.colour_at_night ? { colour_at_night: true } : {}),
        ...(quick.audio ? { audio: true } : {}),
      }
    : preset
      ? { place: preset.answers.place, cameras: preset.answers.cameras }
      : parseState(source?.kind === "full" ? source.state : null).answers;
  const picks = picksOf(got.result);
  return addBuilderPackage({
    answers,
    picks,
    label: await packageLabel(answers),
    edit: editState(answers, picks),
  });
}

/** The cart group's header in both languages: "CCTV package · Home · 4 cameras". */
async function packageLabel(answers: CctvAnswers) {
  const n = answers.cameras.indoor + answers.cameras.outdoor;
  const [en, bn] = await Promise.all(
    (["en", "bn"] as const).map(async (locale) => {
      const t = await getTranslations({ locale, namespace: "builder" });
      return t("cartLabel", {
        place: t(`place_${answers.place}`),
        count: n,
        n: String(n),
      });
    }),
  );
  return { en: en!, bn: bn! };
}
