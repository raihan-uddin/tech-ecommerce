// What the check before a product CSV import can find (issues 1964, 1985, 1986) and the words for
// it. The server answers with the list of problems and an English summary; the admin
// (`admin/widgets/product-import-check.tsx`) writes the list in the language of the staff member.
// No imports here: the admin bundle uses this file too.

/** One CSV part at Medusa: a file up to this size is saved completely or not at all. */
export const MAX_IMPORT_ROWS = 1000;
/**
 * Most problems, and most names in one problem, that an answer carries. Not for "margin": all of
 * them are listed.
 */
export const MAX_IMPORT_PROBLEMS = 100;
/** Most products named for a missing price column. */
export const MAX_COLUMN_NAMES = 10;

export const IMPORT_REFUSED = "product_import_refused";
export const IMPORT_RUNNING = "product_import_running";

/** `column` as Medusa's export names it: "Variant Price BDT". */
export type LostPrice = { column: string; currency: string; amount: number };
export type PricedProduct = { product: string; currency: string; amount: number };
export type VariantName = { product: string; sku?: string; variant?: string };
export type ImportColumn = "Product Handle" | "Variant Sku" | "Variant Barcode" | "Variant Id";
export type ImportList = "sales channels" | "categories" | "tags" | "images";
export type UnknownId = "category" | "collection" | "type" | "product" | "variant";
export type Website = { id: string; name: string };

// `row` as a spreadsheet counts it: the header is row 1. Not known at the second check.
export type ImportProblem =
  | { kind: "mixed" }
  | { kind: "rows"; count: number }
  | { kind: "example"; row: number }
  | ({ kind: "number"; row: number; column: string; value: string } & VariantName)
  | ({
      kind: "damaged";
      row: number;
      column: string;
      /** A long number that was shortened, or a text that lost its letters. */
      what: "number" | "text";
      value: string;
    } & VariantName)
  | ({ kind: "true_false"; row: number; column: string; value: string } & VariantName)
  /** One name: that column is there twice. */
  | { kind: "columns"; columns: string[]; currency?: undefined }
  /** They all have prices in `currency`; the `wrong` ones can go. */
  | { kind: "columns"; columns: string[]; wrong: string[]; currency: string }
  | ({ kind: "region_price"; row: number; column: string; currency: string } & VariantName)
  | { kind: "variants"; variants: VariantName[]; more: number }
  | ({ kind: "price"; row?: number; prices: LostPrice[] } & VariantName)
  /** No column can hold them: for a customer group, from an order total or from a quantity. */
  | ({
      kind: "special_price";
      row?: number;
      prices: { currency: string; amount: number }[];
    } & VariantName)
  | { kind: "price_column"; column: string; products: PricedProduct[]; count: number }
  | { kind: "channel"; id: string; product: string; website?: Website }
  | { kind: "website"; product: string; website: Website }
  | { kind: "emptied"; list: ImportList; product: string }
  | {
      kind: "option";
      product: string;
      option: string;
      /** A number its rows do not use yet: "Variant Option 2 Name". */
      free: number;
      /** Leaving the option columns out is a way too: not for a new variant. */
      columnsCanGo: boolean;
    }
  | { kind: "tag"; row?: number; product: string; tag: string }
  | {
      kind: "value";
      product: string;
      option: string;
      value: string;
      /** The values the option has. */
      known: string[];
      more: number;
    }
  | {
      kind: "unknown";
      what: UnknownId;
      id: string;
      row?: number;
      product: string;
      /** An empty cell is a way too. */
      canBeEmpty: boolean;
    }
  | { kind: "profile"; product: string; profile: string }
  /** The web address of a page of the shop itself, or of a main category (issue 391). */
  | { kind: "address"; row?: number; value: string; product: string; by: "page" | "category" }
  | { kind: "used"; column: ImportColumn; value: string; product: string }
  | {
      kind: "twice";
      column: ImportColumn;
      value: string;
      /** Only for "Variant Id", and not known at the second check. */
      rows?: number[];
    }
  /** Below cost plus the minimum margin (issue 2439). Only for a role that sees cost prices. */
  | ({ kind: "margin" } & VariantName)
  /**
   * The file switches counting on while open orders of the variant were placed without it
   * (issues 2423, 2473): the first order numbers and how many more.
   */
  | ({ kind: "open_orders"; orders: number[]; more: number } & VariantName);

