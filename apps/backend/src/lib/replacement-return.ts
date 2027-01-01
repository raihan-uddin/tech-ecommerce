import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";
import { createOrderCreditLinesWorkflow } from "@medusajs/medusa/core-flows";
import { closeReplacementReturnWorkflow } from "../workflows/orders/close-replacement-return";
import { type AuditActor, recordAuditWithRetry } from "./audit/record";
import {
  canHoldCash,
  inShop,
  carriedBy,
  deliveryToCome,
  type FulfilmentRow,
  type OrderRow,
  PARCEL_COD_FIELDS,
} from "./courier-api/booking";
import { stillWaiting } from "./order-return";
import { RETURN_NOTICE_MODULE } from "../modules/return-notice";
import type ReturnNoticeModuleService from "../modules/return-notice/service";

// The old product of an exchange or claim that never comes back (issue 2003). Closing its return
// moves no money and no stock: the customer has the product, so the order counts its price again.

/** Why the old product does not come back. */
export const NOT_COMING = ["customer_keeps", "lost", "unreachable", "other"] as const;
export type NotComing = (typeof NOT_COMING)[number];
/** Why the customer does not pay for it. */
export const NOT_CHARGED = ["faulty", "lost", "agreed", "other"] as const;
export type NotCharged = (typeof NOT_CHARGED)[number];

/** Medusa's own change record of the closed return carries the reason under this key. */
export const NOT_COMING_KEY = "not_coming";
/** The credit line of a product that is not charged: one per return. */
export const CREDIT_REFERENCE = "return";

type ReturnRow = {
  id: string;
  status: string;
  canceled_at?: unknown;
  exchange_id?: string | null;
  claim_id?: string | null;
  items?: { item_id: string; quantity: unknown }[];
  fulfillments?: FulfilmentRow[];
  shipping_methods?: { amount: unknown }[];
};

/** For the order page, amounts in whole taka. */
export type ReplacementReturn = {
  id: string;
  kind: "exchange" | "claim";
  /** As Medusa's "Activity" box writes it: "Exchange #1A2B3C4 requested". */
  number: string;
  /** `part`: some of the old products arrived. `closed`: here, with a reason. */
  state: "waiting" | "part" | "part_finished" | "closed";
  /** `waiting`: what the customer has to pay once the return is closed. */
  owed: number;
  /** `waiting`: the parcel with the old product is marked as sent. */
  sent_back: boolean;
  /** `closed`: why, and what can still be taken off for it. */
  reason: NotComing | null;
  not_charged: number;
};

export const graph = async <T>(
  container: MedusaContainer,
  entity: string,
  fields: string[],
  filters: object,
) =>
  (await container.resolve(ContainerRegistrationKeys.QUERY).graph({ entity, fields, filters }))
    .data as unknown as T[];

export const returnsOf = async (container: MedusaContainer, filters: object) =>
  (
    await graph<ReturnRow>(
      container,
      "return",
      [
        "id",
        "status",
        "canceled_at",
        "exchange_id",
        "claim_id",
        "items.item_id",
        "items.quantity",
        "fulfillments.*",
        "shipping_methods.amount",
      ],
      filters,
    )
  ).filter((r) => r.exchange_id || r.claim_id);

/** Stored balance: without `total` (see FIELDS in lib/cash-payment.ts), so goods on their way count. */
const owedOf = async (container: MedusaContainer, orderId: string) => {
  const [order] = await graph<OrderRow>(container, "order", PARCEL_COD_FIELDS, { id: orderId });
  return { order: order!, owed: Math.max(0, Number(order!.summary?.pending_difference ?? 0)) };
};

/** Reasons of the returns that were closed here, by return. */
async function closedHere(container: MedusaContainer, returnIds: string[]) {
  const changes = returnIds.length
    ? await container
        .resolve(Modules.ORDER)
        .listOrderChanges({ return_id: returnIds, status: "confirmed" } as object, {
          select: ["id", "return_id", "metadata"],
          take: null,
        })
    : [];
  return new Map(
    changes.flatMap((c) => {
      const reason = (c.metadata as Record<string, unknown> | null)?.[NOT_COMING_KEY];
      return NOT_COMING.includes(reason as NotComing)
        ? [[c.return_id as string, reason as NotComing]]
        : [];
    }),
  );
}

/**
 * What may be taken off for a closed return: the price of its products as the customer bought them
 * (after discounts), never more than is owed; 0 once it was done.
 */
