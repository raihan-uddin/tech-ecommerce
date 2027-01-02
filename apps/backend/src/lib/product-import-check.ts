import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import {
  MAX_COLUMN_NAMES,
  MAX_IMPORT_PROBLEMS,
  MAX_IMPORT_ROWS,
  type ImportColumn,
  type ImportList,
  type ImportProblem,
  type ImportRefusal,
  type LostPrice,
  type PricedProduct,
  type UnknownId,
  type VariantName,
} from "./product-import-problems";
import { refusedProducts } from "./category-handle";
import { shopShippingProfileId } from "./shop-shipping-profile";
import { ordersNotHeld } from "./count-again";

// The check of a whole product CSV file before anything is written (issues 1964, 1985, 1986).
// Medusa takes the rows as the complete product: what they leave out is deleted.

type FilePrice = { currency_code: string; amount: number; rules?: Record<string, unknown> };
type FileVariant = {
  id?: string;
  title?: string;
  sku?: string;
  barcode?: string;
  prices?: FilePrice[];
  /** Option name to value. */
  options?: Record<string, string>;
};
type Ref = { id: string };

/** A product as Medusa's reader makes it from the rows; new ones have no id. */
export type FileProduct = {
  id?: string;
  title?: string;
  handle?: string;
  shipping_profile_id?: string | null;
  collection_id?: string | null;
  type_id?: string | null;
  options?: { id?: string; title?: string; values?: string[] }[];
  variants?: FileVariant[];
  sales_channels?: Ref[];
  categories?: Ref[];
  tags?: Ref[];
  images?: { id?: string; url: string }[];
};
export type FileProducts = { create: FileProduct[]; update: FileProduct[] };

/** What only the reading of the file shows, so not known at the second check. */
export type FileRows = {
  count: number;
  /** The column names as they are in the file. */
  header: string[];
  /** The same in lower case, each once. */
  columns: string[];
  /** The price columns that have a price in some row, in lower case. */
  priceColumns: string[];
  examples: number[];
  /** Prices that the shop can't use. */
  noNumbers: ({ row: number; column: string; value: string } & VariantName)[];
  /** Cells that a spreadsheet program damaged. */
  damaged: Omit<Extract<ImportProblem, { kind: "damaged" }>, "kind">[];
  /** Cells that can only be TRUE or FALSE. */
  notTrueFalse: Omit<Extract<ImportProblem, { kind: "true_false" }>, "kind">[];
  rows: {
    row: number;
    id?: string;
    handle?: string;
    title?: string;
    variantId?: string;
    sku?: string;
    /** The price columns in which it has a price, in lower case. */
    prices: string[];
    /** The numbers of its "Variant Option <n>" columns. */
    options: number[];
  }[];
};

type ShopProduct = {
  id: string;
  title: string;
  variants: { id: string; title: string; sku: string | null }[] | null;
  sales_channels: Ref[] | null;
  categories: Ref[] | null;
  tags: Ref[] | null;
  images: { id: string; url: string }[] | null;
  options: { id: string; title: string; values: { value: string }[] }[] | null;
};
type Shop = Map<string, ShopProduct>;

async function productsInShop(container: MedusaContainer, update: FileProduct[]): Promise<Shop> {
  if (!update.length) return new Map();
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product",
    fields: [
      "id",
      "title",
      "variants.id",
      "variants.title",
      "variants.sku",
      "sales_channels.id",
      "categories.id",
      "tags.id",
      "images.id",
      "images.url",
      "options.id",
      "options.title",
      "options.values.value",
    ],
    filters: { id: update.map((p) => p.id!) },
  });
  return new Map((data as unknown as ShopProduct[]).map((p) => [p.id, p]));
}

/**
 * Puts the shop's own ids into the products of the file, which it changes. Without them Medusa
 * makes the photos and options of a product new: the variants lose their photos and their option
 * values. It also reads a tag as an id, while its own export writes the name.
 */
