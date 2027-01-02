import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { createOrderCreditLinesWorkflow } from "@medusajs/medusa/core-flows";
import { auditActor } from "./audit/actor";
import { type AuditActor, recordAuditWithRetry } from "./audit/record";
import { JOB_ALERT } from "./job-alerts";
import { CREDIT_REFERENCE, graph, returnsOf } from "./replacement-return";

// The old product of an exchange or claim arrives after all, through a new return, after staff closed
// its return and took its price off (issue 2003). The order would then count its price twice and say
// that the shop owes it to the customer. The price that was taken off is added again. Never a refund.

export const ARRIVED_REFERENCE = "return_arrived";

const TRIES = 3;

type CreditLine = {
  amount: unknown;
  reference?: string | null;
  reference_id?: string | null;
  metadata?: { created_in_version?: number } | null;
};
type Line = {
  id: string;
  return_received_total?: unknown;
  return_dismissed_total?: unknown;
  detail?: { return_received_quantity?: unknown; return_dismissed_quantity?: unknown } | null;
};
type Change = {
  return_id?: string | null;
  version: number;
  actions?: { action: string; details?: unknown }[];
};

/** The order's version that brought it. Its `created_at` is no help: each version copies the lines. */
const since = (c: CreditLine) => c.metadata?.created_in_version ?? 0;

/** What Medusa took off the order's total for one unit of a line that came back. */
function unitValue(line: Line | undefined) {
  const units =
    Number(line?.detail?.return_received_quantity ?? 0) +
    Number(line?.detail?.return_dismissed_quantity ?? 0);
  const total =
    Number(line?.return_received_total ?? 0) + Number(line?.return_dismissed_total ?? 0);
  return units > 0 ? total / units : 0;
}

/**
 * Units that this receipt brought for each closed return in `closed`. A unit counts for one of them only,
 * the oldest first, and only when it came after the price was taken off. `version`: the order's, of
 * this receipt.
 */
function unitsOfReceipt(
  closed: { id: string; since: number; units: Map<string, number> }[],
  changes: Change[],
  returnId: string,
) {
  const receipts = changes
    .map((c) => ({
      return_id: c.return_id,
      version: c.version,
      units: (c.actions ?? [])
        .filter((a) => ["RECEIVE_RETURN_ITEM", "RECEIVE_DAMAGED_RETURN_ITEM"].includes(a.action))
        .map((a) => a.details as { reference_id: string; quantity: unknown }),
    }))
    .filter((c) => c.units.length)
    .sort((a, b) => a.version - b.version);
  const last = receipts.filter((c) => c.return_id === returnId).at(-1);
  const came = new Map<string, Map<string, number>>();
  for (const receipt of receipts) {
    for (const { reference_id, quantity } of receipt.units) {
      let left = Number(quantity);
      for (const r of closed) {
        const open = r.units.get(reference_id) ?? 0;
        const taken = receipt.version > r.since ? Math.min(left, open) : 0;
        if (!taken) continue;
        r.units.set(reference_id, open - taken);
        left -= taken;
        if (receipt !== last) continue;
        const lines = came.get(r.id) ?? new Map<string, number>();
        came.set(r.id, lines.set(reference_id, (lines.get(reference_id) ?? 0) + taken));
      }
    }
  }
  return { came, version: last?.version ?? 0 };
}

/**
 * After a receipt of `returnId`: adds the price again of what came back although it was taken off. The
 * smallest of what was taken off and not added again yet, the value of the units that came now, and
 * what the order shows as owed to the customer. The caller holds the order's lock.
 */
export async function chargeArrived(
  container: MedusaContainer,
  orderId: string,
  returnId: string,
  actor: AuditActor,
) {
  const [order] = await graph<{ items?: Line[]; credit_lines?: CreditLine[] }>(
    container,
    "order",
    ["id", "total", "items.*", "items.detail.*", "credit_lines.*"],
    { id: orderId },
  );
  const lines = order?.credit_lines ?? [];
  const credits = lines
    .filter((c) => c.reference === CREDIT_REFERENCE && c.reference_id)
    .sort((a, b) => since(a) - since(b));
  if (!credits.length) return;
  const [returns, changes] = await Promise.all([
    returnsOf(container, { id: credits.map((c) => c.reference_id) }),
    container
      .resolve(Modules.ORDER)
      .listOrderChanges({ order_id: orderId, status: "confirmed" } as object, {
        relations: ["actions"],
        take: null,
      }),
  ]);
  const { came, version } = unitsOfReceipt(
    credits.map((c) => ({
      id: c.reference_id!,
      since: since(c),
      units: new Map(
        (returns.find((r) => r.id === c.reference_id)?.items ?? []).map((i) => [
          i.item_id,
          Number(i.quantity),
        ]),
      ),
    })),
    changes as unknown as Change[],
    returnId,
  );
  for (const credit of credits) {
    const closedId = credit.reference_id!;
    const value = [...(came.get(closedId) ?? [])].reduce(
      (sum, [item, units]) => sum + units * unitValue(order!.items?.find((i) => i.id === item)),
      0,
    );
    if (!value) continue;
    // A negative line adds to what the customer owes.
    const again = lines.filter(
      (c) => c.reference === ARRIVED_REFERENCE && c.reference_id === closedId,
    );
    const sum = (list: CreditLine[]) => list.reduce((n, c) => n - Number(c.amount), 0);
    const left = Number(credit.amount) - sum(again);
    // Saved for this receipt by a try that ended with an error.
    const saved = sum(again.filter((c) => since(c) > version));
    // Without `total`: the stored balance, as everywhere else (FIELDS in lib/cash-payment.ts).
    const [now] = await graph<{ summary?: { pending_difference?: unknown } }>(
      container,
      "order",
      ["id", "summary.*"],
      { id: orderId },
    );
    const amount = Math.min(left, value - saved, -Number(now?.summary?.pending_difference ?? 0));
    if (!(amount > 0)) continue;
    await createOrderCreditLinesWorkflow(container).run({
      input: {
        id: orderId,
        credit_lines: [{ amount: -amount, reference: ARRIVED_REFERENCE, reference_id: closedId }],
      },
    });
    await recordAuditWithRetry(container, {
      actor,
      action: "order.return_arrived_after_all",
      entity_type: "order",
      entity_id: orderId,
      after: { return_id: returnId, closed_return_id: closedId, added_again: Math.round(amount) },
    });
  }
}

/**
 * On `POST /admin/returns/:id/receive/confirm`, after `keepCashOpenAfter`, so that this runs first, inside
 * the same lock and before the answer. The receipt is saved and cannot be undone from here: when this
 * fails, the owner gets an email (infra/scripts/log-alerts.sh).
 */
export function chargeArrivedAfter(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const orderId = res.locals.lockedOrderId as string | undefined;
  if (!orderId) return next();
  const charge = async () => {
    for (let tried = 1; ; tried++) {
      try {
        return await chargeArrived(req.scope, orderId, req.params.id!, auditActor(req));
      } catch (err) {
        if (tried < TRIES) continue;
        const logger = req.scope.resolve(ContainerRegistrationKeys.LOGGER);
        logger.error(`${JOB_ALERT} price of an arrived product not added again: ids=${orderId}`);
        logger.error(`[return arrived] ${orderId}: ${(err as Error).message}`);
        return;
      }
    }
  };
  const json = res.json.bind(res);
  res.json = ((body: unknown) => {
    res.json = json;
    if (res.statusCode >= 300) return json(body);
    void charge().finally(() => json(body));
    return res;
  }) as typeof res.json;
  next();
}
