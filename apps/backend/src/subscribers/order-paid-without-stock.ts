import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { stockShortages } from "../lib/cart-stock";
import { orderAlertRecipients, queueEmail } from "../lib/email/order-emails";
import { orderNumberFact } from "../lib/order-number";
import { GATEWAYS, panelReference } from "../lib/payments/gateways";
import { AUDIT_LOG_MODULE } from "../modules/audit-log";
import type AuditLogModuleService from "../modules/audit-log/service";
import { recordAudit } from "../lib/audit/record";
import { missingProducts, stockShortOf, stockWasChecked } from "../lib/stock-short";

const ACTION = "order.paid_without_stock";

type Payment = { provider_id: string; data?: Record<string, unknown> | null };
type OrderRow = {
  display_id?: number;
  sales_channel_id?: string | null;
  metadata?: Record<string, unknown> | null;
  items?: ({ variant_id?: string | null; quantity: unknown; title?: string } | null)[];
  payment_collections?: ({ payments?: (Payment | null)[] | null } | null)[];
};

const gatewayOf = (p: Payment | null) =>
  GATEWAYS.find((g) => g.provider_id === p?.provider_id)?.slug;

/**
 * An order paid online is never refused for stock, because the money is already taken (issues
 * 1775, 1795). When it took more than there is, staff get one activity entry with the order
 * number, the products and how many are short, and an email (issue 1820); they decide what to do,
 * nothing is refunded here.
 * Runs after the order is saved, so it cannot hold up or fail it; a failure is tried again by the
 * event bus.
 */
export default async function orderPaidWithoutStock({
  event: { data, name },
  container,
}: SubscriberArgs<{ id: string }>) {
  const { data: orders } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: [
      "display_id",
      "sales_channel_id",
      "metadata",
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
  // As the checkout saw it. Not written there (it could not look): counted now.
  let products = stockShortOf(order.metadata);
  if (!stockWasChecked(order.metadata)) {
    const lines = (order.items ?? []).filter((i) => !!i);
    products = missingProducts(
      await stockShortages(container, order.sales_channel_id, lines, { reserved: true }),
    );
  }
  if (!products.length) return;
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
        reference: panelReference(gatewayOf(payment)!, payment.data ?? {}),
        amount: String(payment.data?.amount),
        ...orderNumberFact(order.display_id),
        products,
      },
      source: "system",
    });
  });
  for (const to of await orderAlertRecipients(container)) {
    await queueEmail(container, {
      to,
      template: "staff-stock-short",
      ref: { order_id: data.id, locale: "en" },
      idempotency_key: `staff-stock-short:${data.id}:${to.toLowerCase()}`,
      trigger: name,
    });
  }
}

export const config: SubscriberConfig = { event: "order.placed" };
