import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { stockShortages } from "../lib/cart-stock";
import { GATEWAYS } from "../lib/payments/gateways";
import { AUDIT_LOG_MODULE } from "../modules/audit-log";
import type AuditLogModuleService from "../modules/audit-log/service";
import { recordAudit } from "../lib/audit/record";

const ACTION = "order.paid_without_stock";

type Payment = { provider_id: string; data?: Record<string, unknown> | null };
type OrderRow = {
  display_id?: number;
  sales_channel_id?: string | null;
  items?: ({ variant_id?: string | null; quantity: unknown; title?: string } | null)[];
  payment_collections?: ({ payments?: (Payment | null)[] | null } | null)[];
};

const gatewayOf = (p: Payment | null) =>
  GATEWAYS.find((g) => g.provider_id === p?.provider_id)?.slug;

/**
 * An order paid online is never refused for stock, because the money is already taken (issues
 * 1775, 1795). When it took more than there is, staff get one activity entry with the order
 * number, the products and how many are short; they decide what to do, nothing is refunded here.
 * Runs after the order is saved, so it cannot hold up or fail it; a failure is tried again by the
 * event bus.
 */
export default async function orderPaidWithoutStock({
  event: { data },
  container,
}: SubscriberArgs<{ id: string }>) {
  const { data: orders } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: [
      "display_id",
      "sales_channel_id",
      "items.id",
      "items.variant_id",
      "items.quantity",
      "items.title",
      "payment_collections.payments.provider_id",
      "payment_collections.payments.data",
    ],
    filters: { id: data.id },
  });
  const order = orders[0] as unknown as OrderRow | undefined;
  const payment = (order?.payment_collections ?? [])
    .flatMap((c) => c?.payments ?? [])
    .find((p) => gatewayOf(p));
  if (!order || !payment) return;
  const lines = (order.items ?? []).filter((i) => !!i);
  const shortages = await stockShortages(container, order.sales_channel_id, lines, {
    reserved: true,
  });
  if (!shortages.length) return;
  const short = new Map<string, number>();
  for (const { line, wanted, available } of shortages) {
    const title = line.title ?? "";
    short.set(title, (short.get(title) ?? 0) + wanted - available);
  }
  const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
  // One entry per order, also when the event comes twice at the same moment.
  await container.resolve(Modules.LOCKING).execute(`${ACTION}:${data.id}`, async () => {
    const [known] = await audit.listAuditEntries(
      { action: ACTION, entity_id: data.id },
      { select: ["id"], take: 1 },
    );
    if (known) return;
    await recordAudit(container, {
      actor: { user_id: null, role: null },
      action: ACTION,
      entity_type: "order",
      entity_id: data.id,
      after: {
        // Named and written as in `payment.refund_needed` (issue 500): one list shows them all.
        gateway: gatewayOf(payment),
        // Our order id at the gateway: what both merchant panels show.
        reference: String(payment.data?.ref),
        amount: String(payment.data?.amount),
        order: order.display_id,
        products: [...short].map(([title, n]) => ({ title, short: n })),
      },
      source: "system",
    });
  });
}

export const config: SubscriberConfig = { event: "order.placed" };
