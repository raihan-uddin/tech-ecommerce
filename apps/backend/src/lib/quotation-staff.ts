import { randomUUID } from "node:crypto";
import type { MedusaContainer } from "@medusajs/framework/types";
import {
  ContainerRegistrationKeys,
  MedusaError,
  Modules,
  ProductStatus,
  QueryContext,
} from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { DEMAND_MODULE } from "../modules/demand";
import type DemandModuleService from "../modules/demand/service";
import type { AuditActor } from "./audit/record";
import { recordAudit } from "./audit/record";
import { accountService, RenderBusy } from "./builder/account";
import { staffQuotePdf } from "./builder/quote-pdf";
import { quotationExpiry, type StoredLine } from "./quotation";
import { quantityLevels, type StoreTier, unitPriceAt } from "./quantity-prices";
import { pricingContext } from "./search/documents";
import { variantAvailability } from "./stock-state";
import { dropPrivateFile } from "./private-files";

/**
 * Staff quotations (#607 PR 2, Figma F-33 B2B): staff quote products and quantities for a
 * customer account, optionally answering one of that customer's quote requests. Prices are
 * Medusa's live prices, never typed in (no custom price, owner 21 Dec: not a price promise);
 * Accept prices them again like a builder quote.
 */

const id = z.string().trim().min(1).max(100);

/** POST /admin/quotations. */
export const CreateQuotationBody = z.strictObject({
  customer_id: id,
  title: z.string().trim().min(1).max(120),
  lines: z
    .array(z.strictObject({ variant_id: id, quantity: z.number().int().min(1).max(999) }))
    .min(1)
    .max(50)
    .refine(
      (lines) => new Set(lines.map((l) => l.variant_id)).size === lines.length,
      "each product at most once",
    ),
  locale: z.enum(["en", "bn"]),
  request_id: id.optional(),
});
export type CreateQuotationBody = z.infer<typeof CreateQuotationBody>;

/** POST /admin/quotations/:id/cancel and /share-link(/withdraw): no body fields. */
export const CancelQuotationBody = z.strictObject({});

export type LineProblem = {
  variant_id: string;
  reason: "not_found" | "no_price" | "out_of_stock";
};

type VariantRow = {
  id: string;
  title?: string | null;
  product?: {
    id: string;
    title: string;
    status: string;
    sales_channels?: { id: string }[] | null;
  } | null;
  calculated_price?: { calculated_amount?: unknown } | null;
  price_info?: { call_for_price?: boolean | null } | null;
};

/**
 * Today's price and stock for each item: published products in the shop's sales channel only
 * (anything else is `not_found`, re-check L2), Medusa's calculated price
 * (whole taka), not "call for price", and enough sellable stock for the quantity (untracked
 * stock is always enough). Anything else is a problem, in the items' order.
 */
export async function liveLines(
  container: MedusaContainer,
  items: { variant_id: string; quantity: number }[],
): Promise<{ lines: StoredLine[]; problems: LineProblem[] }> {
  const [pricing, [shop]] = await Promise.all([
    pricingContext(container),
    container
      .resolve(Modules.STORE)
      .listStores({}, { select: ["id", "default_sales_channel_id"], take: 1 }),
  ]);
  const channel = shop?.default_sales_channel_id ?? null;
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product_variant",
    fields: [
      "id",
      "title",
      "product.id",
      "product.title",
      "product.status",
      "product.sales_channels.id",
      "price_info.call_for_price",
      ...(pricing ? ["calculated_price.*"] : []),
    ],
    filters: { id: items.map((i) => i.variant_id) },
    ...(pricing ? { context: { calculated_price: QueryContext(pricing) } } : {}),
  });
  const rows = new Map((data as VariantRow[]).map((v) => [v.id, v]));
  const productIds = [...new Set([...rows.values()].map((v) => v.product?.id).filter(Boolean))];
  const [available, levels] = await Promise.all([
    variantAvailability(container, productIds as string[]),
    // Quantity prices (issue 1510): each line at the price the cart charges for its quantity.
    pricing ? quantityLevels(container, [...rows.keys()], pricing) : new Map<string, StoreTier[]>(),
  ]);

  const lines: StoredLine[] = [];
  const problems: LineProblem[] = [];
  for (const item of items) {
    const v = rows.get(item.variant_id);
    if (
      !v?.product ||
      v.product.status !== ProductStatus.PUBLISHED ||
      !channel ||
      !(v.product.sales_channels ?? []).some((c) => c.id === channel)
    ) {
      problems.push({ variant_id: item.variant_id, reason: "not_found" });
      continue;
    }
    const amount = Number(v.calculated_price?.calculated_amount);
    if (v.price_info?.call_for_price === true || !Number.isFinite(amount) || amount <= 0) {
      problems.push({ variant_id: item.variant_id, reason: "no_price" });
      continue;
    }
    const qty = available[v.id] ?? null;
    if (qty !== null && qty < item.quantity) {
      problems.push({ variant_id: item.variant_id, reason: "out_of_stock" });
      continue;
    }
    const unit = unitPriceAt(levels.get(v.id), item.quantity) ?? Math.round(amount);
    const variantTitle = v.title && v.title !== "Default" ? ` · ${v.title}` : "";
    lines.push({
      role: "item",
      variant_id: v.id,
      product_id: v.product.id,
      title: `${v.product.title}${variantTitle}`,
      quantity: item.quantity,
      unit_price: unit,
      total: unit * item.quantity,
    });
  }
  return { lines, problems };
}

