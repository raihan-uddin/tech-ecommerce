import { MedusaError } from "@medusajs/framework/utils";
import type { z } from "@medusajs/framework/zod";
import type { BuildResult } from "@technova/clients/builder" with { "resolution-mode": "import" };
import type { EngineContext, Part } from "@technova/clients/builder-parts" with {
  "resolution-mode": "import",
};
import type { SecurityResult } from "@technova/clients/builder-security" with {
  "resolution-mode": "import",
};
import { BUILDERS, type BuilderKind } from "../../modules/builder-account/builders";
import { engine } from "./index";
import { packageLabel, securityLabel } from "./label";
import { reopenPicks, type Priced } from "./quote";
import { evaluateSecurity, withoutDoorAnswer, type SecurityEvaluateBody } from "./security";
import type { EvaluateBody } from "./validators";

/**
 * A saved, shared or quoted package belongs to one builder (issue 609), and only that builder's
 * rules can price it: the CCTV rules throw on a security package. Everything that depends on the
 * kind is here; the rows' `builder` column says which one, never the shape of the request.
 */

export type { BuilderKind };
export type PackageRequest = z.infer<typeof EvaluateBody> | z.infer<typeof SecurityEvaluateBody>;
export type PackageResult = BuildResult | SecurityResult;

export const isSecurity = (r: PackageResult): r is SecurityResult => r.builder === "security";

/**
 * The builder of a quotation; null for a staff quotation. A request without a builder was saved by
 * the release before issue 609 (it still runs while a deploy migrates): that one knows CCTV only.
 */
export const builderOf = (q: { builder?: string | null; request: unknown }): string | null =>
  q.builder ?? (q.request ? "cctv" : null);

export const isKnownBuilder = (kind: string): kind is BuilderKind =>
  (BUILDERS as readonly string[]).includes(kind);

/** The builder of a row, or a clear refusal for one this release does not know. */
export function knownBuilder(kind: string): BuilderKind {
  if (isKnownBuilder(kind)) return kind;
  throw new MedusaError(
    MedusaError.Types.NOT_ALLOWED,
    "This package was made with a builder this shop does not have now. Contact us about it.",
  );
}

/** Prices a request with the rules of its builder. */
export const evaluateKind = (
  kind: BuilderKind,
  request: PackageRequest,
  catalogue: Part[],
  ctx: EngineContext,
): PackageResult =>
  kind === "security"
    ? evaluateSecurity(request as z.infer<typeof SecurityEvaluateBody>, catalogue, ctx)
    : engine.evaluate(request as z.infer<typeof EvaluateBody>, catalogue, ctx);

/**
 * The answers with the parts the rules chose, so that it opens as the same package; `result` may
 * be a stored quotation's lines (issue 1786).
 */
export function keptRequest(
  request: PackageRequest,
  result: Priced & { builder?: string },
): PackageRequest {
  if (result.builder !== "security") {
    const { answers, picks } = request as z.infer<typeof EvaluateBody>;
    // "No PoE switch" (`poe_switch: null`) is a choice: reopenPicks keeps it, or pricing again
    // adds one back (the same rule as every link that reopens a package).
    return { answers, picks: reopenPicks(result, picks) };
  }
  const { answers } = request as z.infer<typeof SecurityEvaluateBody>;
  const terminal = result.lines.find((l) => l.role === "terminal");
  return {
    answers,
    ...(terminal && { picks: { terminal: { variant_id: terminal.variant_id } } }),
  };
}

/** The package's name, made from its answers. */
export const kindLabel = (request: PackageRequest, result: PackageResult) =>
  isSecurity(result)
    ? securityLabel((request as z.infer<typeof SecurityEvaluateBody>).answers)
    : packageLabel(result.answers);

/** Whether the package has doors, so the fire and escape door question exists for it. */
export const hasDoorQuestion = (kind: string, request: unknown) =>
  kind === "security" &&
  (request as { answers?: { purpose?: string } }).answers?.purpose !== "attendance";

/**
 * A stored request as it is sent to open the package again. The fire and escape door question is
 * asked every time, never answered beforehand: its answer is left out and `ask_escape_door` says
 * so.
 */
export function reopenRequest(kind: string, request: Record<string, unknown>) {
  if (!hasDoorQuestion(kind, request)) return { request };
  return {
    request: { ...request, answers: withoutDoorAnswer(request.answers as object) },
    ask_escape_door: true as const,
  };
}

/** What a package asks for and does not charge (a lock that is out of stock). */
export type RequestedLine = {
  variant_id: string;
  product_id: string;
  title: string;
  quantity: number;
};

/** As stored: null when there is nothing (never an empty list). */
export function storedRequested(result: PackageResult): RequestedLine[] | null {
  if (!isSecurity(result) || !result.requested.length) return null;
  return result.requested.map(({ variant_id, product_id, title, quantity }) => ({
    variant_id,
    product_id,
    title,
    quantity,
  }));
}

/** The same products in the same numbers are asked for. */
export function sameRequested(a: RequestedLine[] | null, b: RequestedLine[] | null) {
  const key = (list: RequestedLine[] | null) =>
    (list ?? [])
      .map((r) => `${r.variant_id}:${r.quantity}`)
      .sort()
      .join("|");
  return key(a) === key(b);
}
