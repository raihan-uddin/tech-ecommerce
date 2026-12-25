import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";

/**
 * Admin middleware on Confirm of a staff order (issue 2108): an order can keep only one discount
 * per delivery, so with two the save would fail with a text that helps nobody.
 */
export async function refuseTwoDeliveryDiscounts(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const { scope } = req;
  const preview = await scope.resolve(Modules.ORDER).previewOrderChange(req.params.id!);
  const codes = (preview.shipping_methods ?? [])
    .map((m) => (m.adjustments ?? []).flatMap((a) => a.code ?? []))
    .find((list) => list.length > 1);
  if (!codes) return next();
  const { data } = await scope.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "promotion",
    fields: ["code"],
    filters: { code: codes, is_automatic: true },
  });
  const automatic = data.map((p) => p.code as string);
  const typed = codes.filter((code) => !automatic.includes(code));
  // Two automatic ones count only while the order has a code, so without it Confirm works.
  const both = `${codes.join(" and ")} both reduce the delivery charge, but an order can have only one delivery discount.`;
  throw new MedusaError(
    MedusaError.Types.INVALID_DATA,
    !typed.length
      ? `${both} Remove the promotion code from this order. To keep the code, first ask the Owner to set one of them to Inactive, then add it again.`
      : automatic.length
        ? `${automatic[0]} already reduces the delivery charge of this order, and an order can have only one delivery discount. Remove the code ${typed.join(" and ")}.`
        : `${both} Remove one of the two.`,
  );
}
