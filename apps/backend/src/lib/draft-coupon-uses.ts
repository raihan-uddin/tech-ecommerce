import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { type Counted, countUse, pgOf, type Raw, takeBackUse } from "./payments/kept-discount";

/**
 * A coupon on an order that staff make counts as a use when the draft becomes an order (issue 2049);
 * Medusa counts only orders from the shop. What was counted is noted on the draft (this metadata key)
 * in the same transaction, so a second try after a stop of the server counts once. Staff cannot
 * write it (SERVER_ORDER_METADATA_KEYS in api/middlewares.ts).
 */
export const COUPON_USES = "coupon_uses";

async function noteOf(trx: { raw: Raw }, orderId: string) {
  const { rows } = await trx.raw<{ note: Counted[] | null }>(
    `select metadata -> '${COUPON_USES}' as note from "order" where id = ? for update`,
    [orderId],
  );
  return rows[0]?.note ?? [];
}

const BUSY =
  "The order was not created, and the draft has not changed: other orders with the same promotion are being placed right now. Try again in a moment. / " +
  "অর্ডারটি তৈরি হয়নি, খসড়াটি আগের মতোই আছে: এই মুহূর্তে একই প্রমোশনে অন্য অর্ডার হচ্ছে। একটু পরে আবার চেষ্টা করুন।";
/** Postgres: a coupon was held by others for longer than `holdLimits` waits. */
const isBusy = (err: unknown) => (err as { code?: string } | null)?.code === "55P03";

const usedUp = (codes: string) =>
  `Not converted: the promotion ${codes} has reached its limit, for everybody or for this customer. Remove it from the order, or ask the Owner to raise the limit. / ` +
  `অর্ডার তৈরি হয়নি: ${codes} প্রমোশনের লিমিট শেষ, সবার জন্য অথবা এই গ্রাহকের জন্য। অর্ডার থেকে প্রমোশনটি সরিয়ে দিন, অথবা মালিককে লিমিট বাড়াতে বলুন।`;

type Discounted = {
  adjustments?: { promotion_id: string | null; amount: unknown; version: number }[] | null;
};

/**
 * Counts the promotions on this draft, all or nothing. Refused when one has no use left. One that has
 * ended since staff added it still counts: the price was agreed. The caller holds the order's lock.
 */
export async function countDraftUses(container: MedusaContainer, orderId: string) {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: ["version", "items.adjustments.*", "shipping_methods.adjustments.*"],
    filters: { id: orderId },
  });
  const order = data[0] as unknown as {
    version: number;
    items?: Discounted[];
    shipping_methods?: Discounted[];
  };
  const uses = [...(order.items ?? []), ...(order.shipping_methods ?? [])]
    .flatMap((line) => line.adjustments ?? [])
    .flatMap(({ promotion_id, amount, version }) =>
      promotion_id && version === order.version ? [{ promotion_id, amount: Number(amount) }] : [],
    );
  const count = async (trx: { raw: Raw }) => {
    const before = await noteOf(trx, orderId);
    if (!before.length && !uses.length) return;
    // Counted by a try that stopped; the draft may have changed since.
    await takeBackUse(trx, before);
    const { refused, counted } = await countUse(trx, uses, orderId);
    const over = refused.filter((r) => r.over).map((r) => r.code);
    if (over.length) throw new MedusaError(MedusaError.Types.NOT_ALLOWED, usedUp(over.join(", ")));
    await trx.raw(
      `update "order" set metadata = coalesce(metadata, '{}') || jsonb_build_object('${COUPON_USES}', ?::jsonb)
        where id = ?`,
      [JSON.stringify(counted), orderId],
    );
  };
  await pgOf(container)
    .transaction(count)
    .catch((err: unknown) => {
      throw isBusy(err) ? new MedusaError(MedusaError.Types.NOT_ALLOWED, BUSY) : err;
    });
}

/**
 * The draft did not become an order: takes back what `countDraftUses` counted, once. When it is an
 * order after all (Medusa could not undo the conversion), the use stays counted.
 */
export async function takeBackDraftUses(container: MedusaContainer, orderId: string) {
  await pgOf(container).transaction(async (trx) => {
    const { rows } = await trx.raw(
      `select 1 from "order" where id = ? and is_draft_order for update`,
      [orderId],
    );
    if (!rows.length) return;
    await takeBackUse(trx, await noteOf(trx, orderId));
    await trx.raw(`update "order" set metadata = metadata - '${COUPON_USES}' where id = ?`, [
      orderId,
    ]);
  });
}
