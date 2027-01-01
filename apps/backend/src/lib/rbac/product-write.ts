import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";

/**
 * Prices and stock settings need their own right, on every way to save a product (#287): a role
 * made by the shop can have `catalogue.edit` without `prices.edit` or `stock.edit`. Every product
 * and variant write, and both steps of a product import, ask `extraRights` what else they need.
 * Only a change counts: Medusa's edit forms send back values nobody touched. Piece or metre
 * (lib/sale-unit.ts) counts as a price: the same amount then buys something else.
 */
export const PRICES = "prices.edit";
export const STOCK = "stock.edit";

type Fields = Record<string, unknown>;
export type Variants = { create: Fields[]; update: Fields[]; products?: Fields[] };
/** The body of `POST /admin/products/batch`, and what a product import file is read into. */
export type ProductBatch = { create?: unknown; update?: unknown };

const list = (value: unknown): Fields[] =>
  Array.isArray(value) ? value.filter((v) => v && typeof v === "object") : [];
const fields = (value: unknown): Fields =>
  value && typeof value === "object" ? (value as Fields) : {};

/** Variants inside a product update: Medusa makes a new one of an entry without an id. */
const inUpdate = (variants: unknown): Variants => ({
  create: list(variants).filter((v) => !v.id),
  update: list(variants).filter((v) => v.id),
});

export const newProduct = (body: unknown): Variants => ({
  create: list(fields(body).variants),
  update: [],
});
export const productEdit = (body: unknown, id: string): Variants => ({
  ...inUpdate(fields(body).variants),
  products: [{ ...fields(body), id }],
});
export const newVariant = (body: unknown): Variants => ({ create: [fields(body)], update: [] });
export const variantEdit = (body: unknown, id: string): Variants => ({
  create: [],
  update: [{ ...fields(body), id }],
});
export const variantBatch = (body: unknown): Variants => ({
  create: list(fields(body).create),
  update: list(fields(body).update),
});
export function productBatch(body: ProductBatch | null | undefined): Variants {
  const updates = list(body?.update).map((p) => inUpdate(p.variants));
  return {
    create: [
      ...list(body?.create).flatMap((p) => list(p.variants)),
      ...updates.flatMap((v) => v.create),
    ],
    update: updates.flatMap((v) => v.update),
    products: list(body?.update),
  };
}

export type StoredPrice = {
  id: string;
  currency_code: string;
  amount: unknown;
  min_quantity?: unknown;
  max_quantity?: unknown;
  price_list_id?: string | null;
  price_rules?: { attribute: string; value: string; operator?: string }[] | null;
};
type StoredVariant = {
  id: string;
  manage_inventory: boolean;
  allow_backorder: boolean;
  metadata?: Fields | null;
  price_set?: { prices?: StoredPrice[] | null } | null;
};

