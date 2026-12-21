import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../lib/audit/actor";
import { accountService, RenderBusy } from "../../../lib/builder/account";
import { adminQuotationViews } from "../../../lib/quotation-admin";
import {
  createStaffQuotation,
  LinesUnavailable,
  type CreateQuotationBody,
} from "../../../lib/quotation-staff";
import { likePattern } from "../demand/helpers";

const SHOWN = ["quoted", "accepted", "cancelled", "expired"] as const;

const ListQuery = z.object({
  status: z
    .string()
    .transform((s) => [...new Set(s.split(",").map((x) => x.trim()))])
    .pipe(z.array(z.enum(SHOWN)).min(1))
    .optional(),
  customer_id: z.string().trim().min(1).max(100).optional(),
  q: z.string().trim().max(50).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

/**
 * GET /admin/quotations?status&customer_id&q&limit&offset (`demand.view`, #607): newest first.
 * `status` is one shown status or a comma list (`expired` = quoted past its 7 days); `q` matches
 * the number. Customer contact details only with `customers.view`.
 */
export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const parsed = ListQuery.safeParse(req.query);
  if (!parsed.success) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
    );
  }
  const { status, customer_id, q, limit, offset } = parsed.data;
  const now = new Date();
  const filters: Record<string, unknown> = {};
  if (customer_id) filters.customer_id = customer_id;
  if (q) filters.number = { $ilike: likePattern(q) };
  if (status) {
    filters.$or = status.map((s) =>
      s === "expired"
        ? { status: "quoted", expires_at: { $lte: now } }
        : s === "quoted"
          ? { status: "quoted", expires_at: { $gt: now } }
          : { status: s },
    );
  }
  const [rows, count] = await accountService(req.scope).listAndCountQuotations(filters, {
    order: { quoted_at: "DESC" },
    take: limit,
    skip: offset,
  });
  res.json({
    quotations: await adminQuotationViews(req, rows as never),
    count,
    limit,
    offset,
  });
}

/**
 * POST /admin/quotations (`demand.edit`, #607): a staff quotation for a customer account,
 * optionally answering one of that customer's requests. Lines are products and quantities only:
 * the server prices them live (never a typed price). 400 `lines_unavailable` with each problem
 * (not found or not published, no price, not enough stock); 503 when the PDF renderer is busy.
 */
export async function POST(
  req: AuthenticatedMedusaRequest<CreateQuotationBody>,
  res: MedusaResponse,
) {
  try {
    const row = await createStaffQuotation(req.scope, req.validatedBody, auditActor(req));
    const [view] = await adminQuotationViews(req, [row as never]);
    res.status(201).json({ quotation: view });
  } catch (err) {
    if (err instanceof LinesUnavailable) {
      res.status(400).json({
        type: "invalid_data",
        code: "lines_unavailable",
        message: "Some products cannot be quoted now.",
        problems: err.problems,
      });
      return;
    }
    if (err instanceof RenderBusy) {
      res.setHeader("Retry-After", "5");
      res.status(503).json({ type: "unexpected_state", message: "Busy: try again in a moment." });
      return;
    }
    throw err;
  }
}
