import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { count } from "../count/route";

/**
 * POST /admin/unsettled-payments/:id/count-delivered (Owner only, issue 1978): the same as `count`,
 * for an order whose parcel was delivered and, as the Owner says, no cash was collected.
 */
export const POST = (req: MedusaRequest, res: MedusaResponse) => count(req, res, true);