export async function fillImportIds(container: MedusaContainer, file: FileProducts) {
  const all = [...file.create, ...file.update];
  const shop = await productsInShop(container, file.update);
  for (const p of file.update) {
    const now = shop.get(p.id!);
    // The same address twice at this product: both photos stay.
    p.images &&= unique(p.images.map((i) => i.url)).flatMap((url) => {
      const known = now?.images?.filter((i) => i.url === url) ?? [];
      return known.length ? known.map(({ id }) => ({ id, url })) : [{ url }];
    });
    for (const option of p.options ?? []) {
      const known = now?.options?.find((o) =>
        // Only the exact name: "size" is not taken for "Size". The reader trims the file's names.
        option.id ? o.id === option.id : o.title.trim() === option.title,
      );
      if (known) option.id = known.id;
    }
  }
  const tags = unique(all.flatMap((p) => p.tags ?? []).map((t) => t.id));
  if (!tags.length) return;
  const byName = await container
    .resolve(Modules.PRODUCT)
    .listProductTags({}, { select: ["id", "value"], take: null as never });
  // Two tags that differ only by a space around them are left out: which one is not clear.
  const again = new Set(twice(byName.map((t) => t.value.trim())));
  const idOf = new Map(
    byName.filter((t) => !again.has(t.value.trim())).map((t) => [t.value.trim(), t.id]),
  );
  for (const p of all) {
    if (!p.tags) continue;
    p.tags = unique(p.tags.map((t) => idOf.get(t.id) ?? t.id)).map((id) => ({ id }));
  }
}

const unique = <T>(list: (T | null | undefined)[]) =>
  [...new Set(list)].filter((x) => x != null) as T[];

const priceKey = (currency: string, region?: unknown) =>
  `${currency.toLowerCase()}|${region ? String(region) : ""}`;

/** `special`: a price the file has no column for (issue 2444). */
type ShopPrice = LostPrice & { key: string; special: boolean };

/** The normal prices (in no price list) of these variants, by variant. */
async function shopPrices(container: MedusaContainer, variantIds: string[]) {
  const byVariant = new Map<string, ShopPrice[]>();
  if (!variantIds.length) return byVariant;
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product_variant_price_set",
    fields: ["variant_id", "price_set_id"],
    filters: { variant_id: variantIds },
  });
  const variantOf = new Map(
    (data as { variant_id: string; price_set_id: string }[]).map((l) => [
      l.price_set_id,
      l.variant_id,
    ]),
  );
  if (!variantOf.size) return byVariant;
  const [prices, regions] = await Promise.all([
    container
      .resolve(Modules.PRICING)
      .listPrices(
        { price_set_id: [...variantOf.keys()], price_list_id: null } as never,
        { relations: ["price_rules"], take: null } as never,
      ),
    container.resolve(Modules.REGION).listRegions({}, { select: ["id", "name"] }),
  ]);
  const regionName = new Map(regions.map((r) => [r.id, r.name]));
  for (const p of prices as unknown as {
    price_set_id: string;
    currency_code: string;
    amount: number;
    min_quantity?: unknown;
    max_quantity?: unknown;
    price_rules?: { attribute: string; value: string }[];
  }[]) {
    const rules = p.price_rules ?? [];
    const region = rules.find((r) => r.attribute === "region_id")?.value;
    const iso = p.currency_code.toUpperCase();
    const variantId = variantOf.get(p.price_set_id)!;
    byVariant.set(variantId, [
      ...(byVariant.get(variantId) ?? []),
      {
        key: priceKey(p.currency_code, region),
        // The names of Medusa's export.
        column: `Variant Price ${region ? `${regionName.get(region) ?? region} [${iso}]` : iso}`,
        currency: p.currency_code,
        amount: Number(p.amount),
        special:
          p.min_quantity != null || p.max_quantity != null || rules.length > (region ? 1 : 0),
      },
    ]);
  }
  return byVariant;
}

/** Values that stand in more than one place. */
function twice(values: (string | undefined)[]): string[] {
  const seen = new Set<string>();
  return unique(
    values.filter((v) => {
      const again = !!v && seen.has(v);
      if (v) seen.add(v);
      return again;
    }),
  );
}

