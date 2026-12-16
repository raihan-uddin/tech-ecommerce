import { randomBytes } from "node:crypto";
import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { ICartModuleService, MedusaContainer } from "@medusajs/framework/types";
import { MedusaError, Modules } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { addToCartWorkflow, deleteLineItemsWorkflow } from "@medusajs/medusa/core-flows";
import type { BuildResult } from "@technova/clients/builder" with { "resolution-mode": "import" };
import { engine, engineInput } from "./index";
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
  /** How the package's installation is priced (`BuildResult.installation.mode`); never a line. */
  install: string;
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

// The group's name, made here from the engine's answers (never shopper text, security review):
// the storefront's `builder.place_*` words and the cart label of #594.
const PLACE: Record<string, { en: string; bn: string }> = {
  home: { en: "Home / flat", bn: "বাসা / ফ্ল্যাট" },
  shop: { en: "Shop", bn: "দোকান" },
  office: { en: "Office", bn: "অফিস" },
  factory: { en: "Factory / building", bn: "কারখানা / ভবন" },
  warehouse: { en: "Warehouse", bn: "গুদাম" },
  other: { en: "Other", bn: "অন্যান্য" },
};

/** "CCTV package · Home / flat · 4 cameras" / "সিসিটিভি প্যাকেজ · বাসা / ফ্ল্যাট · 4টি ক্যামেরা". */
export function packageLabel(answers: {
  place: string;
  cameras: { indoor: number; outdoor: number };
}) {
  const n = answers.cameras.indoor + answers.cameras.outdoor;
  const place = PLACE[answers.place] ?? PLACE.other!;
  return {
    en: `CCTV package · ${place.en} · ${n} ${n === 1 ? "camera" : "cameras"}`,
    bn: `সিসিটিভি প্যাকেজ · ${place.bn} · ${n}টি ক্যামেরা`,
  };
}

/** The parts the engine priced, as picks: reopening them in the builder gives the same package. */
function picksOf(result: BuildResult) {
  const one = (role: string) => {
    const l = result.lines.find((x) => x.role === role);
    return l ? { variant_id: l.variant_id, quantity: l.quantity } : undefined;
  };
  const cameras = result.lines
    .filter((l) => l.role === "camera")
    .map((l) => ({ variant_id: l.variant_id, quantity: l.quantity }));
  return {
    ...(cameras.length ? { cameras } : {}),
    ...(one("recorder") ? { recorder: one("recorder") } : {}),
    ...(one("disk") ? { disk: one("disk") } : {}),
    ...(one("poe_switch") ? { poe_switch: one("poe_switch") } : {}),
  };
}

/**
 * "Edit in builder": the storefront's `?p=` value (URL-safe base64 of the state JSON, no padding;
 * apps/storefront/src/lib/builder/state.ts), on Review, with `replace` = this package, so adding
 * the edited package replaces it instead of adding a second one.
 */
export function editState(answers: unknown, result: BuildResult, packageId: string) {
  const state = { answers, picks: picksOf(result), step: 7, replace: packageId };
  return Buffer.from(JSON.stringify(state)).toString("base64url");
}

/**
 * Prices the package and adds it to the cart; returns its id. Not ready (status ≠ ok): throws.
 * With `replace`, that package's lines (in this cart) are removed once the new one is in: on a
 * failure in between the cart has both, never neither.
 */
export async function addPackage(
  container: MedusaContainer,
  cartId: string,
  body: AddPackageBody,
): Promise<{ package_id: string; result: BuildResult }> {
  const { catalogue, ctx } = await engineInput(container);
  const result =
    body.source.kind === "quick"
      ? engine.quickQuote(body.source.request, catalogue, ctx)
      : engine.evaluate(body.source.request, catalogue, ctx);
  if (result.status !== "ok") throw new PackageNotReady(result);

  const id = `pkg_${randomBytes(8).toString("hex")}`;
  const answers = body.source.kind === "evaluate" ? body.source.request.answers : result.answers;
  const pkg: Omit<CartPackageMeta, "role"> = {
    id,
    label: packageLabel(result.answers),
    edit: editState(answers, result, id),
    install: result.installation.mode,
  };
  await addToCartWorkflow(container).run({
    input: {
      cart_id: cartId,
      items: result.lines.map((l) => ({
        variant_id: l.variant_id,
        quantity: l.quantity,
        metadata: { package: { ...pkg, role: l.role } },
      })),
    },
  });
  if (body.replace) await removePackage(container, cartId, body.replace);
  return { package_id: id, result };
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
