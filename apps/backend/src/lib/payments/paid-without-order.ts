import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { AUDIT_LOG_MODULE } from "../../modules/audit-log";
import type AuditLogModuleService from "../../modules/audit-log/service";
import { recordAudit } from "../audit/record";
import { askGateway } from "./ask-gateway";
import { sessionRef } from "./gateway-provider";
import { GATEWAYS, isGatewayProvider, panelReference } from "./gateways";

const ACTION = "payment.refund_needed";

/** An order is made within this time, also with a slow gateway. */
const MAKING_MS = 10 * 60 * 1000;

/**
 * The cart is ordered, or its order is being made right now: Medusa marks it before it asks the
 * gateway. Then the stock is short because this cart holds it. An old mark without an order says
 * nothing: staff must hear of that payment.
 */
async function isOrdered(scope: MedusaContainer, collectionId: string) {
  const { data } = await scope.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "payment_collection",
    fields: ["cart.completed_at", "cart.order.id"],
    filters: { id: collectionId },
  });
  const cart = (data[0] as unknown as { cart?: CartState | null } | undefined)?.cart;
  if (cart?.order?.id) return true;
  return !!cart?.completed_at && Date.now() - +new Date(cart.completed_at) < MAKING_MS;
}
type CartState = { completed_at?: string | Date | null; order?: { id: string } | null };

/**
 * The cart cannot become an order (too little stock), but the shopper may have paid for it before
 * (issue 1795). Every open payment is looked up at its gateway: a question only, nothing is
 * completed, confirmed or taken. Paid: staff get one activity entry, however often this is asked,
 * and the answer is true. No answer: it is in the log, with the reference.
 * True as well, with nothing for staff, when the cart is ordered already (`isOrdered`), also when
 * that happens while the gateway is asked.
 */
export async function paidWithoutOrder(scope: MedusaContainer, collectionId: string) {
  if (await isOrdered(scope, collectionId)) return true;
  const { data } = await scope.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "payment_session",
    fields: ["id", "provider_id", "status", "created_at", "data"],
    filters: { payment_collection_id: collectionId, status: "pending" as never },
  });
  const logger = scope.resolve(ContainerRegistrationKeys.LOGGER);
  let found = false;
  for (const session of data.filter((s) => isGatewayProvider(s.provider_id))) {
    const said = await askGateway(scope, session);
    if (await isOrdered(scope, collectionId)) return true;
    if (said === "not_paid") continue;
    const { slug } = GATEWAYS.find((g) => g.provider_id === session.provider_id)!;
    const details = (session.data ?? {}) as Record<string, unknown>;
    const reference = panelReference(slug, details);
    if (said === "unknown") {
      logger.error(
        `[payments] ${slug}: too little stock for a cart with an open payment that could not be ` +
          `checked, reference ${reference}: check the merchant panel`,
      );
      continue;
    }
    found = true;
    const audit = scope.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
    const tellOnce = async () => {
      const [known] = await audit.listAuditEntries(
        { action: ACTION, entity_id: session.id },
        { select: ["id"], take: 1 },
      );
      if (known) return;
      logger.error(
        `[payments] ${slug}: PAID, BUT THE ORDER COULD NOT BE PLACED, reference ` +
          `${sessionRef(session.id)}: call the customer, then place the order or send the money back`,
      );
      await recordAudit(scope, {
        actor: { user_id: null, role: null },
        action: ACTION,
        entity_type: "payment",
        entity_id: session.id,
        after: { gateway: slug, reference, amount: String(details.amount) },
        source: "system",
      });
    };
    // The shopper is told that the payment is safe, also when the entry cannot be written now.
    await scope
      .resolve(Modules.LOCKING)
      .execute(`${ACTION}:${session.id}`, tellOnce)
      .catch((err: Error) =>
        logger.error(
          `[payments] ${slug}: paid without an order, reference ${reference}: call the customer ` +
            `(the activity entry failed: ${err.message})`,
        ),
      );
  }
  return found;
}
