import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { isDeepStrictEqual } from "node:util";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";
import { listDealPrices, soldOutPrices, type FlashList } from "./flash-deal";
import {
  checkMargin,
  MarginReason,
  namesOf,
  variantNames,
  type PriceChange,
  type SellingPrice,
} from "./price-margin-guard";
import { PRICE_NOT_HERE, PRICE_TWICE, RULED_PRICE } from "./price-margin-text";
import { answerPriceListVersion, priceListChanged } from "./record-version";
import type { ImportRefusal } from "./product-import-problems";
import { deny, requestPath, staffAccess } from "./rbac/guard";
import { OWNER_ROLE } from "./rbac/matrix";
import { waitingImport } from "./rbac/product-import";
import {
  pricesAfter,
  productBatch,
  productEdit,
  storedRules,
  variantBatch,
  variantEdit,
  type StoredPrice,
  type Variants,
} from "./rbac/product-write";
import { matches } from "./rbac/route-table";
import { CURRENCY } from "./seed-store";
import { losesSpecialPrice, specialPriceMessage } from "./special-prices";
import { untilAnswered } from "./stock-lock-middleware";
import { withVariantPriceLock } from "./variant-price-lock";

// The minimum margin (lib/price-margin-guard.ts) on Medusa's own price routes (issue 2435).

/** Medusa checks these bodies strictly, so the reason is taken out before it does. */
const WITH_REASON = [
  "/admin/products/batch",
  "/admin/products/:id",
  "/admin/products/:id/variants/batch",
  "/admin/products/:id/variants/:variant_id",
  "/admin/products/import/:transaction_id/confirm",
  "/admin/products/imports/:transaction_id/confirm",
  "/admin/price-lists",
  "/admin/price-lists/:id",
  "/admin/price-lists/:id/prices/batch",
  // Staff orders and order edits (lib/order-price-guard.ts).
  "/admin/draft-orders",
  "/admin/draft-orders/:id/edit/confirm",
  "/admin/order-edits/:id/confirm",
];
/** For the audit entry (lib/audit/core-writes.ts): the reason, and the variants it was needed for. */
type Locals = { belowMarginReason?: string; belowMarginVariants?: string[] };

/** `below_margin_reason` in the body of a core price route: Owner only. Goes before the audit. */
export function takeMarginReason(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const body = req.body as Record<string, unknown> | null | undefined;
  if (!body || typeof body !== "object" || !("below_margin_reason" in body)) return next();
  const path = requestPath(req);
  if (req.method !== "POST" || !path || !WITH_REASON.some((p) => matches(p, path))) return next();
  if (staffAccess(req).role !== OWNER_ROLE) return deny(req, res, "Only the Owner can do this.");
  const reason = MarginReason.safeParse(body.below_margin_reason);
  if (!reason.success) {
    return next(
      new MedusaError(MedusaError.Types.INVALID_DATA, "Give a reason of 3 to 500 letters."),
    );
  }
  delete body.below_margin_reason;
  (res.locals as Locals).belowMarginReason = reason.data;
  next();
}

/** Refuses, or goes on and keeps the reason for the audit entry only when it was needed. */
async function decide(
  req: MedusaRequest,
  res: MedusaResponse,
  changes: PriceChange[],
  goOn: () => void | Promise<void>,
  /** More for the answer about the variants that are below. */
  details?: (below: string[]) => Promise<object>,
) {
  const locals = res.locals as Locals;
  const { refusal, approved, below } = await checkMargin(
    req.scope,
    staffAccess(req),
    changes,
    locals.belowMarginReason,
  );
  if (approved) locals.belowMarginVariants = below;
  else delete locals.belowMarginReason;
  if (refusal) {
    res.status(409).json({ ...refusal, ...(below.length ? await details?.(below) : {}) });
    return;
  }
  return goOn();
}

/** `decide` under the price lock of `ids`, held until the core handler has answered. */
async function decideLocked(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
  ids: string[],
  changes: () => Promise<PriceChange[]>,
  /** What else the changes are refused for, whatever the margin. */
  refuse?: (changes: PriceChange[]) => Promise<object | null>,
  /** First of all, under the lock: whether the request was answered already. */
  answered?: () => Promise<boolean>,
) {
  let entered = false;
  try {
    await withVariantPriceLock(req.scope, ids, async () => {
      if (await answered?.()) return;
      const found = await changes();
      const refusal = await refuse?.(found);
      if (refusal) {
        res.status(409).json(refusal);
        return;
      }
      await decide(req, res, found, () => {
        entered = true;
        return untilAnswered(res, next);
      });
    });
  } catch (err) {
    if (!entered) next(err);
  }
}

