import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import {
  addPackage,
  PackageNotReady,
  type AddPackageBody,
} from "../../../../../lib/builder/cart-package";
import { ContactNeeded, SecurityNotReady } from "../../../../../lib/builder/security";
import { customerId } from "../../../demand/alerts/route";

/**
 * POST /store/carts/:id/packages (#594): price a builder package on the server and add it to the
 * cart as one group. Answers 409 with the engine's checks when the package is not complete.
 * A Security package (issue 606) may ask for a lock that is out of stock: the lock is stored as a
 * product request and returned in `requested`, never added. That needs a name and mobile; without
 * them 409 `contact_needed`, with what is asked for and what the number is used for.
 */
export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const cartId = (req.params as { id: string }).id;
  try {
    const { package_id, requested } = await addPackage(
      req.scope,
      cartId,
      req.validatedBody as AddPackageBody,
      { customerId: customerId(req) },
    );
    res.json({ package_id, ...(requested.length && { requested }) });
  } catch (err) {
    if (err instanceof ContactNeeded) {
      res.status(409).json({
        type: "not_allowed",
        code: "contact_needed",
        message: err.message,
        text: err.text,
        requested: err.requested,
      });
      return;
    }
    if (!(err instanceof PackageNotReady || err instanceof SecurityNotReady)) throw err;
    res.status(409).json({
      type: "not_allowed",
      code: "package_not_ready",
      message: "This package cannot be added as it is.",
      status: err.result.status,
      checks: err.result.checks.filter((c) => c.level === "block"),
    });
  }
}
