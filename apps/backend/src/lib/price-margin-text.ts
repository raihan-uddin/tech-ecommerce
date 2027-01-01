// What a price below the minimum margin is refused with (issue 2435). The admin imports this file to
// say it in both languages (admin/lib/sdk.ts), so no server code here.
export const belowMarginMessage = (names: string) =>
  `Not saved. Below cost plus your minimum margin: ${names}. Only the Owner can set such a price, with a reason: in the Price box on the product's page, or for a bulk price in the Bulk prices card. Price list: save it as Draft, then switch it on in the Margin card on its page.`;
export const NEEDS_COST_VIEW =
  "Not saved. Your role cannot see cost prices, so it cannot set a new or lower price for a product that has one. Ask the Owner or a manager.";

/** More than any real variant has in one place: each is compared with the others. */
export const MAX_PRICES = 50;
export const TOO_MANY_PRICES = `Nothing was saved. One variant can have at most ${MAX_PRICES} prices of its own, and at most ${MAX_PRICES} in one price list.`;
export const PRICE_TWICE =
  "Nothing was saved. One of these prices is in this save twice. Load the page again.";
export const PRICE_NOT_HERE =
  "Nothing was saved. One of these prices is not there any more, or belongs to something else. Load the page again.";

/** A price with a rule, changed on Medusa's page of a price list: that page leaves the rule out. */
export const RULED_PRICE =
  "Nothing was saved. You changed a price that is for one customer group or one region only. Such a price cannot be changed here, only removed. Load the page again to see the saved prices. To keep a price for one group, ask the Owner or our support.";

/** A bulk price with a rule: it stays as it is, the card has no place for it. */
export const RESTRICTED_PRICES =
  "Nothing was saved. At least one bulk price of this variant is for one customer group or one region only. Load the page again: the card then tells you what to do.";

/**
 * Two changes of one product's photos at the same moment (lib/product-photo-lock.ts). "Load the page
 * again": a save from the same page would write the photo list from before the other change.
 */
export const PHOTOS_BUSY_MESSAGE =
  "Nothing was saved: another change of this product's photos is still running. Load the page again in a moment, then make your change again.";

/** A photo of the save was deleted from the library meanwhile (lib/product-photo-lock.ts). */
export const PHOTO_DELETED_MESSAGE =
  "Nothing was saved: one of these photos was deleted from the media library. Load the page again, then choose another photo.";
/** A photo of the save is held by another save, an import or a delete (lib/product-photo-lock.ts). */
export const PHOTO_FILE_BUSY_MESSAGE =
  "Nothing was saved: one of these photos is being used in another save or an import, or is being deleted right now. Keep this page open and try again in a few minutes.";
/** A file that somebody deletes while a product is saved with it (lib/media.ts). */
export const FILE_BUSY_MESSAGE =
  "Nothing was deleted: a product is being saved with this file right now. Try again in a moment.";

/** Two saves of one promotion at the same moment (lib/record-version.ts). */
export const PROMOTION_BUSY_MESSAGE =
  "Another save of this promotion is still running. Try again in a moment.";
/** Somebody else changed the record since it was read (lib/record-version.ts). */
export const PROMOTION_CHANGED_MESSAGE =
  "This promotion changed while you were editing. Load it again, check and save again.";
export const PRICE_LIST_CHANGED_MESSAGE =
  "This price list changed while you were editing. Load it again, check and save again.";

/** Somebody else changed the product since it was read (lib/product-stale-write.ts). */
export const PRODUCT_CHANGED_MESSAGE =
  "This product changed while you were editing. Load it again, check and save again.";