const notHere = () => new MedusaError(MedusaError.Types.INVALID_DATA, PRICE_NOT_HERE);

const number = (v: unknown) => (v === null || v === undefined ? null : Number(v));

/** A price as sent. One that does not say what it costs, or in what, counts as free. */
const selling = (price: Record<string, unknown>, rules: Record<string, unknown>): SellingPrice => ({
  amount: Number.isFinite(number(price.amount)) ? Number(price.amount) : 0,
  currency_code: String(price.currency_code ?? CURRENCY),
  min_quantity: number(price.min_quantity),
  max_quantity: number(price.max_quantity),
  rules,
});

/** New variants have no cost price yet, so only the changed ones count. */
const priced = (variants: Variants) =>
  variants.update.filter((v) => typeof v.id === "string" && Array.isArray(v.prices)) as {
    id: string;
    prices: unknown[];
  }[];

async function variantChanges(
  req: MedusaRequest,
  sent: { id: string; prices: unknown[] }[],
): Promise<PriceChange[]> {
  const { data } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product_variant",
    fields: ["id", "price_set.prices.*", "price_set.prices.price_rules.*"],
    filters: { id: [...new Set(sent.map((v) => v.id))] },
  });
  const stored = new Map(
    (data as unknown as { id: string; price_set?: { prices?: StoredPrice[] | null } | null }[]).map(
      (v) => [v.id, (v.price_set?.prices ?? []).filter((p) => p && !p.price_list_id)],
    ),
  );
  // A row belongs to one variant: named under another one in the same save, Medusa moves it there,
  // and the prices below it here are the ones charged.
  const ownerOf = new Map([...stored].flatMap(([id, own]) => own.map((p) => [p.id, id])));
  const named = new Set<string>();
  for (const { id, prices } of sent) {
    for (const { id: row } of prices as { id?: string }[]) {
      if (!row) continue;
      if (ownerOf.has(row) && ownerOf.get(row) !== id) throw notHere();
      // Medusa saves only the last line of a row; the checks would count them all.
      if (named.has(row)) throw new MedusaError(MedusaError.Types.INVALID_DATA, PRICE_TWICE);
      named.add(row);
    }
  }
  return sent.map(({ id, prices }) => {
    const own = stored.get(id) ?? [];
    return {
      variant_id: id,
      before: own.map((p) => selling(p, storedRules(p))),
      after: pricesAfter(prices, own).map((p) => selling(p.price, p.rules)),
    };
  });
}

/** Special prices stay, whoever saves (lib/special-prices.ts). Says nothing about costs. */
async function keepSpecialPrices(req: MedusaRequest, changes: PriceChange[]) {
  const losing = changes.filter(losesSpecialPrice).map((c) => c.variant_id);
  if (!losing.length) return null;
  const message = specialPriceMessage(await namesOf(req.scope, losing));
  return { type: "not_allowed", code: "special_price", message };
}

/** Product and variant saves that send prices. */
const variantMarginGuard =
  (read: (body: unknown, params: Record<string, string>) => Variants) =>
  async (req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) => {
    const sent = priced(read(req.validatedBody ?? req.body, req.params));
    if (!sent.length) {
      delete (res.locals as Locals).belowMarginReason;
      return next();
    }
    await decideLocked(
      req,
      res,
      next,
      sent.map((v) => v.id),
      () => variantChanges(req, sent),
      (changes) => keepSpecialPrices(req, changes),
    );
  };
export const productMarginGuard = variantMarginGuard((b, p) => productEdit(b, p.id!));
export const productBatchMarginGuard = variantMarginGuard((b) => productBatch(b as object));
export const variantPriceMarginGuard = variantMarginGuard((b, p) => variantEdit(b, p.variant_id!));
export const variantBatchMarginGuard = variantMarginGuard((b) => variantBatch(b));

