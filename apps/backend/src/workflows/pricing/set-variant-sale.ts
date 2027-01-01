import type { MedusaContainer } from "@medusajs/framework/types";
import { MedusaError, Modules } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  when,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";
import { FLASH_KEY, QUANTITIES_KEY, SOLD_OUT_KEY } from "../../lib/flash-deal";
import { CURRENCY } from "../../lib/seed-store";
import {
  flashOf,
  loadVariantBase,
  openSale,
  ownSaleLists,
  saleState,
  SINGLE_SALE_KEY,
  type SaleList,
} from "../../lib/variant-sale";
import { syncSearchStep } from "../search/sync-search-step";

// "Put on sale" for one variant (issue 2390, `prices.edit`): writes the variant's own one-variant
// sale price list (lib/variant-sale.ts). The route checks the price, the dates and the margin
// under the variant's price lock; these steps only write. Audited fail-closed as
// `price.sale.update` / `price.sale.end`: a failed audit write puts the list back as it was.

type Snapshot = {
  price_list_id: string;
  status: string | null;
  starts_at: string | null;
  ends_at: string | null;
  title: string | null;
  /** The list's flash keys, whole, to put back. */
  metadata: Record<string, unknown>;
  /** The variant's prices in the list (normally one). */
  prices: { id: string; amount: number }[];
};

type Pricing = ReturnType<MedusaContainer["resolve"]> & {
  listPrices(f: object, c: object): Promise<{ id: string; amount: number | string }[]>;
  createPriceLists(d: object[]): Promise<{ id: string }[]>;
  updatePriceLists(d: object[]): Promise<unknown>;
  addPriceListPrices(d: object[]): Promise<{ id: string }[]>;
  removePrices(ids: string[]): Promise<void>;
  deletePriceLists(ids: string[]): Promise<void>;
};
const pricingOf = (c: MedusaContainer) => c.resolve(Modules.PRICING) as unknown as Pricing;

const iso = (v: Date | string | null | undefined) => (v ? new Date(v).toISOString() : null);

async function snapshot(
  container: MedusaContainer,
  list: SaleList & { title?: string | null },
  priceSetId: string,
): Promise<Snapshot> {
  const prices = await pricingOf(container).listPrices(
    { price_list_id: [list.id], price_set_id: [priceSetId] },
    { select: ["id", "amount"], take: null },
  );
  const meta = list.metadata ?? {};
  return {
    price_list_id: list.id,
    status: list.status ?? null,
    starts_at: iso(list.starts_at),
    ends_at: iso(list.ends_at),
    title: list.title ?? null,
    metadata: {
      [FLASH_KEY]: meta[FLASH_KEY] ?? false,
      [QUANTITIES_KEY]: meta[QUANTITIES_KEY] ?? {},
      [SOLD_OUT_KEY]: meta[SOLD_OUT_KEY] ?? {},
    },
    prices: prices.map((p) => ({ id: p.id, amount: Number(p.amount) })),
  };
}

/** What the audit entry keeps of a sale. */
const auditView = (s: Snapshot | null, productId: string) =>
  s && {
    price_list_id: s.price_list_id,
    status: s.status,
    starts_at: s.starts_at,
    ends_at: s.ends_at,
    amount: s.prices[0]?.amount ?? null,
    flash: flashOf({ id: s.price_list_id, metadata: s.metadata }, productId),
  };

/** Puts a list's own fields back as `before` was, with its flash keys. */
const restoreList = (container: MedusaContainer, before: Snapshot) =>
  pricingOf(container).updatePriceLists([
    {
      id: before.price_list_id,
      status: before.status,
      starts_at: before.starts_at,
      ends_at: before.ends_at,
      metadata: before.metadata,
    },
  ]);

/** Puts a list back as `before` was: its fields, its flash keys and the variant's prices. */
async function restore(container: MedusaContainer, before: Snapshot, priceSetId: string) {
  const pricing = pricingOf(container);
  await restoreList(container, before);
  const now = await pricing.listPrices(
    { price_list_id: [before.price_list_id], price_set_id: [priceSetId] },
    { select: ["id"], take: null },
  );
  if (now.length) await pricing.removePrices(now.map((p) => p.id));
  if (before.prices.length) {
    await pricing.addPriceListPrices([
      {
        price_list_id: before.price_list_id,
        prices: before.prices.map((p) => ({
          price_set_id: priceSetId,
          currency_code: CURRENCY,
          amount: p.amount,
        })),
      },
    ]);
  }
}

type SetInput = {
  variant_id: string;
  amount: number;
  starts_at: string;
  ends_at: string;
  /** The deal quantity for a flash deal, else null (a plain sale). */
  flash_quantity: number | null;
  /** The Owner's reason for a price below the minimum margin, else null. */
  reason: string | null;
  now: string;
  actor: AuditActor;
};

type SetResult = {
  before: Snapshot | null;
  after: Snapshot;
  product_id: string;
  price_list_id: string;
};
type SetUndo = { created: string | null; before: Snapshot | null; price_set_id: string };