const capped = <T>(list: T[]) => ({
  shown: list.slice(0, MAX_IMPORT_PROBLEMS),
  more: Math.max(0, list.length - MAX_IMPORT_PROBLEMS),
});

/** The same SKU, barcode or handle more than once in the file. */
function doubles({ create, update }: FileProducts, read?: FileRows): ImportProblem[] {
  const all = [...create, ...update];
  const variants = all.flatMap((p) => p.variants ?? []);
  // Medusa makes one product of the rows with the same handle: different titles show there were two.
  const titles = new Map<string, Set<string>>();
  for (const r of read?.rows ?? []) {
    if (r.id || !r.handle || !r.title) continue;
    titles.set(r.handle, (titles.get(r.handle) ?? new Set()).add(r.title));
  }
  const handles = [
    ...[...titles].filter(([, t]) => t.size > 1).map(([handle]) => handle),
    ...twice(all.map((p) => p.handle)),
  ];
  const problem = (column: ImportColumn) => (value: string) =>
    ({ kind: "twice", column, value }) as const;
  return [
    ...unique(handles).map(problem("Product Handle")),
    ...twice(variants.map((v) => v.sku)).map(problem("Variant Sku")),
    ...twice(variants.map((v) => v.barcode)).map(problem("Variant Barcode")),
    ...twice(update.flatMap((p) => p.variants ?? []).map((v) => v.id)).map((value) => ({
      kind: "twice" as const,
      column: "Variant Id" as const,
      value,
      rows: read?.rows.filter((r) => r.variantId === value).map((r) => r.row),
    })),
  ];
}

/** A SKU, barcode or handle that another product in the shop has. */
async function taken(container: MedusaContainer, all: FileProduct[]): Promise<ImportProblem[]> {
  const products = container.resolve(Modules.PRODUCT);
  const find = async (
    column: ImportColumn,
    wanted: { value?: string; id?: string }[],
    owners: (values: string[]) => Promise<{ value: string; id: string; title: string }[]>,
  ): Promise<ImportProblem[]> => {
    const values = unique(wanted.map((w) => w.value));
    if (!values.length) return [];
    const mine = new Map(wanted.map((w) => [w.value, w.id]));
    return (await owners(values))
      .filter((o) => o.id !== mine.get(o.value))
      .map((o) => ({ kind: "used", column, value: o.value, product: o.title }));
  };
  const variantField = (field: "sku" | "barcode", column: ImportColumn) =>
    find(
      column,
      all.flatMap((p) => (p.variants ?? []).map((v) => ({ value: v[field], id: p.id }))),
      async (values) => {
        const found = await products.listProductVariants(
          { [field]: values },
          { select: ["id", field, "product_id"], relations: ["product"], take: null as never },
        );
        return found.map((v) => ({ value: v[field]!, id: v.product_id!, title: v.product!.title }));
      },
    );
  const handles = find(
    "Product Handle",
    all.map((p) => ({ value: p.handle, id: p.id })),
    async (values) => {
      const found = await products.listProducts(
        { handle: values },
        { select: ["id", "handle", "title"], take: null as never },
      );
      return found.map((p) => ({ value: p.handle, id: p.id, title: p.title }));
    },
  );
  return (
    await Promise.all([
      handles,
      variantField("sku", "Variant Sku"),
      variantField("barcode", "Variant Barcode"),
    ])
  ).flat();
}

/** Products at the address of a page of the shop itself or of a main category (issue 391). */
async function addresses(
  container: MedusaContainer,
  all: FileProduct[],
  titleOf: (p: FileProduct) => string,
  read?: FileRows,
): Promise<ImportProblem[]> {
  const wanted = all.flatMap((p) => (p.handle ? [{ ...p, handle: p.handle }] : []));
  return (await refusedProducts(container, wanted)).map(({ product: p, by }) => {
    const row = read?.rows.find((r) =>
      p.id ? r.id === p.id : !r.id && r.handle === p.handle,
    )?.row;
    return { kind: "address", ...(row && { row }), value: p.handle, product: titleOf(p), by };
  });
}

