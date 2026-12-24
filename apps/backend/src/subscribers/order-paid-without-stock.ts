import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { stockShortages } from "../lib/cart-stock";
import { isGatewayProvider } from "../lib/payments/gateways";
import { AUDIT_LOG_MODULE } from "../modules/audit-log";
import type AuditLogModuleService from "../modules/audit-log/service";
import { recordAudit } from "../lib/audit/record";

const ACTION = "order.paid_without_stock";

type OrderRow = {
  display_id?: number;
  sales_channel_id?: string | null;
  items?: ({ variant_id?: string | null; quantity: unknown; title?: string } | null)[];
  payment_collections?: ({ payments?: ({ provider_id: string } | null)[] | null } | null)[];
};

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
      "items.variant_id",
      "items.quantity",
      "items.title",
      "payment_collections.payments.provider_id",
    ],
    filters: { id: data.id },
  });
  const order = orders[0] as unknown as OrderRow | undefined;
  const online = (order?.payment_collections ?? []).some((c) =>
    (c?.payments ?? []).some((p) => isGatewayProvider(p?.provider_id)),
  );
  if (!order || !online) return;
  const lines = (order.items ?? []).filter((i) => !!i);
  const shortages = await stockShortages(container, order.sales_channel_id, lines, {
    reserved: true,
  });
  if (!shortages.length) return;
  const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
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
      order: order.display_id,
      products: shortages.map((s) => ({
        title: [
          ...new Set(
            lines.filter((l) => s.variant_ids.includes(l.variant_id!)).map((l) => l.title),
          ),
        ].join(", "),
        short: s.short,
      })),
    },
    source: "system",
  });
}

export const config: SubscriberConfig = { event: "order.placed" };
