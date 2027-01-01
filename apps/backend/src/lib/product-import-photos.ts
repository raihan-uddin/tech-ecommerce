import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";
import { usageKey } from "./media-places";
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
  changed.sort((a, b) => (a.id! < b.id! ? -1 : 1));
  // Each file once: products of one import often share a photo, and would wait for each other.
  const files = new Map(changed.flatMap(photoUrls).map((url) => [usageKey(url), url]));
  const keys = [...files.keys()].sort();
  const busy = new Set<string>();
  const left: string[] = [];
  const ids: string[] = [];
  const leave = (p: FileProduct) => {
    leavePhotos(p);
    left.push(p.title || p.handle || p.id!);
  };
  const save = async () => {
    const moved = await photosChange(container, ids);
    try {
      await write();
    } catch (err) {
      await putBack(container, moved);
      throw err;
    }
  };
  /** Runs `next` under these locks, or without them, after `skip`, when they stay taken. */
  const under = async (
    productIds: string[],
    urls: string[],
    next: () => Promise<void>,
    skip: () => Promise<void>,
  ) => {
    let locked = false;
    try {
      await withPhotoLock(
        container,
        productIds,
        () => {
          locked = true;
          return next();
        },
        urls,
      );
    } catch (err) {
      if (locked) throw err;
      await skip();
    }
  };
  // All locks are held until everything is written: the files first, then the products, as every
  // save takes them, each in one order. Each wait has a limit, so one busy product stops nothing.
  const fromProduct = async (n: number): Promise<void> => {
    const p = changed[n];
    if (!p) return save();
    const urls = photoUrls(p);
    const skip = () => {
      leave(p);
      return fromProduct(n + 1);
    };
    if (urls.some((url) => busy.has(usageKey(url)))) return skip();
    const next = async () => {
      const before = file.photos?.[p.id!];
      const now = (await photosInShop(container, [p])).get(p.id!);
      const others = !!before && JSON.stringify(now) !== JSON.stringify(before);
      if (others || (await hasDeletedPhoto(container, [p.id!], urls))) leave(p);
      else ids.push(p.id!);
      return fromProduct(n + 1);
    };
    return under([p.id!], [], next, skip);
  };
  const fromFile = async (n: number): Promise<void> => {
    const key = keys[n];
    if (key === undefined) return fromProduct(0);
    const next = () => fromFile(n + 1);
    return under([], [files.get(key)!], next, () => {
      busy.add(key);
      return next();
    });
  };
  await fromFile(0);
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
        `The photos of ${n} product(s) were not changed. Somebody changed or was saving these photos after the file was uploaded, or a photo in the file is no longer in the Media library. Everything else in the file was imported. Check the photos of these products, and correct them on the product's page if needed: ${names}${more > 0 ? ` and ${more} more` : ""}`,
        `${n}টি পণ্যের ছবি বদলানো হয়নি। ফাইলটি আপলোড করার পরে কেউ এই ছবিগুলো বদলেছেন বা সেভ করছিলেন, অথবা ফাইলের কোনো ছবি মিডিয়া লাইব্রেরিতে আর নেই। ফাইলের বাকি সব ইমপোর্ট হয়েছে। এই পণ্যগুলোর ছবি দেখে নিন, দরকার হলে পণ্যের পেজে ঠিক করুন: ${names}${more > 0 ? ` এবং আরও ${more}টি` : ""}`,
      ].join("\n"),
    },
  });
}