/** Currency and region of a price column, read as Medusa does. */
function priceColumn(name: string) {
  const text = name.toLowerCase().replace(/^variant price /, "");
  const exported = /^(.+) \[([^\]]+)\]$/.exec(text);
  return {
    currency: exported?.[2] ?? text.split(" ").pop()!,
    region: exported?.[1] ?? /\[(.*)\]/.exec(text)?.[1] ?? "",
  };
}

/**
 * Columns that are in the file twice, where only the last one would count, and two columns with
 * prices in one currency. The price of a region beside the normal one is fine when that variant has it
 * in the shop already, as in Medusa's export: a new one would replace the normal price for customers.
 */
function doubleColumns(read: FileRows, inShop: Map<string, ShopPrice[]>): ImportProblem[] {
  const written = (key: string) => read.header.find((h) => h.toLowerCase() === key) ?? key;
  const again = twice(read.header.map((h) => h.toLowerCase()));
  const keyOf = (name: string) => {
    const { currency, region } = priceColumn(name);
    return `${currency}|${region}`;
  };
  const regions = new Map(
    [...inShop].map(([id, prices]) => [
      id,
      new Set(prices.filter((p) => !p.special).map((p) => keyOf(p.column))),
    ]),
  );
  const known = new Set([...regions.values()].flatMap((keys) => [...keys]));
  const currencies = unique(read.priceColumns.map((name) => priceColumn(name).currency));
  return [
    ...again.map((key) => ({ kind: "columns" as const, columns: [written(key)] })),
    ...currencies.flatMap((currency): ImportProblem[] => {
      const normal = `variant price ${currency}`;
      const names = read.priceColumns
        .filter((name) => priceColumn(name).currency === currency)
        .sort((a, b) => Number(b === normal) - Number(a === normal));
      if (names.length < 2) return [];
      const seen = new Set<string>();
      const wrong = names.filter((name) => {
        const key = keyOf(name);
        const bad = seen.has(key) || (!!priceColumn(name).region && !known.has(key));
        seen.add(key);
        return bad;
      });
      if (wrong.length) {
        const columns = names.map(written);
        return [{ kind: "columns" as const, columns, wrong: wrong.map(written), currency }];
      }
      // Right for another product of the file, so only the cell is wrong.
      return names
        .filter((name) => priceColumn(name).region)
        .flatMap((name) =>
          read.rows
            .filter((r) => r.prices.includes(name) && !regions.get(r.variantId!)?.has(keyOf(name)))
            .map((r) => ({
              kind: "region_price" as const,
              row: r.row,
              product: r.title ?? r.handle ?? r.id ?? "",
              ...(r.sku && { sku: r.sku }),
              column: written(name),
              currency,
            })),
        );
    }),
  ];
}

