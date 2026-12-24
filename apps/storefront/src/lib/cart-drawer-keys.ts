/**
 * Every "cart" message key CartDrawerHost and its children read, so the locale layout sends these
 * and not the whole cart namespace to the browser. test/cart-drawer-keys.test.ts reads the
 * components and fails when one of their keys is missing here (issue 1716).
 */
export const CART_DRAWER_KEYS = [
  "added",
  "addedToast",
  "checkoutShort",
  "close",
  "continue",
  "decrease",
  "drawerNote",
  "drawerTitle",
  "emptyTitle",
  "error",
  "freeDeliveryProgress",
  "freeDeliveryRemaining",
  "freeDeliveryUnlocked",
  "increase",
  "metreUnit",
  "packagePart",
  "packageQty",
  "quantity",
  "quantityOf",
  "removeItem",
  "stock",
  "subtotal",
  "undo",
  "viewCart",
] as const;
