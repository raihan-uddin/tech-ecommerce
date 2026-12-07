import { Modules } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  when,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { batchPriceListPricesWorkflow } from "@medusajs/medusa/core-flows";
import type { MedusaContainer } from "@medusajs/framework/types";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";
import {
  countClaimed,
  dealQuantities,
  isFlash,
  LIST_FIELDS,
  listDealPrices,
  SOLD_OUT_KEY,
  soldOutPrices,
  withListLock,
  type FlashList,
  type StoredPrice,
} from "../../lib/flash-deal";
import { refreshProducts } from "../../lib/flash-deal-refresh";

// The deal quantity is a cap (issue 1073, owner decision 7 Dec 2026). For each product of a flash
// list: when the units ordered since the start reach its quantity, its prices are taken out of
// the list (the normal price applies again, and its card leaves the deal row) and kept in
// `metadata.flash_sold_out`; when that is no longer true (staff raised or removed the quantity,
// an order was cancelled, the list is no longer a flash deal) they are put back. Runs after
// every order placed or cancelled (system actor) and after every save of the widget (the staff
// member). Safe to run any number of times: a product already in the right state is left alone.
// Audited as `price_list.flash_deal.sold_out` / `.restored`; a failed audit write undoes it.
//
// Not solved: a cart priced just before the last unit sold may still complete at the deal price.

type Input = {
  price_list_id: string;
  /** Only these products (those of an order); omitted = every product of the list. */
  product_ids?: string[] | undefined;
  actor: AuditActor;
};

type Result = { changed: boolean; action: string; before: unknown; after: unknown };
const UNCHANGED: Result = { changed: false, action: "", before: null, after: null };

type Undo = {
  price_list_id: string;
  previous: Record<string, StoredPrice[]>;
  /** Prices taken out: put back. */
  removed: StoredPrice[];
  /** Prices put back: taken out again. */
  restoredProducts: string[];
};

const writeSoldOut = (
  container: MedusaContainer,
  id: string,
  value: Record<string, StoredPrice[]>,
) =>
  container
    .resolve(Modules.PRICING)
    .updatePriceLists([{ id, metadata: { [SOLD_OUT_KEY]: value } }]);

const batch = (container: MedusaContainer, id: string, create: StoredPrice[], remove: string[]) =>
  batchPriceListPricesWorkflow(container).run({
    input: { data: { id, create, update: [], delete: remove } },
  });

const syncStep = createStep(
  "sync-flash-deal-sold-out",
  async ({ price_list_id, product_ids }: Input, { container }) =>
    withListLock(price_list_id, async () => {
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

      const next = { ...saved };
      const removeIds: string[] = [];
      const removed: Record<string, StoredPrice[]> = {};
      const restored: Record<string, StoredPrice[]> = {};
      for (const id of products) {
        const reached = counted.includes(id) && (claimed[id] ?? 0) >= quantities[id]!;
        if (reached && !(id in saved)) {
          const own = prices.filter((p) => p.product_id === id);
          if (!own.length) continue;
          removeIds.push(...own.map((p) => p.id));
          // The stored copy has no ids: it is what the price-list API takes to create them again.
          removed[id] = own.map((p) => ({
            variant_id: p.variant_id,
            amount: p.amount,
            currency_code: p.currency_code,
            min_quantity: p.min_quantity ?? null,
            max_quantity: p.max_quantity ?? null,
            ...(p.rules ? { rules: p.rules } : {}),
          }));
          next[id] = removed[id];
        } else if (!reached && id in saved) {
          restored[id] = saved[id]!;
          delete next[id];
        }
      }
      const changedIds = [...Object.keys(removed), ...Object.keys(restored)];
      if (!changedIds.length) return unchanged();

      await batch(container, price_list_id, Object.values(restored).flat(), removeIds);
      await writeSoldOut(container, price_list_id, next);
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
            sold_out: Object.keys(next).sort(),
            removed_prices: removed,
            restored_prices: restored,
            products: snapshot(changedIds),
          },
        },
        {
          price_list_id,
          previous: saved,
          removed: Object.values(removed).flat(),
          restoredProducts: Object.keys(restored),
        },
      );
    }),
  async (undo, { container }) => {
    if (!undo) return;
    await withListLock(undo.price_list_id, async () => {
      const prices = await listDealPrices(container, undo.price_list_id);
      const again = prices.filter((p) => undo.restoredProducts.includes(p.product_id));
      await batch(
        container,
        undo.price_list_id,
        undo.removed,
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
