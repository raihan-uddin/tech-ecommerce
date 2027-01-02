import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";
import { updateProductsWorkflow } from "@medusajs/medusa/core-flows";
import { PHOTOS_BUSY_MESSAGE } from "./price-margin-text";
import { photosChange, withPhotoLock } from "./product-photo-lock";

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

export type AttachAction = "attached" | "unchanged" | "kept" | "missing" | "busy";
export type AttachRow = { external_id: string; product_id: string | null; action: AttachAction };

type Existing = {
  id: string;
  external_id: string | null;
  thumbnail: string | null;
  images: { url: string; rank?: number | null }[];
  metadata: Record<string, unknown> | null;
};

/**
 * `seo_noindex` set by the loader carries its reasons in `seo_noindex_auto` (`no_photo`,
 * `unchecked_copy`). Once photos are attached, `no_photo` no longer applies: the flag is cleared
 * when it was the only reason. A flag without `seo_noindex_auto` was set by staff: untouched.
 * An empty string removes a key (Medusa merges metadata).
 */
export function noindexAfterPhoto(meta: Record<string, unknown> | null): Record<string, unknown> {
  const auto = meta?.seo_noindex_auto;
  if (meta?.seo_noindex !== true || !Array.isArray(auto) || !auto.includes("no_photo")) return {};
  const rest = auto.filter((r) => r !== "no_photo");
  return rest.length ? { seo_noindex_auto: rest } : { seo_noindex: "", seo_noindex_auto: "" };
}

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
  const list = async (filter: { external_id: string[] } | { id: string }) =>
    (await products.listProducts(filter, {
      select: ["id", "external_id", "thumbnail", "metadata"],
      relations: ["images"],
    })) as unknown as Existing[];
  const found = await list({ external_id: entries.map((p) => p.external_id) });
  const byExternal = new Map(found.map((p) => [p.external_id, p]));

  /** What is to be done with `p`, and the update for "attached". */
  const plan = (entry: (typeof entries)[number], p: Existing) => {
    const staffImage = p.images.some((i) => !i.url.startsWith(ours));
    const staffThumb = !!p.thumbnail && !p.thumbnail.startsWith(ours);
    if (staffImage || staffThumb) return { action: "kept" as const };
    const sorted = [...entry.images].sort((a, b) => a.rank - b.rank);
    const images = sorted.map((i) => ({
      url: mediaUrl(mediaBase, i.url_key),
      metadata: { alt: i.alt },
    }));
    const thumbnail = mediaUrl(mediaBase, sorted[0]!.thumbnail_key);
    const current = [...p.images].sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0)).map((i) => i.url);
    const noindex = noindexAfterPhoto(p.metadata);
    const same =
      !Object.keys(noindex).length &&
      p.thumbnail === thumbnail &&
      current.length === images.length &&
      current.every((u, n) => u === images[n]!.url) &&
      p.metadata?.needs_photo !== true;
    if (same) return { action: "unchanged" as const };
    return {
      action: "attached" as const,
      update: { images, thumbnail, metadata: { needs_photo: false, ...noindex } },
    };
  };

  const rows: AttachRow[] = [];
  for (const entry of entries) {
    const p = byExternal.get(entry.external_id);
    if (!p) {
      rows.push({ external_id: entry.external_id, product_id: null, action: "missing" });
      continue;
    }
    let { action }: { action: AttachAction } = plan(entry, p);
    if (action === "attached" && !dryRun) {
      // The list was read before the products above were written: staff may have added a photo
      // since. So it is read again, and written, under the product's photo lock.
      action = await withPhotoLock(container, [p.id], async () => {
        const [now] = await list({ id: p.id });
        if (!now) return "missing";
        const { action, update } = plan(entry, now);
        if (update) {
          await photosChange(container, [p.id]);
          await updateProductsWorkflow(container).run({
            input: { selector: { id: p.id }, update },
          });
        }
        return action;
      }).catch((err: Error) => {
        // Only this product waits for the next run.
        if (err.message === PHOTOS_BUSY_MESSAGE) return "busy";
        throw err;
      });
    }
    rows.push({ external_id: entry.external_id, product_id: p.id, action });
  }
  const counts = { attached: 0, unchanged: 0, kept: 0, missing: 0, busy: 0 };
  for (const r of rows) counts[r.action]++;
  return { rows, counts };
}