export type ImportRefusal = { problems: ImportProblem[]; more: number };

type Pair = { en: string; bn: string };

const number = (n: number) => n.toLocaleString("en-US");

const nameOf = (v: VariantName) => {
  const detail = v.sku ? `SKU ${v.sku}` : v.variant;
  return `"${v.product}"${detail ? ` (${detail})` : ""}`;
};
const money = (p: { currency: string; amount: number }) =>
  `${p.currency.toUpperCase()} ${p.amount}`;

/** Names with "and 5 more" when there are more than the list has. */
const list = (names: string[], more: number): Pair => ({
  en: names.join(", ") + (more > 0 ? ` and ${number(more)} more` : ""),
  bn: names.join(", ") + (more > 0 ? ` এবং আরও ${number(more)}টি` : ""),
});

const EMPTIED: Record<ImportList, { column: string; bn: string }> = {
  images: { column: "Product Image 1", bn: "ছবি" },
  categories: { column: "Product Category 1", bn: "ক্যাটাগরি" },
  tags: { column: "Product Tag 1", bn: "ট্যাগ" },
  "sales channels": { column: "Product Sales Channel 1", bn: "Sales channel" },
};

const UNKNOWN = {
  collection: { column: "Product Collection Id", bn: "কালেকশন", bnOf: "কালেকশনের" },
  type: { column: "Product Type Id", bn: "Product type", bnOf: "Product type-এর" },
};

const rowEn = (p: { row?: number }) => (p.row ? `Row ${p.row}, ` : "");
const rowBn = (p: { row?: number }) => (p.row ? `${p.row} নম্বর সারি, ` : "");

