import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";
import { updateProductsWorkflow } from "@medusajs/medusa/core-flows";

/**
 * Product photos from the media pipeline (#64, #65): `media-manifest.json` (packages/
 * catalogue-import, `media build`) lists each product's images as R2 object keys. This attaches
 * them as the product's `images` (in rank order, alt text in the image metadata) and `thumbnail`.
 *
 * Idempotent, and it never overwrites staff work: an image is ours when its URL is under
 * `<media base>/products/` (the pipeline's key prefix; staff uploads through Medusa get other
 * keys). A product that has any other image is left alone and reported as `kept`.
 */
export type ManifestImage = { rank: number; alt: string; url_key: string; thumbnail_key: string };
export type MediaManifest = {
  products: { external_id: string; handle: string; images: ManifestImage[] }[];
};

export type AttachAction = "attached" | "unchanged" | "kept" | "missing";
export type AttachRow = { external_id: string; product_id: string | null; action: AttachAction };

type Existing = {
  id: string;
  external_id: string | null;
  thumbnail: string | null;
  images: { url: string; rank?: number | null }[];
  metadata: Record<string, unknown> | null;
};

export function mediaUrl(base: string, key: string) {
  return `${base.replace(/\/+$/, "")}/${key.replace(/^\/+/, "")}`;
}

export async function attachManifestImages(
  container: MedusaContainer,
  manifest: MediaManifest,
  mediaBase: string,
  { dryRun = false }: { dryRun?: boolean } = {},
): Promise<{ rows: AttachRow[]; counts: Record<AttachAction, number> }> {
  const ours = mediaUrl(mediaBase, "products/");
  const products = container.resolve(Modules.PRODUCT);
  const entries = manifest.products.filter((p) => p.images.length);
  const found = (await products.listProducts(
    { external_id: entries.map((p) => p.external_id) },
    { select: ["id", "external_id", "thumbnail", "metadata"], relations: ["images"] },
  )) as unknown as Existing[];
  const byExternal = new Map(found.map((p) => [p.external_id, p]));

  const rows: AttachRow[] = [];
  const updates: {
    id: string;
    images: { url: string; metadata: { alt: string } }[];
    thumbnail: string;
    metadata: Record<string, unknown>;
  }[] = [];
  for (const entry of entries) {
    const p = byExternal.get(entry.external_id);
    if (!p) {
      rows.push({ external_id: entry.external_id, product_id: null, action: "missing" });
      continue;
    }
    const staffImage = p.images.some((i) => !i.url.startsWith(ours));
    const staffThumb = !!p.thumbnail && !p.thumbnail.startsWith(ours);
    if (staffImage || staffThumb) {
      rows.push({ external_id: entry.external_id, product_id: p.id, action: "kept" });
      continue;
    }
    const sorted = [...entry.images].sort((a, b) => a.rank - b.rank);
    const images = sorted.map((i) => ({
      url: mediaUrl(mediaBase, i.url_key),
      metadata: { alt: i.alt },
    }));
    const thumbnail = mediaUrl(mediaBase, sorted[0]!.thumbnail_key);
    const current = [...p.images].sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0)).map((i) => i.url);
    const same =
      p.thumbnail === thumbnail &&
      current.length === images.length &&
      current.every((u, n) => u === images[n]!.url) &&
      p.metadata?.needs_photo !== true;
    if (same) {
      rows.push({ external_id: entry.external_id, product_id: p.id, action: "unchanged" });
      continue;
    }
    rows.push({ external_id: entry.external_id, product_id: p.id, action: "attached" });
    updates.push({ id: p.id, images, thumbnail, metadata: { needs_photo: false } });
  }
  if (!dryRun) {
    for (const u of updates) {
      const { id, ...update } = u;
      await updateProductsWorkflow(container).run({ input: { selector: { id }, update } });
    }
  }
  const counts = { attached: 0, unchanged: 0, kept: 0, missing: 0 };
  for (const r of rows) counts[r.action]++;
  return { rows, counts };
}
