// What a save of a product is refused with. The admin imports this file to say it in both languages
// (admin/lib/sdk.ts), so no server code here.

/** Somebody else changed the product since it was read (lib/product-stale-write.ts). */
export const PRODUCT_CHANGED_MESSAGE =
  "This product changed while you were editing. Load it again, check and save again.";

/** Two changes of one product's photos at the same moment (lib/product-photo-lock.ts). */
export const PHOTOS_BUSY_MESSAGE =
  "Another change of this product's photos is still running. Try again in a moment.";
