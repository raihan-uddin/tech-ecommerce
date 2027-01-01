import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";
import {
  photosInShop,
  type FileProduct,
  type FileProducts,
  type ProductPhotos,
} from "./product-import-check";
import {
  deletedFiles,
  newUploads,
  photosChange,
  photoUrls,
  putBack,
  withFileLock,
  withPhotoLock,
} from "./product-photo-lock";

/** Most products the notice names. */
const MAX_NAMES = 20;

/** Whether the photos in the file are these. What the file has no column for does not count. */
const samePhotos = ({ images, thumbnail }: FileProduct, photos: ProductPhotos) =>
  (images === undefined ||
    JSON.stringify(images.map((i) => i.url)) === JSON.stringify(photos.images)) &&
  (thumbnail === undefined || (thumbnail || null) === photos.thumbnail);

/** A product of the file whose photos were not saved. */
type PhotosLeft = { name: string; isNew: boolean };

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
 * - A new product with a photo that was deleted after the upload, or is being deleted: the same.
 */
export async function withImportPhotos(
  container: MedusaContainer,
  file: FileProducts,
  write: () => Promise<void>,
): Promise<PhotosLeft[]> {
  const before = (p: FileProduct) => file.photos?.[p.id!];
  /** The library files that `p` gets and did not have (`newUploads`). */
  const filesOf = (p: FileProduct, had = before(p)) =>
    newUploads(photoUrls(p), had && [...had.images, had.thumbnail ?? ""]);

  const changed: FileProduct[] = [];
  for (const p of file.update) {
    if (p.images === undefined && p.thumbnail === undefined) continue;
    const had = before(p);
    if (had && samePhotos(p, had)) leavePhotos(p);
    else changed.push(p);
  }
  changed.sort((a, b) => (a.id! < b.id! ? -1 : 1));
  // Each file once: products of one import often share a photo.
  const files = new Map([...file.create, ...changed].flatMap((p) => [...filesOf(p)]));
  const busyFiles = new Set<string>();
  const busyProducts = new Set<string>();
  const left: PhotosLeft[] = [];
  const leave = (p: FileProduct) => {
    leavePhotos(p);
    left.push({ name: p.title || p.handle || p.id!, isNew: !p.id });
  };

  const save = async () => {
    for (const key of busyFiles) files.delete(key);
    const gone = await deletedFiles(container, files);
    const usable = (keys: Map<string, string>) =>
      [...keys.keys()].every((key) => !busyFiles.has(key) && !gone.has(key));
    for (const p of file.create) if (!usable(filesOf(p))) leave(p);
    const shop = await photosInShop(container, changed);
    const ids: string[] = [];
    for (const p of changed) {
      const now = shop.get(p.id!);
      const had = before(p);
      const others = !!had && JSON.stringify(now) !== JSON.stringify(had);
      if (others || busyProducts.has(p.id!) || !usable(filesOf(p, now))) leave(p);
      else ids.push(p.id!);
    }
    const moved = await photosChange(container, ids);
    try {
      await write();
    } catch (err) {
      await putBack(container, moved);
      throw err;
    }
  };

  // All locks are held until everything is written: the files first, then the products, as every
  // save takes them, each in one order. Each wait has a limit, so one that is busy stops nothing.
  const locks = [
    ...[...files.keys()].sort().map((key) => ({
      under: (job: () => Promise<void>) => withFileLock(container, [key], job),
      busy: () => busyFiles.add(key),
    })),
    ...changed.map(({ id }) => ({
      under: (job: () => Promise<void>) => withPhotoLock(container, [id!], job),
      busy: () => busyProducts.add(id!),
    })),
  ];
  const from = async (n: number): Promise<void> => {
    const lock = locks[n];
    if (!lock) return save();
    let locked = false;
    try {
      await lock.under(() => {
        locked = true;
        return from(n + 1);
      });
    } catch (err) {
      if (locked) throw err;
      lock.busy();
      await from(n + 1);
    }
  };
  await from(0);
  return left;
}

/** Under the bell in the admin, next to Medusa's own notice. That one has no language either. */
export async function notifyPhotosLeft(container: MedusaContainer, products: PhotosLeft[]) {
  const n = products.length;
  if (!n) return;
  const named = products.slice(0, MAX_NAMES);
  const names = named.map((p) => p.name).join(", ");
  const made = named.some((p) => p.isNew);
  const more = n - MAX_NAMES;
  await container.resolve(Modules.NOTIFICATION).createNotifications({
    to: "",
    channel: "feed",
    template: "admin-ui",
    data: {
      title: "Product import: photos not changed / প্রোডাক্ট ইমপোর্ট: ছবি বদলানো হয়নি",
      description: [
        `The photos of ${n} product(s) were not changed. Somebody changed or was saving these photos after the file was uploaded, or a photo in the file is no longer in the Media library. Everything else in the file was imported.${made ? " If one of these products is new, it was made without photos." : ""} Check the photos of these products, and correct them on the product's page if needed.`,
        `${n}টি পণ্যের ছবি বদলানো হয়নি। ফাইলটি আপলোড করার পরে কেউ এই ছবিগুলো বদলেছেন বা সেভ করছিলেন, অথবা ফাইলের কোনো ছবি মিডিয়া লাইব্রেরিতে আর নেই। ফাইলের বাকি সব ইমপোর্ট হয়েছে।${made ? " এর মধ্যে কোনো পণ্য নতুন হলে সেটি ছবি ছাড়া তৈরি হয়েছে।" : ""} এই পণ্যগুলোর ছবি দেখে নিন, দরকার হলে পণ্যের পেজে ঠিক করুন।`,
        // Once, for both.
        `Products / পণ্য: ${names}${more > 0 ? ` and ${more} more / এবং আরও ${more}টি` : ""}`,
      ].join("\n"),
    },
  });
}
