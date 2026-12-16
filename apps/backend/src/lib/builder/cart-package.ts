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
 * discount can only come from Promotions) plus the installation line, all in one workflow. Every
 * line carries `metadata.package`; the group is removed as a whole, and its lines cannot be
 * changed or removed one by one (removing the recorder would leave a package without one).
 * Prices and stock are live in the cart (owner, 15 Dec: no price hold).
 */

export type CartPackageMeta = {
  id: string;
  /** What the line is in the package: a `LineRole` or `installation`. */
  role: string;
  /** The group header, e.g. "CCTV package · Home · 4 cameras". */
  label: { en: string; bn: string };
  /** The builder state to open with "Edit in builder" (the storefront's encoded `?p=`). */
  edit: string;
};

export const packageOf = (
  line: { metadata?: Record<string, unknown> | null } | null | undefined,
) => {
  const p = line?.metadata?.package as Partial<CartPackageMeta> | undefined;
  return p && typeof p === "object" && typeof p.id === "string" ? (p as CartPackageMeta) : null;
};

const text = z.string().trim().min(1).max(120);
export const AddPackageBody = z.strictObject({
  source: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("quick"), request: QuickQuoteBody }),
    z.strictObject({ kind: z.literal("evaluate"), request: EvaluateBody }),
  ]),
  label: z.strictObject({ en: text, bn: text }),
  edit: z
    .string()
    .max(2000)
    .regex(/^[A-Za-z0-9_\-.~%]*$/, "an encoded builder state"),
});
export type AddPackageBody = z.infer<typeof AddPackageBody>;

export class PackageNotReady extends Error {
  constructor(readonly result: BuildResult) {
    super(`package is ${result.status}`);
  }
}

/** Prices the package and adds it to the cart; returns its id. Not ready (status ≠ ok): throws. */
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
  const meta = (role: string): { package: CartPackageMeta } => ({
    package: { id, role, label: body.label, edit: body.edit },
  });
  const amount = result.installation.mode === "band" ? (result.installation.amount ?? 0) : 0;
  await addToCartWorkflow(container).run({
    input: {
      cart_id: cartId,
      items: [
        ...result.lines.map((l) => ({
          variant_id: l.variant_id,
          quantity: l.quantity,
          metadata: meta(l.role),
        })),
        // The installation from the shop's bands (settings): the server's price, never the
        // browser's. A survey or "I'll install myself" adds no line.
        ...(amount > 0
          ? [
              {
                title: "Installation",
                quantity: 1,
                // A set price makes it a custom-price line (Medusa), kept on every refresh.
                unit_price: amount,
                // A service: nothing to ship, and coupons never cut the fitter's fee.
                requires_shipping: false,
                is_discountable: false,
                metadata: meta("installation"),
              },
            ]
          : []),
      ],
    },
  });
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

/** POST /store/carts/:id/line-items: a shopper cannot make a line look like a package's. */
export function stripPackageMetadata(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
) {
  for (const body of [req.body, (req as { validatedBody?: unknown }).validatedBody]) {
    const meta = (body as { metadata?: unknown } | undefined)?.metadata;
    if (meta && typeof meta === "object" && !Array.isArray(meta)) {
      delete (meta as Record<string, unknown>).package;
    }
  }
  next();
}