/** Variants and prices that the shop has and the file does not. */
async function lost(
  container: MedusaContainer,
  update: FileProduct[],
  shop: Shop,
  read?: FileRows,
): Promise<ImportProblem[]> {
  const variantIds = unique(update.flatMap((p) => p.variants ?? []).map((v) => v.id));
  const priced = await shopPrices(container, variantIds);
  const rowOf = new Map(read?.rows.map((r) => [r.variantId, r.row]));
  const gone: VariantName[] = [];
  const unpriced: ImportProblem[] = [];
  const special: ImportProblem[] = [];
  const columns = new Map<string, Map<string, PricedProduct>>();
  for (const p of update) {
    const now = shop.get(p.id!);
    if (!now || !p.variants) continue;
    const inFile = new Map(p.variants.map((v) => [v.id, v]));
    // In the order of the file.
    const place = (v: { id: string }) => rowOf.get(v.id) ?? 0;
    for (const v of [...(now.variants ?? [])].sort((x, y) => place(x) - place(y))) {
      const kept = inFile.get(v.id);
      const name = { product: now.title, ...(v.sku ? { sku: v.sku } : { variant: v.title }) };
      if (!kept) {
        gone.push(name);
        continue;
      }
      const given = new Set(kept.prices?.map((x) => priceKey(x.currency_code, x.rules?.region_id)));
      const row = rowOf.get(v.id);
      const own = priced.get(v.id) ?? [];
      // Without price columns Medusa leaves all prices of a variant as they are.
      const noColumn = (kept.prices ? own : [])
        .filter((x) => x.special)
        .map(({ currency, amount }) => ({ currency, amount }))
        .sort((x, y) => x.amount - y.amount);
      if (noColumn.length)
        special.push({ kind: "special_price", ...(row && { row }), ...name, prices: noColumn });
      const missing = own
        .filter((x) => !x.special && !given.has(x.key))
        .sort((x, y) => x.column.localeCompare(y.column));
      const empty: LostPrice[] = [];
      for (const { column, currency, amount } of missing) {
        if (read?.noNumbers.some((x) => x.row === row && x.column === column)) continue;
        if (!read || read.columns.includes(column.toLowerCase())) {
          empty.push({ column, currency, amount });
          continue;
        }
        // The whole column is missing: one problem for all products.
        const products = columns.get(column) ?? new Map<string, PricedProduct>();
        columns.set(column, products);
        if (!products.has(now.id)) products.set(now.id, { product: now.title, currency, amount });
      }
      if (empty.length)
        unpriced.push({ kind: "price", ...(row && { row }), ...name, prices: empty });
    }
  }
  const { shown, more } = capped(gone);
  return [
    ...(read ? doubleColumns(read, priced) : []),
    ...(gone.length ? [{ kind: "variants" as const, variants: shown, more }] : []),
    ...[...columns].map(([column, products]) => ({
      kind: "price_column" as const,
      column,
      products: [...products.values()].slice(0, MAX_COLUMN_NAMES),
      count: products.size,
    })),
    ...unpriced,
    ...special,
  ];
}

/** Ids and tags the shop does not have, and options the file leaves out for a product. */
async function unknownAndOptions(
  container: MedusaContainer,
  all: FileProduct[],
  shop: Shop,
  titleOf: (p: FileProduct) => string,
  read?: FileRows,
): Promise<ImportProblem[]> {
  const products = container.resolve(Modules.PRODUCT);
  const known = async (
    ids: (string | null | undefined)[],
    find: (id: string[]) => Promise<{ id: string }[]>,
  ) => {
    const wanted = unique(ids);
    return new Set(wanted.length ? (await find(wanted)).map((x) => x.id) : []);
  };
  const config = { select: ["id"], take: null as never };
  const [tags, categories, collections, types] = await Promise.all([
    known(
      all.flatMap((p) => p.tags ?? []).map((t) => t.id),
      (id) => products.listProductTags({ id }, config as never),
    ),
    known(
      all.flatMap((p) => p.categories ?? []).map((c) => c.id),
      (id) => products.listProductCategories({ id }, config as never),
    ),
    known(
      all.map((p) => p.collection_id),
      (id) => products.listProductCollections({ id }, config as never),
    ),
    known(
      all.map((p) => p.type_id),
      (id) => products.listProductTypes({ id }, config as never),
    ),
  ]);
  return all.flatMap((p): ImportProblem[] => {
    const now = shop.get(p.id ?? "");
    const rows = read?.rows.filter((r) => (p.id ? r.id === p.id : !r.id && r.handle === p.handle));
    const place = { ...(rows?.length && { row: rows[0]!.row }), product: titleOf(p) };
    const unknown = (what: UnknownId, id: string, canBeEmpty = true) =>
      ({ kind: "unknown", what, id, ...place, canBeEmpty }) as const;
    if (p.id && !now) return [unknown("product", p.id, false)];
    // Medusa would make a new variant with such an id, or change the variant of another product.
    const strangers = unique((p.variants ?? []).map((v) => v.id)).filter(
      (id) => !now?.variants?.some((v) => v.id === id),
    );

    const wrong = (p.categories ?? []).filter((c) => !categories.has(c.id));
    // An empty cell would take the categories of the product away.
    const canBeEmpty = !now?.categories?.length || wrong.length < (p.categories?.length ?? 0);
    // A new variant needs a value for every option: without it customers can't choose it.
    const added = p.variants?.filter((v) => !v.id) ?? [];
    const left = (now?.options ?? []).filter((o) => {
      const inFile = p.options?.find((x) => x.id === o.id);
      if (!inFile) return !!p.options?.length || added.length > 0;
      return added.some((v) => !v.options?.[inFile.title!]);
    });
    // Medusa keeps the option of the shop as it is, so it does not add a value.
    const values = (p.options ?? []).flatMap((option) => {
      const known = now?.options?.find((o) => o.id === option.id);
      const inShop = known?.values.map((v) => v.value) ?? [];
      return (known ? (option.values ?? []) : [])
        .filter((value) => !inShop.includes(value))
        .map((value) => ({
          kind: "value" as const,
          product: place.product,
          option: known!.title,
          value,
          known: inShop.slice(0, MAX_COLUMN_NAMES),
          more: Math.max(0, inShop.length - MAX_COLUMN_NAMES),
        }));
    });
    const numbers = new Set(
      rows ? rows.flatMap((r) => r.options) : p.options?.map((_, i) => i + 1),
    );
    let free = 1;
    while (numbers.has(free)) free++;
    return [
      ...strangers.map((id) => {
        const row = rows?.find((r) => r.variantId === id)?.row;
        return { ...unknown("variant", id), ...(row && { row }) };
      }),
      ...wrong.map((c) => unknown("category", c.id, canBeEmpty)),
      ...(p.collection_id && !collections.has(p.collection_id)
        ? [unknown("collection", p.collection_id)]
        : []),
      ...(p.type_id && !types.has(p.type_id) ? [unknown("type", p.type_id)] : []),
      ...(p.tags ?? [])
        .filter((t) => !tags.has(t.id))
        .map((t) => ({ kind: "tag" as const, ...place, tag: t.id })),
      ...values,
      ...left.map((o) => ({
        kind: "option" as const,
        product: place.product,
        option: o.title,
        free,
        columnsCanGo: !added.length,
      })),
    ];
  });
}

