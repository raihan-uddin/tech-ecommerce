import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";
import {
  photosInShop,
  type FileProduct,
  type FileProducts,
  type ProductPhotos,
} from "./product-import-check";
import {
  hasDeletedPhoto,
  photosChange,
  photoUrls,
  putBack,
  withPhotoLock,
} from "./product-photo-lock";

/** Most products the notice names. */
const MAX_NAMES = 20;

/** Whether the photos in the file are these. What the file has no column for does not count. */
const samePhotos = ({ images, thumbnail }: FileProduct, photos: ProductPhotos) =>
  (images === undefined ||
    JSON.stringify(images.map((i) => i.url)) === JSON.stringify(photos.images)) &&
  (thumbnail === undefined || (thumbnail || null) === photos.thumbnail);

const leavePhotos = (product: FileProduct) => {
  delete product.images;
  delete product.thumbnail;
};

/**
 * Runs `write`, which saves the products of an import file, without losing a photo that somebody
 * added after the upload (issue 2489). Changes `file` first:
 * - A product whose photos in the file are those of the shop at the upload: its photos are left out.
 * - Any other is saved under its photo lock. Somebody else changed its photos after the upload, is
 *   saving them now, or deleted one of the file's photos: its photos are left out too, and it is
 *   in the answer. The rest of the product is imported.
 */
export async function withImportPhotos(
  container: MedusaContainer,
  file: FileProducts,
  write: () => Promise<void>,
): Promise<string[]> {
  const changed: FileProduct[] = [];
  for (const p of file.update) {
    if (p.images === undefined && p.thumbnail === undefined) continue;
    const before = file.photos?.[p.id!];
    if (before && samePhotos(p, before)) leavePhotos(p);
    else changed.push(p);
  }
  // In one order, and each waits only for a limited time: then it is skipped.
  changed.sort((a, b) => (a.id! < b.id! ? -1 : 1));
  const left: string[] = [];
  const ids: string[] = [];
  const leave = (p: FileProduct) => {
    leavePhotos(p);
    left.push(p.title || p.handle || p.id!);
  };
  /** Takes the locks from the `n`th product on, then writes: all are held until it is done. */
  const from = async (n: number): Promise<void> => {
    const p = changed[n];
    if (!p) {
      const moved = await photosChange(container, ids);
      try {
        return await write();
      } catch (err) {
        await putBack(container, moved);
        throw err;
      }
    }
    let locked = false;
    const urls = photoUrls(p);
    try {
      return await withPhotoLock(
        container,
        [p.id!],
        async () => {
          locked = true;
          const before = file.photos?.[p.id!];
          const now = (await photosInShop(container, [p])).get(p.id!);
          const others = !!before && JSON.stringify(now) !== JSON.stringify(before);
          if (others || (await hasDeletedPhoto(container, [p.id!], urls))) leave(p);
          else ids.push(p.id!);
          return from(n + 1);
        },
        urls,
      );
    } catch (err) {
      if (locked) throw err;
      leave(p);
      return from(n + 1);
    }
  };
  await from(0);
  return left;
}

/** Under the bell in the admin, next to Medusa's own notice. That one has no language either. */
export async function notifyPhotosLeft(container: MedusaContainer, products: string[]) {
  const n = products.length;
  if (!n) return;
  const names = products.slice(0, MAX_NAMES).join(", ");
  const more = n - MAX_NAMES;
  await container.resolve(Modules.NOTIFICATION).createNotifications({
    to: "",
    channel: "feed",
    template: "admin-ui",
    data: {
      title: "Product import: photos not changed / প্রোডাক্ট ইমপোর্ট: ছবি বদলানো হয়নি",
      description: [
        `Somebody else changed the photos of ${n} product(s) after you uploaded the file, or deleted one. Their photos stay as they are, everything else was imported. Check their photos: ${names}${more > 0 ? ` and ${more} more` : ""}`,
        `আপনি ফাইলটি আপলোড করার পরে অন্য কেউ ${n}টি পণ্যের ছবি বদলেছেন বা একটি ছবি মুছে ফেলেছেন। সেগুলোর ছবি আগের মতোই আছে, বাকি সব ইমপোর্ট হয়েছে। এই পণ্যগুলোর ছবি দেখে নিন: ${names}${more > 0 ? ` এবং আরও ${more}টি` : ""}`,
      ].join("\n"),
    },
  });
}
