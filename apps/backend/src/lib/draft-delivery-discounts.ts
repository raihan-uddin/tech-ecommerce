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
  const codesOf = (lines: { adjustments?: { code?: string | null }[] | null }[] | undefined) =>
    (lines ?? []).map((line) => (line.adjustments ?? []).flatMap((a) => a.code ?? []));
  const codes = codesOf(preview.shipping_methods).find((list) => list.length > 1);
  if (!codes) return next();
  const onOrder = [
    ...new Set([...codesOf(preview.items), ...codesOf(preview.shipping_methods)].flat()),
  ];
  const { data } = await scope.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "promotion",
    fields: ["code"],
    filters: { code: onOrder, is_automatic: true },
  });
  const automatic = data.map((p) => p.code as string);
  const typed = codes.filter((code) => !automatic.includes(code));
  const both = `${codes.join(" and ")} both reduce the delivery charge, but an order can have only one delivery discount.`;
  throw new MedusaError(
    MedusaError.Types.INVALID_DATA,
    !typed.length
      ? // Two automatic ones. Since Medusa 2.25.4 they come to a staff order also without a code.
        onOrder.some((code) => !automatic.includes(code))
        ? `${both} Remove the promotion code from this order. To keep the code, first ask the Owner to set one of them to Inactive, then add it again.`
        : `${both} Ask the Owner to set one of them to Inactive, then cancel this edit and start it again.`
      : automatic.length
        ? `${automatic[0]} already reduces the delivery charge of this order, and an order can have only one delivery discount. Remove the code ${typed.join(" and ")}.`
        : `${both} Remove one of the two.`,
  );
}