/** One problem in both languages. */
export function importProblemText(p: ImportProblem): Pair {
  switch (p.kind) {
    case "mixed":
      return {
        en: `This file has new products and products that are already in the shop (rows with something under "Product Id"). Put them in two separate files and import each one.`,
        bn: `এই ফাইলে নতুন পণ্য আছে, আবার দোকানে আগে থেকেই আছে এমন পণ্যও আছে (যে সারিগুলোতে "Product Id" কলামে কিছু লেখা আছে)। দুটি আলাদা ফাইলে রেখে একটি একটি করে ইমপোর্ট করুন।`,
      };
    case "rows":
      return {
        en: `This file has ${number(p.count)} rows, but one file can have at most ${number(MAX_IMPORT_ROWS)}. Split it, and keep all rows of a product in the same file.`,
        bn: `এই ফাইলে ${number(p.count)}টি সারি আছে, কিন্তু একটি ফাইলে সর্বোচ্চ ${number(MAX_IMPORT_ROWS)}টি সারি থাকতে পারে। ফাইলটি ভাগ করুন, তবে একটি পণ্যের সব সারি একই ফাইলে রাখুন।`,
      };
    case "example":
      return {
        en: `Row ${p.row} is still the example row of the template. Delete the whole row.`,
        bn: `${p.row} নম্বর সারিটি টেমপ্লেটের উদাহরণের সারি। পুরো সারিটি মুছে দিন।`,
      };
    case "number":
      return {
        en: `${rowEn(p)}${nameOf(p)}: the shop can't use the price "${p.value}" under "${p.column}". Type only a number above 0, with at most two digits after the point and without a comma, letters or a currency sign, for example 4500 or 4500.50.`,
        bn: `${rowBn(p)}${nameOf(p)}: "${p.column}" কলামের দাম "${p.value}" দোকান নিতে পারছে না। কমা, অক্ষর বা টাকার চিহ্ন ছাড়া শুধু 0-এর চেয়ে বড় একটি সংখ্যা লিখুন, দশমিকের পরে সর্বোচ্চ দুটি অঙ্ক, যেমন 4500 বা 4500.50।`,
      };
    case "damaged":
      return p.what === "number"
        ? {
            en: `${rowEn(p)}${nameOf(p)}: "${p.value}" under "${p.column}" is damaged. Excel shortened a long number when the file was opened. Type the whole number again, or start again from the copy of your file and open it as the staff guide describes.`,
            bn: `${rowBn(p)}${nameOf(p)}: "${p.column}" কলামের "${p.value}" নষ্ট হয়ে গেছে। ফাইলটি খোলার সময় Excel লম্বা সংখ্যাটি ছোট করে ফেলেছে। পুরো সংখ্যাটি আবার লিখুন, অথবা ফাইলের কপিটি থেকে আবার শুরু করুন এবং স্টাফ গাইডের নিয়মে ফাইলটি খুলুন।`,
          }
        : {
            en: `${rowEn(p)}${nameOf(p)}: letters under "${p.column}" are damaged: "${p.value}". The file was probably not opened or saved as UTF-8. Start again from the copy of your file, open it as the staff guide describes and save it as "CSV UTF-8". Is the text damaged in the copy too? Then type it again. Did you type "???" yourself? Use one question mark.`,
            bn: `${rowBn(p)}${nameOf(p)}: "${p.column}" কলামের লেখা নষ্ট হয়ে গেছে: "${p.value}"। ফাইলটি সম্ভবত UTF-8 হিসেবে খোলা বা সেভ করা হয়নি। ফাইলের কপিটি থেকে আবার শুরু করুন, স্টাফ গাইডের নিয়মে খুলুন এবং "CSV UTF-8" হিসেবে সেভ করুন। কপিতেও কি লেখাটি নষ্ট? তাহলে লেখাটি আবার টাইপ করুন। "???" কি আপনি নিজে লিখেছেন? তাহলে একটি প্রশ্নচিহ্ন দিন।`,
          };
    case "true_false":
      return {
        en: `${rowEn(p)}${nameOf(p)}: the shop can't use "${p.value}" under "${p.column}". Type TRUE for yes or FALSE for no.`,
        bn: `${rowBn(p)}${nameOf(p)}: "${p.column}" কলামের "${p.value}" দোকান নিতে পারছে না। হ্যাঁ হলে TRUE, না হলে FALSE লিখুন।`,
      };
    case "columns": {
      const quoted = (columns: string[]) => columns.map((name) => `"${name}"`).join(", ");
      const names = quoted(p.columns);
      if (!p.currency) {
        return {
          en: `The column ${names} is in the file more than once. Keep the one with the right data and delete the others: the shop can use only one.`,
          bn: `ফাইলে ${names} কলামটি একাধিকবার আছে। যেটিতে সঠিক তথ্য আছে, সেটি রেখে বাকিগুলো মুছে দিন: দোকান শুধু একটিই ব্যবহার করতে পারে।`,
        };
      }
      const currency = p.currency.toUpperCase();
      const wrong = quoted(p.wrong);
      return {
        en: `The file has more than one column with prices in ${currency}: ${names}. Type these prices under "Variant Price ${currency}" and delete ${wrong}. Otherwise it is not clear which price customers pay.`,
        bn: `ফাইলে ${currency}-এর দামের জন্য একাধিক কলাম আছে: ${names}। এই দামগুলো "Variant Price ${currency}" কলামে লিখুন এবং ${wrong} মুছে দিন। না হলে গ্রাহক কোন দাম দেবেন, তা স্পষ্ট থাকে না।`,
      };
    }
    case "region_price": {
      const normal = `Variant Price ${p.currency.toUpperCase()}`;
      return {
        en: `${rowEn(p)}${nameOf(p)}: this product has no price under "${p.column}" in the shop, and the import would add one that some customers then pay. Empty this cell, and type the price under "${normal}".`,
        bn: `${rowBn(p)}${nameOf(p)}: দোকানে এই পণ্যের "${p.column}" কলামের কোনো দাম নেই, আর ইমপোর্ট করলে একটি নতুন দাম যোগ হতো, যা কিছু গ্রাহককে দিতে হতো। এই ঘরটি খালি করুন, আর দাম "${normal}" কলামে লিখুন।`,
      };
    }
    case "variants": {
      const names = list(p.variants.map(nameOf), p.more);
      return {
        en: `The file has no row for these variants, so the import would delete them for good: ${names.en}. Export these products again under Products → Export and copy the missing rows, with their "Variant Id", into your file. Do you want to remove a variant? Delete it on the product's page first.`,
        bn: `এই ভ্যারিয়েন্টগুলোর সারি ফাইলে নেই, তাই ইমপোর্ট করলে এগুলো চিরতরে মুছে যেত: ${names.bn}। Products → Export থেকে এই পণ্যগুলো আবার এক্সপোর্ট করুন, তারপর বাদ পড়া সারিগুলো "Variant Id"-সহ আপনার ফাইলে কপি করুন। কোনো ভ্যারিয়েন্ট বাদ দিতে চান? আগে পণ্যের পেজ থেকে সেটি মুছে ফেলুন।`,
      };
    }
    case "price": {
      const columns = p.prices.map((x) => `"${x.column}"`).join(", ");
      const prices = p.prices.map(money).join(", ");
      const one = p.prices.length === 1;
      return {
        en:
          `${rowEn(p)}${nameOf(p)}: the product has a price in the shop, but the file gives none. The import would remove this price: ${prices}. ` +
          (one ? `Type it under ${columns}.` : `Type each price under its own column: ${columns}.`),
        bn:
          `${rowBn(p)}${nameOf(p)}: পণ্যটির দাম দোকানে আছে, কিন্তু ফাইলে নেই। ইমপোর্ট করলে এই দাম মুছে যেত: ${prices}। ` +
          (one ? `${columns} কলামে দাম লিখুন।` : `প্রতিটি দাম তার নিজের কলামে লিখুন: ${columns}।`),
      };
    }
    case "special_price": {
      const prices = p.prices.map(money).join(", ");
      return {
        en: `${rowEn(p)}${nameOf(p)}: this product has a special price in the shop, for example for a customer group or from a certain quantity: ${prices}. A file can't hold such a price, so the import would remove it. Take all rows of this product out of the file and make your changes on the product's page. Change its normal price there in the box "Price": the special price stays.`,
        bn: `${rowBn(p)}${nameOf(p)}: দোকানে এই পণ্যের বিশেষ দাম আছে, যেমন কোনো কাস্টমার গ্রুপের জন্য, বা নির্দিষ্ট পরিমাণ বা তার বেশি কিনলে: ${prices}। ফাইলে এমন দাম রাখা যায় না, তাই ইমপোর্ট করলে তা মুছে যেত। এই পণ্যের সব সারি ফাইল থেকে বাদ দিন, আর যা বদলাতে চান তা পণ্যের পেজে বদলান। সাধারণ দাম বদলান সেখানকার "দাম" বক্সে: বিশেষ দাম আগের মতোই থাকবে।`,
      };
    }
    case "price_column": {
      const names = list(
        p.products.map((x) => `"${x.product}" (${money(x)})`),
        p.count - p.products.length,
      );
      const lost =
        p.count === 1 ? "the price of 1 product" : `the prices of ${number(p.count)} products`;
      return {
        en: `The file has no column "${p.column}", so the import would remove ${lost}: ${names.en}. Add this column with the prices. You find them when you export the products again under Products → Export.`,
        bn: `ফাইলে "${p.column}" কলামটি নেই, তাই ইমপোর্ট করলে ${number(p.count)}টি পণ্যের দাম মুছে যেত: ${names.bn}। দামসহ এই কলামটি যোগ করুন। Products → Export থেকে পণ্যগুলো আবার এক্সপোর্ট করলে দামগুলো পাবেন।`,
      };
    }
    case "channel":
      if (p.website) {
        return {
          en: `There is no sales channel with the ID "${p.id}" (product "${p.product}"), so customers would not see the product. Type "${p.website.id}" instead: that is your website ("${p.website.name}").`,
          bn: `"${p.id}" ID-র কোনো Sales channel নেই (পণ্য "${p.product}"), তাই গ্রাহকরা পণ্যটি দেখতে পেতেন না। এর বদলে "${p.website.id}" লিখুন: এটিই আপনার ওয়েবসাইট ("${p.website.name}")।`,
        };
      }
      return {
        en: `There is no sales channel with the ID "${p.id}" (product "${p.product}"), so customers would not see the product. Correct it under "Product Sales Channel 1". To find the right ID, open the channel of the website in Settings → Sales Channels: the ID starts with "sc_" and is at the end of the address in the browser.`,
        bn: `"${p.id}" ID-র কোনো Sales channel নেই (পণ্য "${p.product}"), তাই গ্রাহকরা পণ্যটি দেখতে পেতেন না। "Product Sales Channel 1" কলামে ঠিক ID দিন। ID-টি পেতে Settings → Sales Channels-এ ওয়েবসাইটের চ্যানেলটি খুলুন: ব্রাউজারের ঠিকানার শেষে "sc_" দিয়ে শুরু হওয়া অংশটিই ID।`,
      };
    case "website":
      return {
        en: `"${p.product}" would disappear from your website, and customers could no longer buy it: the file does not name the website's sales channel for it. Type "${p.website.id}" ("${p.website.name}") under one of its "Product Sales Channel" columns. Or delete all these columns from the file: then nothing changes for customers.`,
        bn: `"${p.product}" আপনার ওয়েবসাইট থেকে সরে যেত, গ্রাহকরা এটি আর কিনতে পারতেন না: ফাইলে এই পণ্যের জন্য ওয়েবসাইটের Sales channel দেওয়া নেই। এর সারিতে "Product Sales Channel" কলামগুলোর একটিতে "${p.website.id}" ("${p.website.name}") লিখুন। অথবা ফাইল থেকে এই কলামগুলো সব মুছে দিন: তাহলে গ্রাহকদের জন্য কিছু বদলাবে না।`,
      };
    case "emptied": {
      const { column, bn } = EMPTIED[p.list];
      return {
        en: `"${p.product}": columns such as "${column}" are in the file, but empty for this product. The import would remove all its ${p.list}. Fill them in. Or delete these columns from the file: then the ${p.list} stay as they are.`,
        bn: `"${p.product}": ফাইলে "${column}"-এর মতো কলাম আছে, কিন্তু এই পণ্যের সারিতে সেগুলো খালি। ইমপোর্ট করলে পণ্যটির সব ${bn} মুছে যেত। ঘরগুলো পূরণ করুন। অথবা ফাইল থেকে এই কলামগুলো মুছে দিন: তাহলে ${bn} আগের মতোই থাকবে।`,
      };
    }
    case "option": {
      const name = `Variant Option ${p.free} Name`;
      const value = `Variant Option ${p.free} Value`;
      const add = {
        en: `dd the option in every row of this product, in two columns with the same number: "${p.option}" under "${name}", and the value under "${value}".`,
        bn: `এই পণ্যের প্রতিটি সারিতে একই নম্বরের দুটি কলামে অপশনটি যোগ করুন: "${name}" কলামে "${p.option}", আর "${value}" কলামে তার মান।`,
      };
      return {
        en:
          `"${p.product}": the option "${p.option}" is not in the file, so the import would remove it from this product. ` +
          (p.columnsCanGo
            ? `The easiest way: delete all columns that start with "Variant Option" from the file. Then the options stay as they are. Or a${add.en}`
            : `A${add.en}`),
        bn:
          `"${p.product}": ফাইলে "${p.option}" অপশনটি নেই, তাই ইমপোর্ট করলে পণ্যটি থেকে এটি মুছে যেত। ` +
          (p.columnsCanGo
            ? `সবচেয়ে সহজ উপায়: "Variant Option" দিয়ে শুরু হওয়া সব কলাম ফাইল থেকে মুছে দিন। তাহলে অপশনগুলো আগের মতোই থাকবে। অথবা ${add.bn}`
            : add.bn),
      };
    }
    case "value": {
      const known = list(
        p.known.map((v) => `"${v}"`),
        p.more,
      );
      return {
        en: `"${p.product}": the option "${p.option}" of this product has no value "${p.value}". Write one of its values exactly as it is in the shop: ${known.en}. Or add the value first: open the product, press the three dots beside "Options", then "Manage". Then choose the file again.`,
        bn: `"${p.product}": এই পণ্যের "${p.option}" অপশনে "${p.value}" মানটি নেই। দোকানে যে মানগুলো আছে, তার একটি ঠিক সেভাবে লিখুন: ${known.bn}। অথবা আগে মানটি যোগ করুন: পণ্যটি খুলে "Options"-এর পাশের তিন ডট চাপুন, তারপর "Manage"। এরপর ফাইলটি আবার বেছে নিন।`,
      };
    }
    case "tag":
      return {
        en: `${rowEn(p)}"${p.product}": the shop has no tag "${p.tag}". Write the tag exactly as it is in Settings → Product Tags, or create it there first.`,
        bn: `${rowBn(p)}"${p.product}": দোকানে "${p.tag}" নামে কোনো ট্যাগ নেই। Settings → Product Tags-এ ট্যাগটি যেভাবে লেখা আছে, ঠিক সেভাবে লিখুন, অথবা আগে সেখানে ট্যাগটি তৈরি করুন।`,
      };
    case "unknown": {
      if (p.what === "product") {
        return {
          en: `${rowEn(p)}"${p.product}": the shop has no product with the ID "${p.id}" (column "Product Id"). Export the product again under Products → Export, and copy the ID from that file. If you don't find it there, it was deleted: take its rows out of this file. Don't just empty the cell: the import would then create a new product.`,
          bn: `${rowBn(p)}"${p.product}": "${p.id}" ID-র কোনো পণ্য দোকানে নেই ("Product Id" কলাম)। Products → Export থেকে পণ্যটি আবার এক্সপোর্ট করুন, তারপর সেই ফাইল থেকে ID-টি কপি করুন। সেখানে পণ্যটি না পেলে সেটি মুছে ফেলা হয়েছে: এই ফাইল থেকে তার সারিগুলো বাদ দিন। শুধু ঘরটি খালি করবেন না: তাহলে ইমপোর্ট একটি নতুন পণ্য তৈরি করবে।`,
        };
      }
      if (p.what === "variant") {
        return {
          en: `${rowEn(p)}"${p.product}": this product has no variant with the ID "${p.id}" (column "Variant Id"). Export the product again under Products → Export, and copy the ID from that file. If you don't find the variant there, it was deleted: take its row out of this file. Is it a new variant? Then leave the cell empty.`,
          bn: `${rowBn(p)}"${p.product}": এই পণ্যে "${p.id}" ID-র কোনো ভ্যারিয়েন্ট নেই ("Variant Id" কলাম)। Products → Export থেকে পণ্যটি আবার এক্সপোর্ট করুন, তারপর সেই ফাইল থেকে ID-টি কপি করুন। সেখানে ভ্যারিয়েন্টটি না পেলে সেটি মুছে ফেলা হয়েছে: এই ফাইল থেকে তার সারিটি বাদ দিন। এটি কি নতুন ভ্যারিয়েন্ট? তাহলে ঘরটি খালি রাখুন।`,
        };
      }
      const orEmpty = p.canBeEmpty
        ? { en: " Or leave the cell empty.", bn: " অথবা ঘরটি খালি রাখুন।" }
        : { en: "", bn: "" };
      // Medusa's export has no category column.
      if (p.what === "category") {
        return {
          en: `${rowEn(p)}"${p.product}": the shop has no category with the ID "${p.id}" (column "Product Category 1"). To find the right ID, open the category in Products → Categories: the ID starts with "pcat_" and is at the end of the address in the browser.${orEmpty.en}`,
          bn: `${rowBn(p)}"${p.product}": "${p.id}" ID-র কোনো ক্যাটাগরি দোকানে নেই ("Product Category 1" কলাম)। ঠিক ID-টি পেতে Products → Categories-এ ক্যাটাগরিটি খুলুন: ব্রাউজারের ঠিকানার শেষে "pcat_" দিয়ে শুরু হওয়া অংশটিই ID।${orEmpty.bn}`,
        };
      }
      const { column, bn, bnOf } = UNKNOWN[p.what];
      return {
        en: `${rowEn(p)}"${p.product}": the shop has no ${p.what} with the ID "${p.id}" (column "${column}"). Export a product that has the right ${p.what} under Products → Export, and copy the ID from that file.${orEmpty.en}`,
        bn: `${rowBn(p)}"${p.product}": "${p.id}" ID-র কোনো ${bn} দোকানে নেই ("${column}" কলাম)। Products → Export থেকে ঠিক ${bnOf} একটি পণ্য এক্সপোর্ট করুন, তারপর সেই ফাইল থেকে ID-টি কপি করুন।${orEmpty.bn}`,
      };
    }
    case "profile":
      return {
        en: `"${p.product}" has the shipping profile "${p.profile}". Our checkout cannot take orders for it. Leave "Shipping Profile Id" empty in its rows.`,
        bn: `"${p.product}" পণ্যে "${p.profile}" নামের Shipping profile দেওয়া আছে। এতে আমাদের চেকআউট পণ্যটির অর্ডার নিতে পারবে না। এর সারিতে "Shipping Profile Id" কলামটি খালি রাখুন।`,
      };
    case "address": {
      const page = p.by === "page";
      return {
        en: `${rowEn(p)}"${p.product}": "${p.value}" under "Product Handle" is the web address of ${page ? "a page of the shop itself" : "a category"}. Type another one, for example "${p.value}-1".`,
        bn: `${rowBn(p)}"${p.product}": "Product Handle" কলামের "${p.value}" ${page ? "দোকানের নিজের একটি পেজের" : "একটি ক্যাটাগরির"} ওয়েব ঠিকানা। অন্য একটি লিখুন, যেমন "${p.value}-1"।`,
      };
    }
    case "used":
      return {
        en: `"${p.value}" under "${p.column}" already belongs to another product in the shop: "${p.product}". Every product needs its own. Is it the same product? Then it is already in the shop: take its rows out of this file.`,
        bn: `"${p.column}" কলামের "${p.value}" দোকানের অন্য একটি পণ্যে আগে থেকেই আছে: "${p.product}"। প্রতিটি পণ্যের আলাদা হতে হবে। দুটো কি একই পণ্য? তাহলে সেটি দোকানে আগে থেকেই আছে: এই ফাইল থেকে তার সারিগুলো বাদ দিন।`,
      };
    case "twice":
      if (p.column === "Variant Id") {
        const rows = p.rows?.length
          ? list(p.rows.slice(0, MAX_COLUMN_NAMES).map(String), p.rows.length - MAX_COLUMN_NAMES)
          : undefined;
        return {
          en: `${rows ? `Rows ${rows.en}: ` : ""}"${p.value}" is in the file more than once under "Variant Id". Every variant has only one row. Is the same row there twice? Delete one. Is one of these rows a new variant? Then leave the cell empty there. If neither, export the product again under Products → Export, and copy the right IDs from that file.`,
          bn: `${rows ? `${rows.bn} নম্বর সারি: ` : ""}"Variant Id" কলামে "${p.value}" একাধিকবার আছে। প্রতিটি ভ্যারিয়েন্টের শুধু একটি সারি থাকে। একই সারি কি দুইবার আছে? তাহলে একটি মুছে দিন। এর কোনো সারি কি নতুন ভ্যারিয়েন্টের? তাহলে সেখানে ঘরটি খালি রাখুন। দুটির কোনোটি না হলে Products → Export থেকে পণ্যটি আবার এক্সপোর্ট করুন, তারপর সেই ফাইল থেকে ঠিক ID-গুলো কপি করুন।`,
        };
      }
      return p.column === "Product Handle"
        ? {
            en: `Two different products in the file have the same "Product Handle": "${p.value}". Every product needs its own. Only the rows of one product share it.`,
            bn: `ফাইলের দুটি আলাদা পণ্যে একই "Product Handle" আছে: "${p.value}"। প্রতিটি পণ্যের আলাদা হতে হবে। শুধু একই পণ্যের সারিগুলোতে এটি একই থাকে।`,
          }
        : {
            en: `"${p.value}" is in the file more than once under "${p.column}". Every row needs its own.`,
            bn: `"${p.column}" কলামে "${p.value}" একাধিকবার আছে। প্রতিটি সারিতে আলাদা হতে হবে।`,
          };
    case "open_orders": {
      const orders = list(
        p.orders.map((n) => `#${n}`),
        p.more,
      );
      const one = p.orders.length + p.more === 1;
      return {
        en: `${nameOf(p)}: the file switches stock counting on ("Variant Manage Inventory"), but ${one ? "order" : "orders"} ${orders.en} ${one ? "was" : "were"} placed while it was off and ${one ? "holds" : "hold"} no stock. Pack or cancel ${one ? "it" : "them"} first, or leave the cell as it is in the shop.`,
        bn: `${nameOf(p)}: ফাইলটি স্টক গণনা চালু করছে ("Variant Manage Inventory"), কিন্তু ${orders.bn} নম্বর অর্ডার গণনা বন্ধ থাকার সময় দেওয়া হয়েছিল, তাই এগুলোর জন্য কোনো স্টক রাখা নেই। আগে অর্ডারগুলো প্যাক বা বাতিল করুন, অথবা ঘরটি দোকানে যেমন আছে তেমন রাখুন।`,
      };
    }
    case "margin":
      return {
        en: `${nameOf(p)}: the price in the file is below cost plus your minimum margin. Type a higher price. Only the Owner can set such a low price, in the box "Price" on the product's page.`,
        bn: `${nameOf(p)}: ফাইলের দামটি কেনা দাম ও ন্যূনতম মার্জিনের নিচে। দাম বাড়িয়ে লিখুন। এত কম দাম শুধু মালিক দিতে পারেন, পণ্যের পেজের "দাম" বক্সে।`,
      };
  }
}

