import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { Modules } from "@medusajs/framework/utils";
import { locationInUse, locationUse } from "../../../../lib/location-use";
import { deleteLocationWorkflow } from "../../../../workflows/stock/delete-location";

/**
 * DELETE /admin/stock-locations/:id (`settings.edit`): replaces Medusa's route, same request and
 * answer. 409 and nothing changed while the location is still in use (issue 2027). One delete at
 * a time, so that two people can't delete the last two locations at once.
 */
export async function DELETE(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const id = req.params.id!;
  const refused = await req.scope.resolve(Modules.LOCKING).execute(
    "delete-stock-location",
    async () => {
      const use = await locationUse(req.scope, id);
      const message = use && locationInUse(use);
      if (!message) await deleteLocationWorkflow(req.scope).run({ input: { location_id: id } });
      return message;
    },
    { timeout: 10 },
  );
  if (refused) {
    res.status(409).json({ type: "not_allowed", code: "location_in_use", message: refused });
    return;
  }
  res.json({ id, object: "stock_location", deleted: true });
}
