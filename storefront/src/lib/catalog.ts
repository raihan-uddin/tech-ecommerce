import fs from "node:fs";
import path from "node:path";
import { cache } from "react";
import research from "@/data/catalogue.json";
import extras from "@/data/arvex-extra.json";
// The store's own product records (price + stock managed in the store admin).
// Seeded once from the ERP by scripts/import-erp-snapshot.mjs — there is no live ERP sync.
import storeData from "@/data/store-products.json";

type StoreRow = { erpId: number; erpName: string; catalogId: number | null; price: number; stock: number; soldRecently: number };

export type Availability = "InStock" | "LowStock" | "OutOfStock";

export type Product = {
  slug: string;
  erpId: number;
  name: string;
  brand: string;
  model?: string;
  category: string;
  categorySlug: string;
  description: string;
  specs: Record<string, string>;
  features: string[];
  image: string | null;
  placeholderPhoto: boolean;
  price: number;
  stock: number;
  availability: Availability;
  soldRecently: number;
};

type Research = {
  id: number;
  brand?: string;
  model_number?: string;
  name: string;
  category: string;
  short_description?: string;
  key_specs?: Record<string, string>;
  features?: string[];
  confidence?: string;
};

type Extra = {
  arvexId: number;
  researchId?: number;
  name: string;
  brand: string;
  category: string;
  image?: string | null;
  placeholder?: boolean;
  short_description?: string;
  key_specs?: Record<string, string>;
};

export const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/["'’”]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 90);

/** Store-facing category names and order (Arvex: storage & accessories first). */
export const CATEGORY_LABELS: Record<string, string> = {
  "Hard Disk & Storage": "Hard Disks",
  "UPS & Power": "CCTV Power",
  "Cable & Connectors": "Baluns, Cable & Connectors",
  "CCTV Accessories": "Racks & Accessories",
  "Computer Accessories": "HDMI / KVM Extenders",
  "Wi-Fi Camera": "Wi-Fi Cameras",
  "IP Camera": "IP Cameras",
  "HD Analog Camera": "HD Cameras",
  "NVR": "NVR Recorders",
  "DVR / XVR": "DVR / XVR Recorders",
  "PoE Switch": "PoE Switches",
  "Access Control & Attendance": "Access Control",
};

const researchById = new Map<number, Research>(
  (research as unknown as Research[]).map((r) => [r.id, r])
);
const extraByErp = new Map<number, Extra>((extras as unknown as Extra[]).map((e) => [e.arvexId, e]));

const photos = (() => {
  const dir = path.join(process.cwd(), "public", "p");
  const map = new Map<string, string>();
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) map.set(f.replace(/\.[^.]+$/, ""), f);
  return map;
})();

/** Drop research/internal notes (e.g. "not given in the ERP") so only customer-facing sentences remain. */
const INTERNAL = /\b(ERP|not given|not specified|unclear|could not|unconfirmed|confirm with|likely|probably|exact (model|product line))\b/i;
function customerFacing(text: string) {
  return text
    .split(/(?<=[.!?])\s+/)
    .filter((s) => s && !INTERNAL.test(s))
    .join(" ");
}

function availability(stock: number): Availability {
  if (stock <= 0) return "OutOfStock";
  if (stock <= 3) return "LowStock";
  return "InStock";
}

/** One merged catalogue: store price/stock (admin-managed) + researched content + photos. Cached per request. */
export const getCatalog = cache(async (): Promise<Product[]> => {
  const rows = (storeData as unknown as { products: StoreRow[] }).products;
  const out: Product[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    const extra = extraByErp.get(r.erpId);
    const res = researchById.get(extra?.researchId ?? r.catalogId ?? -1);
    if (!res && !extra?.short_description) continue; // only products with clean, verified content
    const price = Number(r.price ?? 0);
    if (!price) continue;
    const name = extra?.name ?? res!.name;
    let slug = slugify(name);
    if (seen.has(slug)) slug = `${slug}-${r.erpId}`;
    seen.add(slug);
    const category = extra?.category ?? res!.category;
    const imgFile =
      extra?.image ?? (res ? photos.get(String(res.id)) ?? null : null);
    const stock = Math.max(0, Math.round(Number(r.stock ?? 0)));
    out.push({
      slug,
      erpId: r.erpId,
      name,
      brand: extra?.brand ?? res?.brand ?? "Generic",
      model: res?.model_number || undefined,
      category,
      categorySlug: slugify(CATEGORY_LABELS[category] ?? category),
      description: customerFacing(extra?.short_description ?? res?.short_description ?? ""),
      specs: Object.fromEntries(
        Object.entries(extra?.key_specs ?? res?.key_specs ?? {}).filter(([, v]) => v && !INTERNAL.test(String(v)))
      ),
      features: res?.features ?? [],
      image: imgFile ? `/p/${imgFile}` : null,
      placeholderPhoto: Boolean(extra?.placeholder),
      price,
      stock,
      availability: availability(stock),
      soldRecently: r.soldRecently,
    });
  }
  return out;
});

export async function getCategories() {
  const all = await getCatalog();
  const counts = new Map<string, { label: string; slug: string; count: number; inStock: number; image: string | null }>();
  for (const p of all) {
    const label = CATEGORY_LABELS[p.category] ?? p.category;
    const c = counts.get(p.categorySlug) ?? { label, slug: p.categorySlug, count: 0, inStock: 0, image: null };
    c.count++;
    if (p.availability !== "OutOfStock") c.inStock++;
    if (!c.image && p.image && !p.placeholderPhoto) c.image = p.image;
    if (!c.image && p.image) c.image = p.image;
    counts.set(p.categorySlug, c);
  }
  const order = Object.values(CATEGORY_LABELS);
  return [...counts.values()].sort(
    (a, b) => (order.indexOf(a.label) + 1 || 99) - (order.indexOf(b.label) + 1 || 99) || b.count - a.count
  );
}

/** In stock first, then best sellers, then price. */
export const sortForListing = (a: Product, b: Product) =>
  Number(a.availability === "OutOfStock") - Number(b.availability === "OutOfStock") ||
  b.soldRecently - a.soldRecently ||
  a.price - b.price;

export const taka = (n: number) => "৳" + Math.round(n).toLocaleString("en-IN");
