import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import {
  addPackage,
  PackageNotReady,
  type AddPackageBody,
} from "../../../../../lib/builder/cart-package";

/**
 * POST /store/carts/:id/packages (#594): price a builder package on the server and add it to the
 * cart as one group. Answers 409 with the engine's checks when the package is not complete.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const cartId = (req.params as { id: string }).id;
  try {
    const { package_id } = await addPackage(req.scope, cartId, req.validatedBody as AddPackageBody);
    res.json({ package_id });
  } catch (err) {
    if (!(err instanceof PackageNotReady)) throw err;
    res.status(409).json({
      type: "not_allowed",
      code: "package_not_ready",
      message: "This package cannot be added as it is.",
      status: err.result.status,
      checks: err.result.checks.filter((c) => c.level === "block"),
    });
  }
}
