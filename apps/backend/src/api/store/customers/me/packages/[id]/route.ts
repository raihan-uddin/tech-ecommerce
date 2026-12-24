import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import type { z } from "@medusajs/framework/zod";
import {
  accountService,
  ownPackage,
  packageViews,
  price,
  savedFields,
  sessionCustomer,
  type UpdatePackageBody,
} from "../../../../../../lib/builder/account";

/** GET /store/customers/me/packages/:id: one of the session customer's packages; else 404. */
export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const row = await ownPackage(req.scope, sessionCustomer(req), req.params.id!);
  const [view] = await packageViews(req.scope, [row]);
  res.json({ package: view });
}

/**
 * POST /store/customers/me/packages/:id: rename it, or save the edited package over it (priced
 * again; the "since saved" price starts from now).
 */
export async function POST(
  req: AuthenticatedMedusaRequest<z.infer<typeof UpdatePackageBody>>,
  res: MedusaResponse,
) {
  const { name, request } = req.validatedBody;
  if (name === undefined && request === undefined) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, "Send a new name or package.");
  }
  const row = await ownPackage(req.scope, sessionCustomer(req), req.params.id!);
  const priced = request ? savedFields(request, await price(req.scope, request)) : {};
  const updated = await accountService(req.scope).replaceSavedPackage({
    id: row.id,
    customer_id: row.customer_id,
    ...(name !== undefined ? { name } : {}),
    ...priced,
  });
  const [view] = await packageViews(req.scope, [updated as never]);
  res.json({ package: view });
}

/**
 * DELETE /store/customers/me/packages/:id: deleted for good (no audit need, review L4). Its
 * quotations stay in the quotations list.
 */
export async function DELETE(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const row = await ownPackage(req.scope, sessionCustomer(req), req.params.id!);
  await accountService(req.scope).deleteSavedPackages(row.id);
  res.json({ id: row.id, object: "saved_package", deleted: true });
}
