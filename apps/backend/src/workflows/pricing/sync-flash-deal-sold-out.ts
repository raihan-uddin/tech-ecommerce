import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  when,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { batchPriceListPricesWorkflow } from "@medusajs/medusa/core-flows";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";
import {
  countClaimed,
  dealQuantities,
  isFlash,
  LIST_FIELDS,
  listDealPrices,
  SOLD_OUT_KEY,
  soldOutPrices,
  type DealPrice,
  type FlashList,
  type StoredPrice,
} from "../../lib/flash-deal";
import { refreshProducts } from "../../lib/flash-deal-refresh";
import { priceLockKey } from "../../lib/variant-price-lock";

// The deal quantity is a cap (issue 1073, owner decision 7 Dec 2026). For each product of a flash
// list: when the units ordered since the start reach its quantity, its prices are taken out of
// the list (the normal price applies again, and its card leaves the deal row) and kept in
// `metadata.flash_sold_out`; when that is no longer true (staff raised or removed the quantity,
// an order was cancelled, the list is no longer a flash deal) they are put back. Runs after
// every order placed or cancelled and at the deal's start (system actor), and after every save
// of the widget (the staff member). Audited as `price_list.flash_deal.sold_out` / `.restored`;
// a failed audit write undoes it.
//
// Safe to run any number of times, from any process, and after a crash half way:
// - One run at a time per list, and never during another save of it, across processes (the
//   locking module, Redis in production).
// - The copy is written before the prices are deleted, and prices are created before their copy
//   is dropped, so at every moment the prices exist in the list or in the copy.
// - The prices in the list are the truth. A product with a copy *and* prices in the list (a crash
//   between the two writes, or staff added it again in Medusa's own price list form) is repaired:
//   reached → the prices are deleted and the copy kept; not reached → the copy is dropped and
//   nothing is created.
// - A saved price whose variant is gone is dropped, not restored.
// - A product whose deal prices have a rule that is not a plain "equals" (a tier by cart total)
//   is not capped: such a rule cannot be put back through the price-list API as it was.
//
// Not solved: a cart priced just before the last unit sold may still complete at the deal price.

type Input = {
  price_list_id: string;
  /** Only these products (those of an order); omitted = every product of the list. */
  product_ids?: string[] | undefined;
  actor: AuditActor;
};

type Saved = Record<string, StoredPrice[]>;
type Result = { changed: boolean; action: string; before: unknown; after: unknown };
const UNCHANGED: Result = { changed: false, action: "", before: null, after: null };

type Undo = {
  price_list_id: string;
  previous: Saved;
  /** Prices taken out: put back. */
  removed: StoredPrice[];
  /** Products whose prices were put back: taken out again. */
  restoredProducts: string[];
};

/**
 * The price list's own lock, as every other write of it. Not `withVariantPriceLock`: the check after
 * an order waits longer than staff do.
 */
const locked = <T>(container: MedusaContainer, listId: string, fn: () => Promise<T>) =>
  container.resolve(Modules.LOCKING).execute(priceLockKey(listId), fn, { timeout: 10 });

const writeSoldOut = (container: MedusaContainer, id: string, value: Saved) =>
  container
    .resolve(Modules.PRICING)
    .updatePriceLists([{ id, metadata: { [SOLD_OUT_KEY]: value } }]);

const batch = async (
  container: MedusaContainer,
  id: string,
  create: StoredPrice[],
  remove: string[],
) => {
  if (!create.length && !remove.length) return;
  await batchPriceListPricesWorkflow(container).run({
    input: { data: { id, create, update: [], delete: remove } },
  });
};

/** The price as the price-list API takes it to create it again (no ids). */
const stored = (p: DealPrice): StoredPrice => ({
  variant_id: p.variant_id,
  amount: p.amount,
  currency_code: p.currency_code,
  min_quantity: p.min_quantity ?? null,
  max_quantity: p.max_quantity ?? null,
  ...(p.rules ? { rules: p.rules } : {}),
});

/** Of `variantIds`, those that still exist with a price set (a deleted variant has none). */
async function pricedVariants(container: MedusaContainer, variantIds: string[]) {
  if (!variantIds.length) return new Set<string>();
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product_variant_price_set",
    fields: ["variant_id", "variant.id"],
    filters: { variant_id: variantIds },
  });
  return new Set(
    (data as { variant_id: string; variant?: { id?: string } | null }[])
      .filter((r) => r.variant?.id)
      .map((r) => r.variant_id),
  );
}

const sameKeys = (a: Saved, b: Saved) =>
  Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => k in b);

