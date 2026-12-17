import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { removePackage } from "../../../../../../lib/builder/cart-package";

/** DELETE /store/carts/:id/packages/:package_id (#594): remove every line of the package. */
export async function DELETE(req: MedusaRequest, res: MedusaResponse) {
  const { id, package_id } = req.params as { id: string; package_id: string };
  const removed = await removePackage(req.scope, id, package_id);
  if (!removed) {
    res.status(404).json({ type: "not_found", message: "No such package in this cart." });
    return;
  }
  res.json({ id: package_id, deleted: true });
}