/** Below the list when the answer does not carry all problems. */
export const importMoreText = (more: number): Pair => ({
  en:
    more === 1
      ? "The file has 1 more problem. You will see it after you correct these and choose the file again."
      : `The file has ${number(more)} more problems. You will see them after you correct these and choose the file again.`,
  bn: `ফাইলে আরও ${number(more)}টি সমস্যা আছে। এগুলো ঠিক করে ফাইলটি আবার বেছে নিলে সেগুলো দেখতে পাবেন।`,
});

export const IMPORT_RUNNING_TEXT: Pair = {
  en: "Nothing was imported: another import is still running. Try again in a few minutes. In rare cases, for example after a restart of the server, it can take up to 30 minutes.",
  bn: "কিছুই ইমপোর্ট করা হয়নি: আরেকটি ইমপোর্ট এখনো চলছে। কয়েক মিনিট পরে আবার চেষ্টা করুন। কখনো কখনো, যেমন সার্ভার রিস্টার্ট হলে, 30 মিনিট পর্যন্ত লাগতে পারে।",
};

/** The server's own message, for a screen that cannot show the list. English only. */
export function importRefusalMessage({ problems, more }: ImportRefusal): string {
  const total = problems.length + more;
  const first = importProblemText(problems[0]!).en;
  return total === 1
    ? `Nothing was imported. The file has a problem: ${first}`
    : `Nothing was imported. The file has ${number(total)} problems. The first one: ${first}`;
}
