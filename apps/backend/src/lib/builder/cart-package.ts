import { randomBytes } from "node:crypto";
import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { ICartModuleService, MedusaContainer } from "@medusajs/framework/types";
import { MedusaError, Modules } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { addToCartWorkflow, deleteLineItemsWorkflow } from "@medusajs/medusa/core-flows";
import type { BuildResult } from "@technova/clients/builder" with { "resolution-mode": "import" };
import type { SecurityResult } from "@technova/clients/builder-security" with {
  "resolution-mode": "import",
};
import { engine, engineInput } from "./index";
import { packageLabel, securityLabel } from "./label";
import { reopenPicks } from "./quote";
import { keptRequest } from "./kinds";
import {
  evaluateSecurityPackage,
  RequestContactBody,
  requestLocks,
  SecurityEvaluateBody,
  SecurityNotReady,
} from "./security";
import { EvaluateBody, QuickQuoteBody } from "./validators";

/**
 * A builder package in the cart (issues 594, 203; spec §2.8; Figma P-09). The server prices the
 * package with the engine and adds its parts as ordinary lines (Medusa's own price, so a package
 * discount can only come from Promotions), all in one workflow. The installation is never a cart
 * line and never in the total (owner, 16 Dec, #1328): the line metadata only says how it is priced
 * (`install`), so the cart can show "price confirmed over the phone". Every line carries
 * `metadata.package`; the group is removed as a whole, and its lines cannot be
 * changed or removed one by one (removing the recorder would leave a package without one).
 * Prices and stock are live in the cart (owner, 15 Dec: no price hold).
 */

export type CartPackageMeta = {
  id: string;
  /** What the line is in the package (a `LineRole`). */
  role: string;
  /** The group header, made by the server (`packageLabel`), e.g. "CCTV package · Home / flat · 4 cameras". */
  label: { en: string; bn: string };
  /** The builder state to open with "Edit in builder" (`editState`: the storefront's `?p=`). */
  edit: string;
  /** How the package's installation is priced (the result's `installation.mode`); never a line. */
  install: string;
  /**
   * Security: locks the customer asked for that are not enough in stock, so in no line. They go
   * with the lines into the order, where staff read whom to call about them.
   */
  requested?: { variant_id: string; title: string; quantity: number }[];
};

/** The id the package route makes (`pkg_` + 16 hex); the storefront reads the same pattern. */
export const PACKAGE_ID = /^pkg_[a-f0-9]{8,32}$/;

export const packageOf = (
  line: { metadata?: Record<string, unknown> | null } | null | undefined,
) => {
  const p = line?.metadata?.package as Partial<CartPackageMeta> | undefined;
  return p && typeof p === "object" && typeof p.id === "string" && PACKAGE_ID.test(p.id)
    ? (p as CartPackageMeta)
    : null;
};

export const AddPackageBody = z.strictObject({
  source: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("quick"), request: QuickQuoteBody }),
    z.strictObject({ kind: z.literal("evaluate"), request: EvaluateBody }),
    z.strictObject({
      kind: z.literal("security"),
      request: SecurityEvaluateBody,
      /** Needed only when the package has a requested lock: who to call about it. */
      contact: RequestContactBody.optional(),
    }),
  ]),
  /** "Edit in builder" then Add: the package this one replaces, removed in the same request. */
  replace: z.string().regex(PACKAGE_ID).optional(),
});
export type AddPackageBody = z.infer<typeof AddPackageBody>;

export class PackageNotReady extends Error {
  constructor(readonly result: BuildResult) {
    super(`package is ${result.status}`);
  }
}

/**
 * "Edit in builder": the storefront's `?p=` value (URL-safe base64 of the state JSON, no padding;
 * apps/storefront/src/lib/builder/state.ts), on Review, with `replace` = this package, so adding
 * the edited package replaces it instead of adding a second one. `answers` + `picks` are a valid
 * `EvaluateBody` as stored (issue 1612).
 */
export function editState(
  answers: object,
  result: BuildResult,
  packageId: string,
  chosen?: { poe_switch?: unknown } | null,
) {
  // A Quick quote's answers are the engine's resolved ones, where "not asked" is null
  // (`resolution_mp`, `recorder_channels`). The request bodies take such an answer absent, never
  // null, and the engine reads both the same, so it is left out: the state is a valid request.
  const asked = Object.fromEntries(Object.entries(answers).filter(([, v]) => v != null));
  const state = {
    answers: asked,
    picks: reopenPicks(result, chosen),
    step: 7,
    replace: packageId,
  };
  return Buffer.from(JSON.stringify(state)).toString("base64url");
}

/**
 * What a cart line from an accepted quotation carries (issue 2054). The customer accepted this
 * price: Medusa takes no promotion off a line that is not discountable, automatic or typed.
 * Other lines of the cart keep theirs. `quotation_accept` is the attempt that added the line.
 */
export const quotationLine = (attempt: string) => ({
  is_discountable: false,
  metadata: { quotation_accept: attempt },
});

/** The accept attempt that added a quotation's line (`quotationLine`); null for any other line. */
export const quotationOf = (line: {
  is_discountable?: boolean | null;
  metadata?: Record<string, unknown> | null;
}) => {
  const attempt = line.metadata?.quotation_accept;
  return line.is_discountable === false && typeof attempt === "string" ? attempt : null;
};

/**
 * Prices the package and adds it to the cart; returns its id. Not ready (status ≠ ok): throws.
 * With `replace`, that package's lines (in this cart) are removed once the new one is in: on a
 * failure in between the cart has both, never neither. `quotation`: the attempt to accept a
 * quotation that adds it (`quotationLine`).
 */