/** Unknown sales channels, products that would leave the website, and lists that would be emptied. */
async function links(
  container: MedusaContainer,
  all: FileProduct[],
  shop: Shop,
  titleOf: (p: FileProduct) => string,
): Promise<ImportProblem[]> {
  const [store] = await container
    .resolve(Modules.STORE)
    .listStores({}, { select: ["id", "default_sales_channel_id"], take: 1 });
  const websiteId = store?.default_sales_channel_id;
  const ids = unique([
    websiteId,
    ...all.flatMap((p) => p.sales_channels ?? []).map((channel) => channel.id),
  ]);
  const channels = ids.length
    ? await container
        .resolve(Modules.SALES_CHANNEL)
        .listSalesChannels({ id: ids }, { select: ["id", "name"], take: null as never })
    : [];
  const known = new Map(channels.map((c) => [c.id, c.name]));
  const website =
    websiteId && known.has(websiteId) ? { id: websiteId, name: known.get(websiteId)! } : undefined;

  return all.flatMap((p) => {
    const product = titleOf(p);
    const now = p.id ? shop.get(p.id) : undefined;
    const unknown: ImportProblem[] = (p.sales_channels ?? [])
      .filter((c) => !known.has(c.id))
      .map(({ id }) => ({ kind: "channel", id, product, ...(website && { website }) }));
    const leaves =
      website &&
      !unknown.length &&
      p.sales_channels &&
      !p.sales_channels.some((c) => c.id === website.id) &&
      now?.sales_channels?.some((c) => c.id === website.id);
    const lists: [ImportList, unknown[] | undefined, unknown[] | null | undefined][] = [
      ["sales channels", leaves ? undefined : p.sales_channels, now?.sales_channels],
      ["categories", p.categories, now?.categories],
      ["tags", p.tags, now?.tags],
      ["images", p.images, now?.images],
    ];
    return [
      ...unknown,
      ...(leaves ? [{ kind: "website" as const, product, website }] : []),
      ...lists
        .filter(([, inFile, inShop]) => inFile && !inFile.length && inShop?.length)
        .map(([list]) => ({ kind: "emptied" as const, list, product })),
    ];
  });
}

