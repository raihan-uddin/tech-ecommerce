import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { recordAudit } from "../lib/audit/record";
import { sessionIdOf } from "../lib/payments/gateway-provider";
import { AUDIT_LOG_MODULE } from "../modules/audit-log";
import type AuditLogModuleService from "../modules/audit-log/service";

const ACTION = "payment.placed_after_all";

type Payment = { canceled_at?: unknown; data?: Record<string, unknown> | null };
type OrderRow = {
  display_id?: number;
  created_at: string | Date;
  payment_collections?: ({ payments?: (Payment | null)[] | null } | null)[];
};

/**
 * Saving a payment failed at first, so staff were told that a refund is needed; then the next try
 * placed the order with that same payment (issue 2169). Staff read it beside the first entry, so
 * nobody refunds a good order. Only the payments the order was placed with: an earlier one that was
 * taken as well still has to go back. Once per payment, also when the event comes twice.
 */
export default async function paymentPlacedAfterAll({
  event: { data },
  container,
}: SubscriberArgs<{ id: string }>) {
  const { data: orders } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: [
      "display_id",
      "created_at",
      "payment_collections.payments.canceled_at",
      "payment_collections.payments.data",
    ],
    filters: { id: data.id },
  });
  const order = orders[0] as unknown as OrderRow | undefined;
  const sessions = (order?.payment_collections ?? []).flatMap((c) =>
    (c?.payments ?? []).flatMap((p) =>
      p && !p.canceled_at && typeof p.data?.ref === "string" ? [sessionIdOf(p.data.ref)] : [],
    ),
  );
  if (!sessions.length) return;
  const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
  for (const id of sessions) {
    const [told] = await audit.listAuditEntries(
      { action: "payment.refund_needed", entity_id: id },
      { order: { created_at: "ASC" }, take: 1 },
    );
    // Told after the order was placed: that is about this order, and still true.
    if (!told || new Date(told.created_at) > new Date(order!.created_at)) continue;
    await container.resolve(Modules.LOCKING).execute(`${ACTION}:${id}`, async () => {
      const [known] = await audit.listAuditEntries(
        { action: ACTION, entity_id: id },
        { select: ["id"], take: 1 },
      );
      if (known) return;
      const { gateway, reference, amount } = (told.after ?? {}) as Record<string, unknown>;
      await recordAudit(container, {
        actor: { user_id: null, role: null },
        action: ACTION,
        entity_type: "payment",
        entity_id: id,
        after: { gateway, reference, amount, order: order!.display_id },
        source: "system",
      });
    });
  }
}

export const config: SubscriberConfig = { event: "order.placed" };