const setSaleStep = createStep(
  "set-variant-sale",
  async (input: SetInput, { container }): Promise<StepResponse<SetResult, SetUndo>> => {
    const pricing = pricingOf(container);
    const base = await loadVariantBase(container, input.variant_id);
    if (!base.price_set_id) {
      throw new MedusaError(MedusaError.Types.INVALID_DATA, "This variant has no price yet.");
    }
    const open = openSale(await ownSaleLists(container, base.id), new Date(input.now));
    const metadata = {
      [SINGLE_SALE_KEY]: { variant_id: base.id, product_id: base.product_id },
      [FLASH_KEY]: input.flash_quantity !== null,
      [QUANTITIES_KEY]:
        input.flash_quantity !== null ? { [base.product_id]: input.flash_quantity } : {},
      // A new price or quantity starts the cap again: the sold-out check after the save decides.
      [SOLD_OUT_KEY]: {},
    };
    const price = {
      price_set_id: base.price_set_id,
      currency_code: CURRENCY,
      amount: input.amount,
    };
    const fields = { status: "active", starts_at: input.starts_at, ends_at: input.ends_at };

    if (!open) {
      const [created] = await pricing.createPriceLists([
        {
          title:
            `Sale: ${[base.product_title, base.variant_title ?? base.sku].filter(Boolean).join(" · ")}`.slice(
              0,
              250,
            ),
          description:
            "One-product sale set on the product screen (Put on sale). Change or end it there.",
          type: "sale",
          ...fields,
          metadata,
          prices: [price],
        },
      ]);
      const after: Snapshot = {
        price_list_id: created!.id,
        ...fields,
        title: null,
        metadata,
        prices: [{ id: "", amount: input.amount }],
      };
      return new StepResponse(
        { before: null, after, product_id: base.product_id, price_list_id: created!.id },
        { created: created!.id, before: null, price_set_id: base.price_set_id },
      );
    }

    const before = await snapshot(container, open, base.price_set_id);
    // Three writes: if a later one fails, the step's own undo does not run (it never returned),
    // so the list is put back here before the error goes on.
    try {
      await pricing.updatePriceLists([{ id: open.id, ...fields, metadata }]);
      if (before.prices.length) await pricing.removePrices(before.prices.map((p) => p.id));
      await pricing.addPriceListPrices([{ price_list_id: open.id, prices: [price] }]);
    } catch (err) {
      await restore(container, before, base.price_set_id);
      throw err;
    }
    const after: Snapshot = {
      ...before,
      ...fields,
      metadata,
      prices: [{ id: "", amount: input.amount }],
    };
    return new StepResponse(
      { before, after, product_id: base.product_id, price_list_id: open.id },
      { created: null, before, price_set_id: base.price_set_id },
    );
  },
  async (undo, { container }) => {
    if (!undo) return;
    if (undo.created) await pricingOf(container).deletePriceLists([undo.created]);
    else if (undo.before) await restore(container, undo.before, undo.price_set_id);
  },
);

export const setVariantSaleWorkflow = createWorkflow("set-variant-sale", (input: SetInput) => {
  const change = setSaleStep(input);
  recordAuditStep(
    transform({ input, change }, ({ input, change }) => ({
      actor: input.actor,
      action: "price.sale.update",
      entity_type: "product_variant",
      entity_id: input.variant_id,
      before: auditView(change.before, change.product_id),
      after: {
        ...auditView(change.after, change.product_id),
        ...(input.reason ? { below_margin_reason: input.reason } : {}),
      },
    })),
  );
  syncSearchStep(transform({ input }, ({ input }) => ({ variant_ids: [input.variant_id] })));
  return new WorkflowResponse(change);
});

type EndInput = { variant_id: string; now: string; actor: AuditActor };

/**
 * Ends the open sale: a current one now (it stays as an ended sale), an upcoming one is cancelled
 * (set to draft). Nothing open: nothing changes, no entry.
 */
const endSaleStep = createStep(
  "end-variant-sale",
  async (input: EndInput, { container }) => {
    const base = await loadVariantBase(container, input.variant_id);
    const now = new Date(input.now);
    const open = openSale(await ownSaleLists(container, base.id), now);
    if (!open || !base.price_set_id) {
      return new StepResponse(
        {
          changed: false,
          before: null as Snapshot | null,
          after: null as Snapshot | null,
          product_id: base.product_id,
        },
        null,
      );
    }
    const before = await snapshot(container, open, base.price_set_id);
    const fields =
      saleState(open, now) === "current" ? { ends_at: input.now } : { status: "draft" };
    await pricingOf(container).updatePriceLists([{ id: open.id, ...fields }]);
    return new StepResponse(
      {
        changed: true,
        before,
        after: { ...before, ...fields } as Snapshot,
        product_id: base.product_id,
      },
      before,
    );
  },
  // The prices were not touched: they stay, with their rules.
  async (before, { container }) => {
    if (before) await restoreList(container, before);
  },
);

export const endVariantSaleWorkflow = createWorkflow("end-variant-sale", (input: EndInput) => {
  const change = endSaleStep(input);
  when({ change }, ({ change }) => change.changed).then(() => {
    recordAuditStep(
      transform({ input, change }, ({ input, change }) => ({
        actor: input.actor,
        action: "price.sale.end",
        entity_type: "product_variant",
        entity_id: input.variant_id,
        before: auditView(change.before, change.product_id),
        after: auditView(change.after, change.product_id),
      })),
    );
  });
  syncSearchStep(transform({ input }, ({ input }) => ({ variant_ids: [input.variant_id] })));
  return new WorkflowResponse(change);
});