/**
 * Both confirms of a product import, after `recheckImport`: what the import read from the file. No
 * lock: the import writes in the background, after the answer. A `below_margin` answer lists every
 * product as the other problems of a file are listed (issue 2439).
 */
export async function importMarginGuard(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  try {
    const batches = await waitingImport(req);
    // Not there (any more): Medusa answers that.
    if (!batches) return next();
    const read = batches.map((b) => productBatch(b));
    // For the audit entries of the products in the file (lib/audit/core-writes.ts).
    const inFile = new Map<string, string[]>();
    for (const p of read.flatMap((b) => b.products ?? [])) {
      const variants = ((p.variants ?? []) as { id?: string }[]).flatMap((v) => v.id ?? []);
      inFile.set(p.id as string, [...(inFile.get(p.id as string) ?? []), ...variants]);
    }
    (res.locals as { importedProducts?: Map<string, string[]> }).importedProducts = inFile;
    const sent = read.flatMap(priced);
    await decide(
      req,
      res,
      sent.length ? await variantChanges(req, sent) : [],
      () => next(),
      async (below): Promise<ImportRefusal> => ({
        problems: (await variantNames(req.scope, below)).map((v) => ({ kind: "margin", ...v })),
        more: 0,
      }),
    );
  } catch (err) {
    next(err);
  }
}

type SavedList = FlashList & {
  price_list_rules?: { attribute: string; value: unknown }[] | null;
};
type ListBody = Partial<FlashList> & { rules?: Record<string, unknown>; prices?: unknown };
type ListLine = { variant_id: string; price: SellingPrice; id?: string };

const time = (v: Date | string | null | undefined, none: number) =>
  v ? new Date(v).getTime() : none;
/** It sells, now or once its start comes: switched on and not ended. */
const isOn = (l: Partial<FlashList>, now: number) =>
  l.status === "active" && time(l.ends_at, Infinity) > now;

/** The prices a sold-out flash product gets back later are the list's prices too. */
const keptLines = (metadata: FlashList["metadata"]): ListLine[] =>
  Object.values(soldOutPrices(metadata))
    .flat()
    .filter(Boolean)
    .map((p) => ({ variant_id: p.variant_id, price: selling(p, p.rules ?? {}) }));

const sentLine = (p: Record<string, unknown>): ListLine => ({
  variant_id: String(p.variant_id),
  price: selling(p, (p.rules as Record<string, unknown> | undefined) ?? {}),
});

function listChanges(before: ListLine[], after: ListLine[]): PriceChange[] {
  const byVariant = new Map<string, PriceChange>();
  for (const { variant_id, price } of after) {
    const change = byVariant.get(variant_id);
    if (change) change.after.push(price);
    else byVariant.set(variant_id, { variant_id, before: [], after: [price] });
  }
  for (const { variant_id, price } of before) byVariant.get(variant_id)?.before.push(price);
  return [...byVariant.values()];
}

/** `decideLocked` for a price list: refused when it is not the one the caller read (issue 2429). */
const decideList = (
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
  changes: () => Promise<PriceChange[]>,
) =>
  decideLocked(req, res, next, [req.params.id!], changes, undefined, async () => {
    if (await priceListChanged(req, res)) return true;
    answerPriceListVersion(req, res);
    return false;
  });

async function savedList(req: MedusaRequest): Promise<SavedList | undefined> {
  const { data } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "price_list",
    fields: [
      "id",
      "type",
      "status",
      "starts_at",
      "ends_at",
      "metadata",
      "price_list_rules.attribute",
      "price_list_rules.value",
    ],
    filters: { id: req.params.id! },
  });
  return data[0] as unknown as SavedList | undefined;
}
async function savedLines(req: MedusaRequest): Promise<ListLine[]> {
  return (await listDealPrices(req.scope, req.params.id!)).map((p) => ({
    id: p.id,
    variant_id: p.variant_id,
    price: selling(p, p.rules ?? {}),
  }));
}

/** POST /admin/price-lists/:id/products: takes products out of the list. */
export const priceListProductsWrite = (
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) => decideList(req, res, next, async () => []);