export async function addPackage(
  container: MedusaContainer,
  cartId: string,
  body: AddPackageBody,
  customerId: string | null = null,
  quotation?: string,
): Promise<{ package_id: string; requested: SecurityResult["requested"] }> {
  if (body.source.kind === "security") {
    return addSecurityPackage(container, cartId, body.source, body.replace, customerId, quotation);
  }
  const { catalogue, ctx } = await engineInput(container);
  const result =
    body.source.kind === "quick"
      ? engine.quickQuote(body.source.request, catalogue, ctx)
      : engine.evaluate(body.source.request, catalogue, ctx);
  if (result.status !== "ok") throw new PackageNotReady(result);

  const id = newPackageId();
  const answers = body.source.kind === "evaluate" ? body.source.request.answers : result.answers;
  const pkg: PackageMeta = {
    id,
    label: packageLabel(result.answers),
    edit: editState(
      answers,
      result,
      id,
      body.source.kind === "evaluate" ? body.source.request.picks : undefined,
    ),
    install: result.installation.mode,
  };
  await addLines(container, cartId, pkg, result.lines, body.replace, quotation);
  return { package_id: id, requested: [] };
}

/**
 * The Security package (issue 606). Its `requested` locks become product requests, never cart
 * lines: only `lines` goes into the cart.
 */
async function addSecurityPackage(
  container: MedusaContainer,
  cartId: string,
  { request, contact }: Extract<AddPackageBody["source"], { kind: "security" }>,
  replace: string | undefined,
  customerId: string | null,
  quotation?: string,
) {
  const { answers } = request;
  const result = await evaluateSecurityPackage(container, request);
  if (result.status !== "ok") throw new SecurityNotReady(result);
  const { requested, lines } = result;
  await requestLocks(container, cartId, { answers, requested, contact, customerId });
  const id = newPackageId();
  const state = { builder: "security", ...keptRequest(request, result), replace: id };
  const pkg: PackageMeta = {
    id,
    label: securityLabel(answers),
    edit: Buffer.from(JSON.stringify(state)).toString("base64url"),
    install: result.installation.mode,
    ...(requested.length && {
      requested: requested.map(({ variant_id, title, quantity }) => ({
        variant_id,
        title,
        quantity,
      })),
    }),
  };
  await addLines(container, cartId, pkg, lines, replace, quotation);
  return { package_id: id, requested };
}

type PackageMeta = Omit<CartPackageMeta, "role">;
const newPackageId = () => `pkg_${randomBytes(8).toString("hex")}`;

/** One package's lines into the cart, then the package they replace out of it. */
async function addLines(
  container: MedusaContainer,
  cartId: string,
  pkg: PackageMeta,
  lines: { variant_id: string; quantity: number; role: string }[],
  replace: string | undefined,
  quotation?: string,
) {
  const quoted = quotation ? quotationLine(quotation) : undefined;
  await addToCartWorkflow(container).run({
    input: {
      cart_id: cartId,
      items: lines.map((l) => ({
        variant_id: l.variant_id,
        quantity: l.quantity,
        ...quoted,
        metadata: { ...quoted?.metadata, package: { ...pkg, role: l.role } },
      })),
      // The stock check leaves out the package that goes (issue 1775).
      ...(replace && { additional_data: { replaces_package: replace } }),
    },
  });
  if (replace) await removePackage(container, cartId, replace);
}

/** Removes every line of the package (the group as a whole); false when there was none. */
export async function removePackage(container: MedusaContainer, cartId: string, packageId: string) {
  const lines = await container
    .resolve<ICartModuleService>(Modules.CART)
    .listLineItems({ cart_id: cartId }, { select: ["id", "metadata"] });
  const ids = lines.filter((l) => packageOf(l)?.id === packageId).map((l) => l.id);
  if (!ids.length) return false;
  await deleteLineItemsWorkflow(container).run({ input: { cart_id: cartId, ids } });
  return true;
}

/**
 * Store line routes (POST/DELETE /store/carts/:id/line-items/:line_id): a package's line cannot
 * be changed or removed on its own; the customer edits the package in the builder or removes it.
 */
export async function packageLineGuard(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const lineId = (req.params as { line_id?: string }).line_id;
  if (lineId) {
    const [line] = await req.scope
      .resolve<ICartModuleService>(Modules.CART)
      .listLineItems({ id: lineId }, { select: ["id", "metadata"], take: 1 });
    if (packageOf(line)) {
      throw new MedusaError(
        MedusaError.Types.NOT_ALLOWED,
        "This part belongs to a package: edit the package in the builder, or remove the whole package.",
      );
    }
  }
  next();
}

/**
 * Only the package route may tag a line (#594, security review): `metadata.package` is removed
 * from every line a shopper sends, on cart create (`items[i].metadata`), line add and line update,
 * in both `req.body` and `req.validatedBody` (whichever runs first, core validation or this).
 */
export function stripPackageMetadata(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const strip = (meta: unknown) => {
    if (meta && typeof meta === "object" && !Array.isArray(meta)) {
      delete (meta as Record<string, unknown>).package;
    }
  };
  for (const body of [req.body, (req as { validatedBody?: unknown }).validatedBody]) {
    const b = body as { metadata?: unknown; items?: unknown } | undefined;
    strip(b?.metadata);
    if (Array.isArray(b?.items))
      for (const item of b.items) strip((item as { metadata?: unknown })?.metadata);
  }
  next();
}
