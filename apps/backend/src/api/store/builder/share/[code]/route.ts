import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { shareView } from "../../../../../lib/builder/share";
import { buildersOn } from "../../../../../lib/builder/validators";

/**
 * GET /store/builder/share/:code (issue 609): a shared package of any builder, priced again now;
 * `builder` says which one. 404 for an unknown code and for a package whose builder is switched
 * off. `current` is null when it cannot be priced now; what was shared is still there. A package
 * with doors says `ask_escape_door` and leaves the stored answer out. Never cached.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const on = await buildersOn(req);
  const kinds = (["cctv", "security"] as const).filter((k) => on[k]);
  const view = await shareView(req.scope, req.params.code ?? "", kinds);
  if (!view) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Shared package not found");
  res.setHeader("Cache-Control", "private, no-store");
  res.json({ share: view });
}