async function notChargedAmount(
  container: MedusaContainer,
  orderId: string,
  r: ReturnRow,
  owed: number,
) {
  type Line = {
    id: string;
    quantity: unknown;
    total: unknown;
    detail?: { return_received_quantity?: unknown; return_dismissed_quantity?: unknown } | null;
  };
  const [order] = await graph<{
    items?: Line[];
    credit_lines?: { reference?: string | null; reference_id?: string | null }[];
  }>(
    container,
    "order",
    [
      "id",
      "total",
      "items.*",
      "items.detail.*",
      "credit_lines.reference",
      "credit_lines.reference_id",
    ],
    { id: orderId },
  );
  const done = (order?.credit_lines ?? []).some(
    (c) => c.reference === CREDIT_REFERENCE && c.reference_id === r.id,
  );
  if (done) return 0;
  const price = (r.items ?? []).reduce((sum, i) => {
    const line = order?.items?.find((x) => x.id === i.item_id);
    if (!line) return sum;
    // Medusa's line total leaves out what came back.
    const left =
      Number(line.quantity) -
      Number(line.detail?.return_received_quantity ?? 0) -
      Number(line.detail?.return_dismissed_quantity ?? 0);
    return left > 0 ? sum + (Number(line.total) / left) * Math.min(left, Number(i.quantity)) : sum;
  }, 0);
  return Math.min(price, owed);
}

/** What the customer pays for the way back: Medusa takes it off when the return is closed. */
const wayBackFee = (r: ReturnRow) =>
  (r.shipping_methods ?? []).reduce((sum, m) => sum + Number(m.amount), 0);

const wasSent = (r: ReturnRow) =>
  (r.fulfillments ?? []).some((f) => !f.canceled_at && (f.shipped_at || f.delivered_at));

/** The returns of exchanges and claims that staff can still do something with. */
export async function replacementReturns(
  container: MedusaContainer,
  orderId: string,
): Promise<ReplacementReturn[]> {
  const rows = (await returnsOf(container, { order_id: orderId })).filter(
    (r) => r.canceled_at || ["requested", "partially_received"].includes(r.status),
  );
  if (!rows.length) return [];
  const ids = (list: ReturnRow[]) => list.map((r) => r.id);
  const partly = rows.filter((r) => !r.canceled_at && r.status === "partially_received");
  const [{ owed }, reasons, waiting, notices] = await Promise.all([
    owedOf(container, orderId),
    closedHere(container, ids(rows.filter((r) => r.canceled_at))),
    partly.length ? stillWaiting(container, ids(partly)) : new Set<string>(),
    container
      .resolve<ReturnNoticeModuleService>(RETURN_NOTICE_MODULE)
      .listReturnNotices({ return_id: ids(rows) }, { take: null as never }),
  ]);
  const finished = new Set(notices.filter((n) => n.finished_at).map((n) => n.return_id));
  const list: ReplacementReturn[] = [];
  for (const r of rows) {
    const reason = reasons.get(r.id) ?? null;
    const state = r.canceled_at
      ? reason && "closed"
      : r.status === "requested"
        ? "waiting"
        : waiting.has(r.id) && (finished.has(r.id) ? "part_finished" : "part");
    if (!state) continue;
    const not_charged =
      state === "closed" ? Math.round(await notChargedAmount(container, orderId, r, owed)) : 0;
    // Closed, and nothing more to decide.
    if (state === "closed" && !not_charged) continue;
    list.push({
      id: r.id,
      kind: r.exchange_id ? "exchange" : "claim",
      number: (r.exchange_id ?? r.claim_id)!.slice(-7),
      state,
      owed: Math.round(state === "waiting" ? Math.max(0, owed - wayBackFee(r)) : owed),
      sent_back: state === "waiting" && wasSent(r),
      reason,
      not_charged,
    });
  }
  return list;
}

/** A product of the order did not leave yet; `packed`: it is in a parcel already. */
function toSend(order: OrderRow): { packed: boolean } | null {
  const packed = (order.fulfillments ?? []).some(
    (f) =>
      !f.canceled_at &&
      canHoldCash(order, f) &&
      !f.shipped_at &&
      !f.delivered_at &&
      !carriedBy(inShop(f)),
  );
  return packed || deliveryToCome(order) ? { packed } : null;
}

export type Refusal = { code: string; message: string };