export class LinesUnavailable extends Error {
  constructor(readonly problems: LineProblem[]) {
    super("some lines cannot be quoted");
  }
}

/**
 * Creates a staff quotation: checks the customer account and the request (it must be that
 * customer's), prices the lines live, stores the PDF in the private bucket, then the row.
 * Audited `quotation.create` (source staff).
 */
export async function createStaffQuotation(
  scope: MedusaContainer,
  body: CreateQuotationBody,
  actor: AuditActor,
) {
  const [customer] = await scope
    .resolve(Modules.CUSTOMER)
    .listCustomers({ id: body.customer_id }, { select: ["id", "has_account"], take: 1 });
  if (!customer?.has_account) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, "No customer account with this id.");
  }
  if (body.request_id) {
    const [request] = await scope
      .resolve<DemandModuleService>(DEMAND_MODULE)
      .listProductRequests({ id: body.request_id, customer_id: body.customer_id }, { take: 1 });
    if (!request) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "That request is not one of this customer's requests.",
      );
    }
  }
  const { lines, problems } = await liveLines(scope, body.lines);
  if (problems.length) throw new LinesUnavailable(problems);
  const subtotal = lines.reduce((s, l) => s + l.total, 0);

  const svc = accountService(scope);
  const number = await svc.nextQuotationNumber();
  const quoted_at = new Date();
  const expires_at = quotationExpiry(quoted_at);
  const { pdf } = await staffQuotePdf(
    scope,
    { title: body.title, lines, subtotal, total: subtotal },
    body.locale,
    { number, expires_at, quoted_at },
  );
  if (!pdf) throw new RenderBusy();

  const files = scope.resolve(Modules.FILE);
  const [file] = await files.createFiles([
    {
      filename: `builder-quotation-${randomUUID()}.pdf`,
      mimeType: "application/pdf",
      content: pdf.toString("base64"),
      access: "private" as const,
    },
  ]);
  if (!file?.id) throw new Error("quotation PDF was not stored");

  let row: { id: string };
  try {
    row = await svc.createQuotations({
      number,
      customer_id: body.customer_id,
      title: body.title,
      source: "staff",
      request_id: body.request_id ?? null,
      lines: lines as unknown as Record<string, unknown>,
      subtotal,
      total: subtotal,
      locale: body.locale,
      quoted_at,
      expires_at,
      pdf_file_id: file.id,
      created_by: actor.user_id,
    });
  } catch (err) {
    await dropPrivateFile(scope, file.id);
    throw err;
  }
  await recordAudit(scope, {
    actor,
    action: "quotation.create",
    entity_type: "quotation",
    entity_id: row.id,
    after: {
      number,
      source: "staff",
      title: body.title,
      customer_id: body.customer_id,
      request_id: body.request_id ?? null,
      lines: lines.map((l) => ({
        variant_id: l.variant_id,
        quantity: l.quantity,
        unit_price: l.unit_price,
      })),
      total: subtotal,
      expires_at,
    },
  });
  return svc.retrieveQuotation(row.id);
}

/**
 * Cancels a quotation that is still quoted (expired ones too). Accepted or cancelled: 409. One
 * conditional update, so it cannot race an Accept. Audited `quotation.cancel`.
 */
export async function cancelQuotation(scope: MedusaContainer, id: string, actor: AuditActor) {
  const svc = accountService(scope);
  const q = await svc.retrieveQuotation(id); // 404 when missing
  const pg = scope.resolve(ContainerRegistrationKeys.PG_CONNECTION);
  const changed = await pg("quotation")
    .where({ id, status: "quoted" })
    .whereNull("deleted_at")
    .update({ status: "cancelled", updated_at: new Date() });
  if (!changed) {
    throw new MedusaError(
      MedusaError.Types.NOT_ALLOWED,
      `This quotation is ${(await svc.retrieveQuotation(id)).status} and cannot be cancelled.`,
    );
  }
  await recordAudit(scope, {
    actor,
    action: "quotation.cancel",
    entity_type: "quotation",
    entity_id: id,
    before: { status: q.status, number: q.number },
    after: { status: "cancelled" },
  });
  return svc.retrieveQuotation(id);
}