const syncStep = createStep(
  "sync-flash-deal-sold-out",
  async ({ price_list_id, product_ids }: Input, { container }) =>
    locked(container, price_list_id, async () => {
      const unchanged = () => new StepResponse<Result, Undo | null>(UNCHANGED, null);
      const [list] = (await container
        .resolve(Modules.PRICING)
        .listPriceLists({ id: [price_list_id] }, { select: LIST_FIELDS, take: 1 })) as FlashList[];
      if (!list) return unchanged();

      const quantities = dealQuantities(list.metadata);
      const saved = soldOutPrices(list.metadata);
      const prices = await listDealPrices(container, price_list_id);
      const all = new Set([...prices.map((p) => p.product_id), ...Object.keys(saved)]);
      const products = (product_ids ?? [...all]).filter((id) => all.has(id));
      const capped = isFlash(list) && list.starts_at && list.ends_at;
      const counted = capped ? products.filter((id) => quantities[id] !== undefined) : [];
      const claimed = counted.length
        ? await countClaimed(container, counted, new Date(list.starts_at!), new Date(list.ends_at!))
        : {};

      // The plan. `withCopies` is written before any price is deleted; `final` after any is created.
      const withCopies: Saved = { ...saved };
      const removeIds: string[] = [];
      const removed: Saved = {};
      const restoring: Saved = {};
      const repaired: string[] = [];
      const notCapped: string[] = [];
      for (const id of products) {
        const own = prices.filter((p) => p.product_id === id);
        const reached = counted.includes(id) && (claimed[id] ?? 0) >= quantities[id]!;
        if (reached && own.length) {
          if (own.some((p) => p.tiered)) {
            notCapped.push(id);
            continue;
          }
          // With a copy already there (a crash, or staff added the product again), it is kept.
          withCopies[id] = saved[id] ?? own.map(stored);
          removeIds.push(...own.map((p) => p.id));
          removed[id] = own.map(stored);
        } else if (!reached && id in saved) {
          if (own.length) repaired.push(id);
          else restoring[id] = saved[id]!;
        }
      }
      if (notCapped.length) {
        container
          .resolve(ContainerRegistrationKeys.LOGGER)
          .warn(
            `[flash-deal] ${price_list_id}: not capped, tiered price rules: ${notCapped.join(", ")}`,
          );
      }

      // A saved price is put back only for a variant that still exists.
      const alive = await pricedVariants(
        container,
        Object.values(restoring)
          .flat()
          .map((p) => p.variant_id),
      );
      const restored: Saved = {};
      const goneVariants: Record<string, string[]> = {};
      for (const [id, copies] of Object.entries(restoring)) {
        restored[id] = copies.filter((p) => alive.has(p.variant_id));
        const gone = copies.filter((p) => !alive.has(p.variant_id)).map((p) => p.variant_id);
        if (gone.length) goneVariants[id] = gone;
      }
      const final: Saved = { ...withCopies };
      for (const id of [...Object.keys(restoring), ...repaired]) delete final[id];

      const changedIds = [...Object.keys(removed), ...Object.keys(restoring), ...repaired];
      if (!changedIds.length) return unchanged();

      if (!sameKeys(withCopies, saved)) await writeSoldOut(container, price_list_id, withCopies);
      await batch(container, price_list_id, Object.values(restored).flat(), removeIds);
      if (!sameKeys(final, withCopies)) await writeSoldOut(container, price_list_id, final);
      await refreshProducts(container, changedIds);

      const snapshot = (ids: string[]) =>
        Object.fromEntries(
          ids.map((id) => [id, { quantity: quantities[id] ?? null, claimed: claimed[id] ?? null }]),
        );
      return new StepResponse<Result, Undo | null>(
        {
          changed: true,
          action: Object.keys(removed).length
            ? "price_list.flash_deal.sold_out"
            : "price_list.flash_deal.restored",
          before: { sold_out: Object.keys(saved).sort() },
          after: {
            sold_out: Object.keys(final).sort(),
            removed_prices: removed,
            restored_prices: restored,
            // The copy was dropped without creating prices: the list already had them.
            ...(repaired.length ? { already_in_list: repaired } : {}),
            ...(Object.keys(goneVariants).length ? { dropped_variants: goneVariants } : {}),
            products: snapshot(changedIds),
          },
        },
        {
          price_list_id,
          previous: saved,
          removed: Object.values(removed).flat(),
          restoredProducts: Object.keys(restored).filter((id) => restored[id]!.length),
        },
      );
    }),
  async (undo, { container }) => {
    if (!undo) return;
    await locked(container, undo.price_list_id, async () => {
      // Same order as above: copies first, then the prices, then the copies that are not needed.
      const [list] = (await container
        .resolve(Modules.PRICING)
        .listPriceLists(
          { id: [undo.price_list_id] },
          { select: LIST_FIELDS, take: 1 },
        )) as FlashList[];
      if (!list) return;
      await writeSoldOut(container, undo.price_list_id, {
        ...soldOutPrices(list.metadata),
        ...undo.previous,
      });
      const prices = await listDealPrices(container, undo.price_list_id);
      const again = prices.filter((p) => undo.restoredProducts.includes(p.product_id));
      const alive = await pricedVariants(
        container,
        undo.removed.map((p) => p.variant_id),
      );
      await batch(
        container,
        undo.price_list_id,
        undo.removed.filter((p) => alive.has(p.variant_id)),
        again.map((p) => p.id),
      );
      await writeSoldOut(container, undo.price_list_id, undo.previous);
    });
  },
);

export const syncFlashDealSoldOutWorkflow = createWorkflow(
  "sync-flash-deal-sold-out",
  (input: Input) => {
    const result = syncStep(input);
    when({ result }, ({ result }) => result.changed).then(() => {
      recordAuditStep(
        transform({ input, result }, ({ input, result }) => ({
          actor: input.actor,
          action: result.action,
          entity_type: "price_list",
          entity_id: input.price_list_id,
          before: result.before,
          after: result.after,
        })),
      );
    });
    return new WorkflowResponse(result);
  },
);
