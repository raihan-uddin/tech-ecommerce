import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import type { z } from "@medusajs/framework/zod";
import {
  accountService,
  packageViews,
  price,
  savedFields,
  sessionCustomer,
  type SavePackageBody,
} from "../../../../../lib/builder/account";
import { MAX_SAVED_PACKAGES } from "../../../../../lib/quotation";

/**
 * GET /store/customers/me/packages (#225, F-30): the session customer's saved packages, newest
 * first, each priced again now (total, change since saved, compatibility) with its quote state.
 */
export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const rows = await accountService(req.scope).listSavedPackages(
    { customer_id: sessionCustomer(req) },
    { take: MAX_SAVED_PACKAGES, order: { created_at: "DESC" } },
  );
  res.json({ packages: await packageViews(req.scope, rows as never) });
}

/**
 * POST /store/customers/me/packages: save the builder's package under a name. The server prices
 * it (never the browser's prices); an incomplete or blocked package can be saved as a draft.
 */
export async function POST(
  req: AuthenticatedMedusaRequest<z.infer<typeof SavePackageBody>>,
  res: MedusaResponse,
) {
  const customer_id = sessionCustomer(req);
  const svc = accountService(req.scope);
  const full = () =>
    new MedusaError(
      MedusaError.Types.NOT_ALLOWED,
      `You can save up to ${MAX_SAVED_PACKAGES} packages. Delete one first.`,
    );
  // A cheap early answer; the cap itself is checked again with the insert, under a lock.
  const [, count] = await svc.listAndCountSavedPackages({ customer_id }, { take: 1 });
  if (count >= MAX_SAVED_PACKAGES) throw full();
  const { name, request } = req.validatedBody;
  const result = await price(req.scope, request);
  const row = await svc.createSavedPackageCapped(
    { customer_id, name, ...savedFields(request, result) },
    MAX_SAVED_PACKAGES,
  );
  if (!row) throw full();
  const [view] = await packageViews(req.scope, [row as never]);
  res.status(201).json({ package: view });
}