/** One price as text, so two sets of prices can be compared whatever their order. */
function priceKey(p: Fields, rules: Fields) {
  const number = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  return JSON.stringify([
    String(p.currency_code).toLowerCase(),
    number(p.amount),
    number(p.min_quantity),
    number(p.max_quantity),
    Object.entries(rules)
      .filter(([, value]) => value !== null && value !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  ]);
}

/** The rules as Medusa takes them: "from an order total of 5000" is not "exactly 5000". */
export function storedRules({ price_rules }: Pick<StoredPrice, "price_rules">): Fields {
  const rules: Fields = {};
  for (const { attribute } of price_rules ?? []) {
    const all = price_rules!.filter((r) => r.attribute === attribute);
    const plain = all.length === 1 && (all[0]!.operator ?? "eq") === "eq";
    // One attribute can have several: from and up to.
    rules[attribute] = plain
      ? all[0]!.value
      : all.map(({ operator = "eq", value }) => ({ operator, value: Number(value) }));
  }
  return rules;
}

/**
 * The prices as the ones sent leave them: a price sent with its id keeps the fields it leaves out.
 */
export function pricesAfter(
  sent: unknown[],
  stored: StoredPrice[],
): { price: Fields; rules: Fields }[] {
  const before = new Map(stored.map((p) => [p.id, p]));
  return sent.map((entry) => {
    const price = fields(entry);
    const old = before.get(price.id as string);
    const given = Object.fromEntries(Object.entries(price).filter(([, v]) => v !== undefined));
    return {
      price: { ...old, ...given },
      rules: price.rules === undefined ? (old ? storedRules(old) : {}) : fields(price.rules),
    };
  });
}

/** Medusa replaces all of a variant's own prices with the ones sent. */
function pricesChanged(sent: unknown, stored: StoredPrice[]): boolean {
  if (sent === undefined) return false;
  if (!Array.isArray(sent)) return true;
  const after = pricesAfter(sent, stored).map((p) => priceKey(p.price, p.rules));
  const now = stored.map((p) => priceKey(p, storedRules(p)));
  const text = (keys: string[]) => JSON.stringify([...new Set(keys)].sort());
  return text(after) !== text(now);
}

/** Medusa takes true, false and the same as text. */
const flagChanged = (sent: unknown, stored: boolean | undefined) =>
  sent !== undefined && String(sent).toLowerCase() !== String(stored);

/** Medusa merges metadata: a key left out stays, an empty text removes it, null removes all. */
const setsKey = (sent: unknown, key: string) =>
  sent === null || (typeof sent === "object" && key in sent);
const keyChanged = (sent: unknown, stored: Fields | null | undefined, key: string) =>
  setsKey(sent, key) && (fields(sent)[key] ?? "") !== (stored?.[key] ?? "");

const hasEntries = (value: unknown) =>
  value !== undefined && (!Array.isArray(value) || value.length > 0);

/** `prices.edit` and/or `stock.edit`, when these products and variants need them. */
export async function extraRights(scope: MedusaContainer, variants: Variants): Promise<string[]> {
  const rights = new Set<string>();
  for (const v of variants.create) {
    // Whether stock is counted is part of making a variant: the form and the API differ in what
    // they send for it by default, so either value is fine.
    if (hasEntries(v.prices)) rights.add(PRICES);
    if (flagChanged(v.allow_backorder, false) || hasEntries(v.inventory_items)) rights.add(STOCK);
  }
  const products = (variants.products ?? []).filter((p) => setsKey(p.metadata, "unit"));
  if (products.length) {
    const { data } = await scope.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "product",
      fields: ["id", "metadata"],
      filters: { id: [...new Set(products.map((p) => String(p.id)))] },
    });
    const stored = new Map(data.map((p) => [p.id, p.metadata]));
    // Variants without a `sold_by` of their own follow it.
    if (products.some((p) => keyChanged(p.metadata, stored.get(String(p.id)), "unit"))) {
      rights.add(PRICES);
    }
  }
  const asked = variants.update.filter(
    (v) =>
      v.prices !== undefined ||
      setsKey(v.metadata, "sold_by") ||
      v.manage_inventory !== undefined ||
      v.allow_backorder !== undefined ||
      v.inventory_items !== undefined,
  );
  if (!asked.length) return [...rights];
  const { data } = await scope.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product_variant",
    fields: [
      "id",
      "manage_inventory",
      "allow_backorder",
      "metadata",
      "price_set.prices.*",
      "price_set.prices.price_rules.*",
    ],
    filters: { id: [...new Set(asked.map((v) => String(v.id)))] },
  });
  const stored = new Map((data as unknown as StoredVariant[]).map((v) => [v.id, v]));
  for (const v of asked) {
    // A variant that is not found has nothing to compare with: every value counts as changed.
    const old = stored.get(String(v.id));
    const own = (old?.price_set?.prices ?? []).filter((p) => p && !p.price_list_id);
    if (pricesChanged(v.prices, own) || keyChanged(v.metadata, old?.metadata, "sold_by")) {
      rights.add(PRICES);
    }
    if (
      flagChanged(v.manage_inventory, old?.manage_inventory) ||
      flagChanged(v.allow_backorder, old?.allow_backorder) ||
      hasEntries(v.inventory_items)
    ) {
      rights.add(STOCK);
    }
  }
  return [...rights];
}

/** What the person is told: which right is missing. Shown in the admin (Bangla in admin/lib/sdk.ts). */
export function missingRights(missing: string[]): string {
  const what =
    missing.length > 1
      ? "prices, stock settings, or whether a product is sold by the piece or by the metre. It needs the permissions “Change selling prices” and “Adjust and count stock”"
      : missing[0] === PRICES
        ? "prices, or whether a product is sold by the piece or by the metre. It needs the permission “Change selling prices”"
        : "stock settings. It needs the permission “Adjust and count stock”";
  const them = missing.length > 1 ? "them" : "it";
  return `Nothing was saved: your role cannot change ${what}. Ask the Owner if you need ${them}.`;
}