/** POST /admin/price-lists: prices of a list that is made switched on. A draft sells nothing. */
export async function newPriceListMarginGuard(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const body = (req.validatedBody ?? req.body ?? {}) as ListBody;
  const lines = isOn(body, Date.now())
    ? [
        ...((body.prices ?? []) as Record<string, unknown>[]).map(sentLine),
        ...keptLines(body.metadata),
      ]
    : [];
  try {
    await decide(req, res, listChanges([], lines), () => next());
  } catch (err) {
    next(err);
  }
}

/** Whether the save makes the list sell to someone, or at some time, it did not before. */
function sellsMore(saved: SavedList, body: ListBody, after: Partial<FlashList>, now: number) {
  const start = (l: Partial<FlashList>) => Math.max(time(l.starts_at, 0), now);
  const rules = Object.fromEntries(
    (saved.price_list_rules ?? []).map((r) => [r.attribute, r.value]),
  );
  return (
    !isOn(saved, now) ||
    start(after) < start(saved) ||
    time(after.ends_at, Infinity) > time(saved.ends_at, Infinity) ||
    after.type !== saved.type ||
    (body.rules !== undefined && !isDeepStrictEqual(body.rules, rules))
  );
}

/**
 * POST /admin/price-lists/:id: switching a list on, or letting it sell for longer or to others,
 * counts as setting all its prices. Any other edit of a running list changes no price.
 */
export async function priceListMarginGuard(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const body = (req.validatedBody ?? req.body ?? {}) as ListBody;
  await decideList(req, res, next, async () => {
    const saved = await savedList(req);
    if (!saved) return []; // Medusa answers 404
    const given = Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined));
    const after: Partial<FlashList> = {
      ...saved,
      ...given,
      // Medusa merges the metadata key by key.
      metadata:
        body.metadata === undefined ? saved.metadata : { ...saved.metadata, ...body.metadata },
    };
    const now = Date.now();
    if (!isOn(after, now)) return [];
    const lines = await savedLines(req);
    return listChanges(
      sellsMore(saved, body, after, now) ? [] : [...lines, ...keptLines(saved.metadata)],
      [...lines, ...keptLines(after.metadata)],
    );
  });
}

/**
 * POST /admin/price-lists/:id/prices/batch: the prices of a list that is switched on. Medusa
 * changes or deletes any price it is given the id of, so one that is not in this list is refused,
 * also on a draft. So is a change of a price with a rule (one group or region); deleting it is not.
 */
export async function priceListPricesMarginGuard(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const body = (req.validatedBody ?? req.body ?? {}) as {
    create?: Record<string, unknown>[];
    update?: Record<string, unknown>[];
    delete?: string[];
  };
  await decideList(req, res, next, async () => {
    const saved = await savedList(req);
    if (!saved) return []; // Medusa answers 404
    const named = [...(body.delete ?? []), ...(body.update ?? []).map((p) => String(p.id))];
    // Each price is named once, as Medusa's page sends it.
    if (new Set(named).size !== named.length) {
      throw new MedusaError(MedusaError.Types.INVALID_DATA, PRICE_TWICE);
    }
    if (named.length) {
      const here = (await req.scope
        .resolve(Modules.PRICING)
        .listPrices(
          { price_list_id: [saved.id] },
          { select: ["id", "rules_count"], take: null },
        )) as { id: string; rules_count?: number | null }[];
      const ruled = new Map(here.map((p) => [p.id, Boolean(p.rules_count)]));
      if (named.some((id) => !ruled.has(id))) throw notHere();
      if ((body.update ?? []).some((p) => ruled.get(String(p.id)))) {
        throw new MedusaError(MedusaError.Types.INVALID_DATA, RULED_PRICE);
      }
    }
    if (!isOn(saved, Date.now())) return [];
    const lines = await savedLines(req);
    const byId = new Map(lines.map((l) => [l.id, l]));
    const gone = new Set([...(body.delete ?? []), ...(body.update ?? []).map((p) => p.id)]);
    const updated = (body.update ?? []).map((p): ListLine => {
      const old = byId.get(p.id as string)?.price;
      const given = Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined));
      return sentLine({ ...old, ...given });
    });
    const kept = keptLines(saved.metadata);
    return listChanges(
      [...lines, ...kept],
      [
        ...lines.filter((l) => !gone.has(l.id)),
        ...updated,
        ...(body.create ?? []).map(sentLine),
        ...kept,
      ],
    );
  });
}