const CHANGED: Refusal = {
  code: "return_changed",
  message:
    "Nothing was changed: this return is different now. Load the page again and check it. / " +
    "কিছু বদলানো হয়নি: এই রিটার্নটি এর মধ্যে বদলে গেছে। পেজটি আবার লোড করে দেখে নিন।",
};
const SENT_BACK: Refusal = {
  code: "sent_back",
  message:
    "Nothing was changed: the parcel with the old product is marked as sent back to us. Is it still on its way? Then wait. Was it lost? Choose the reason “It was lost on the way” and write what the courier said. / " +
    "কিছু বদলানো হয়নি: পুরোনো পণ্যের পার্সেলটি আমাদের কাছে ফেরত পাঠানো হয়েছে বলে মার্ক করা আছে। এখনো পথে আছে? তাহলে অপেক্ষা করুন। হারিয়ে গেছে? তাহলে “পথে হারিয়ে গেছে” কারণটি বেছে নিন এবং কুরিয়ার কী বলেছে তা লিখুন।",
};
const notSent = (r: Pick<ReplacementReturn, "kind" | "number">, packed: boolean): Refusal => {
  const en = r.kind;
  const bn = r.kind === "exchange" ? "এক্সচেঞ্জটি" : "ক্লেইমটি";
  const line = `“${r.kind === "exchange" ? "Exchange" : "Claim"} #${r.number} requested”`;
  return {
    code: "not_sent",
    message:
      `Nothing was changed: the new product is not sent yet. Should the customer still get it? Send it first, then close the return. If not, cancel the whole ${en}. ${packed ? "Is the new product already packed? Then cancel its parcel first. " : ""}On the order page, in “Activity”, press “Cancel” under ${line}. / ` +
      `কিছু বদলানো হয়নি: নতুন পণ্যটি এখনো পাঠানো হয়নি। গ্রাহক কি নতুন পণ্যটি পাবেন? তাহলে আগে সেটি পাঠান, তারপর রিটার্নটি বন্ধ করুন। না পেলে পুরো ${bn} বাতিল করুন। ${packed ? "নতুন পণ্যটি কি আগেই প্যাক করা হয়েছে? তাহলে আগে তার পার্সেলটি বাতিল করুন। এরপর " : ""}অর্ডারের পেজে “Activity” অংশে ${line} লেখার নিচে “Cancel” চাপুন।`,
  };
};

/**
 * Closes the return of an exchange or claim whose old product never comes. `owed` = what the page
 * said the customer has to pay then. The caller holds the order's lock, and `keepCashOpenAfter` puts
 * the open payment right; while a product is still to be sent, its parcel would ask for that money,
 * so it is refused. A way back that is marked as sent is closed only as lost, with a note.
 */
export async function closeReplacementReturn(
  container: MedusaContainer,
  returnId: string,
  input: { reason: NotComing; owed: number; note?: string | undefined },
  actor: AuditActor,
  orderId: string | undefined,
): Promise<Refusal | null> {
  if (!orderId) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Return not found");
  const row = (await replacementReturns(container, orderId)).find((r) => r.id === returnId);
  if (row?.state !== "waiting" || row.owed !== input.owed) return CHANGED;
  const { order } = await owedOf(container, orderId);
  const unsent = toSend(order);
  if (unsent) return notSent(row, unsent.packed);
  const note = input.note?.replaceAll("\0", "").trim();
  if (row.sent_back && (input.reason !== "lost" || !note)) return SENT_BACK;
  const [r] = await returnsOf(container, { id: returnId });
  await closeReplacementReturnWorkflow(container).run({
    input: {
      order_id: orderId,
      return_id: returnId,
      // A label that was made and never used. One that was sent stays as it is.
      unused_parcels: (r!.fulfillments ?? [])
        .filter((f) => !f.canceled_at && !f.shipped_at && !f.delivered_at)
        .map((f) => f.id),
      metadata: { [NOT_COMING_KEY]: input.reason },
      note: note ?? "",
      actor,
    },
  });
  await recordAuditWithRetry(container, {
    actor,
    action: "order.return_not_coming",
    entity_type: "order",
    entity_id: orderId,
    after: {
      return_id: returnId,
      [`${row.kind}_id`]: r!.exchange_id ?? r!.claim_id,
      reason: input.reason,
      owed: row.owed,
      sent_back: row.sent_back,
      note_given: !!note,
    },
  });
  return null;
}

/**
 * Takes the price of the old product off what the customer owes, once per closed return, as Medusa's
 * own credit line. No money goes back. `amount` = what the page showed.
 */
export async function doNotCharge(
  container: MedusaContainer,
  returnId: string,
  input: { reason: NotCharged; amount: number },
  actor: AuditActor,
  orderId: string | undefined,
): Promise<Refusal | null> {
  if (!orderId) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Return not found");
  const row = (await replacementReturns(container, orderId)).find((r) => r.id === returnId);
  if (row?.state !== "closed" || row.not_charged !== input.amount) return CHANGED;
  const { owed } = await owedOf(container, orderId);
  await createOrderCreditLinesWorkflow(container).run({
    input: {
      id: orderId,
      credit_lines: [
        {
          amount: Math.min(input.amount, owed),
          reference: CREDIT_REFERENCE,
          reference_id: returnId,
        },
      ],
    },
  });
  await recordAuditWithRetry(container, {
    actor,
    action: "order.return_not_charged",
    entity_type: "order",
    entity_id: orderId,
    before: { owed: Math.round(owed) },
    after: { return_id: returnId, reason: input.reason, taken_off: input.amount },
  });
  return null;
}