/** The rule of issue 1876. Throws when the shop's delivery options have different profiles. */
async function profiles(
  container: MedusaContainer,
  { create, update }: FileProducts,
  titleOf: (p: FileProduct) => string,
): Promise<ImportProblem[]> {
  const chosen = [...create, ...update].filter((p) => p.shipping_profile_id);
  if (!create.length && !chosen.length) return [];
  const needed = await shopShippingProfileId(container);
  const wrong = needed ? chosen.filter((p) => p.shipping_profile_id !== needed) : [];
  if (!wrong.length) return [];
  const found = await container
    .resolve(Modules.FULFILLMENT)
    .listShippingProfiles(
      { id: unique(wrong.map((p) => p.shipping_profile_id)) },
      { select: ["id", "name"], take: null as never },
    );
  const name = new Map(found.map((s) => [s.id, s.name]));
  return wrong.map((p) => ({
    kind: "profile",
    product: titleOf(p),
    profile: name.get(p.shipping_profile_id!) ?? p.shipping_profile_id!,
  }));
}

/**
 * Variants the file switches counting on for while open orders placed without it hold no stock
 * (issues 2423, 2473). The products batch refuses the same when the import is written; this says it
 * at the check, with the order numbers, before anything is written.
 */
async function openOrders(
  container: MedusaContainer,
  update: FileProduct[],
  titleOf: (p: FileProduct) => string,
): Promise<ImportProblem[]> {
  const on = (v: FileVariant) =>
    String((v as { manage_inventory?: unknown }).manage_inventory).toLowerCase() === "true";
  const switched = update.flatMap((p) =>
    (p.variants ?? []).filter((v) => v.id && on(v)).map((v) => ({ p, v })),
  );
  if (!switched.length) return [];
  const by = await ordersNotHeld(
    container,
    switched.map(({ v }) => v.id!),
  );
  return switched.flatMap(({ p, v }) => {
    const orders = by.get(v.id!);
    if (!orders) return [];
    return [
      {
        kind: "open_orders" as const,
        product: titleOf(p),
        ...(v.sku ? { sku: v.sku } : { variant: v.title }),
        orders: orders.slice(0, MAX_COLUMN_NAMES),
        more: Math.max(orders.length - MAX_COLUMN_NAMES, 0),
      },
    ];
  });
}

/** Everything that is wrong with the file, or null. After `fillImportIds`; writes nothing. */
export async function checkProductImport(
  container: MedusaContainer,
  file: FileProducts,
  read?: FileRows,
): Promise<ImportRefusal | null> {
  // Such a file is not looked at further: it has to be split first.
  if (read && read.count > MAX_IMPORT_ROWS) {
    return { problems: [{ kind: "rows", count: read.count }], more: 0 };
  }
  const { create, update } = file;
  const all = [...create, ...update];
  const shop = await productsInShop(container, update);
  const titleOf = (p: FileProduct) =>
    p.title ?? shop.get(p.id ?? "")?.title ?? p.handle ?? p.id ?? "";

  const problems: ImportProblem[] = [
    ...(create.length && update.length ? [{ kind: "mixed" as const }] : []),
    ...(read?.examples ?? []).map((row) => ({ kind: "example" as const, row })),
    ...(read?.noNumbers ?? []).map((x) => ({ kind: "number" as const, ...x })),
    ...(read?.damaged ?? []).map((x) => ({ kind: "damaged" as const, ...x })),
    ...(read?.notTrueFalse ?? []).map((x) => ({ kind: "true_false" as const, ...x })),
    ...doubles(file, read),
    // A product id that the shop does not know has its own text.
    ...(await taken(
      container,
      all.filter((p) => !p.id || shop.has(p.id)),
    )),
    ...(await addresses(container, all, titleOf, read)),
    ...(await lost(container, update, shop, read)),
    ...(await links(container, all, shop, titleOf)),
    ...(await unknownAndOptions(container, all, shop, titleOf, read)),
    ...(await profiles(container, file, titleOf)),
    ...(await openOrders(container, update, titleOf)),
  ];
  if (!problems.length) return null;
  const { shown, more } = capped(problems);
  return { problems: shown, more };
}
