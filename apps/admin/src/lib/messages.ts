/** Fixed sign-in sentences. The shop API's own text is never shown: it can say whether the email exists. */
export const SIGN_IN_ERRORS = {
  missing: "Enter an email and a password.",
  refused: "This request was not accepted. Reload the page, or update your browser.",
  credentials: "Email or password is wrong.",
  rate: "Too many attempts. Wait and try again.",
  incomplete:
    "Sign-in did not finish. Use the current admin if this account asks for a second step.",
  unavailable: "The shop API did not answer. Try again.",
  expired: "Your session has ended. Sign in again.",
} as const;

/**
 * The shared screen states (issue 2310). The API's own message is never shown: it can name the
 * role's rights or other internals.
 */
export const SCREEN_STATES = {
  loading: "Loading…",
  forbidden: {
    title: "Your role does not allow this",
    body: "Ask the Owner if you need it for your work.",
  },
  conflict: {
    title: "Changed meanwhile, check and save again",
    body: "Someone changed this after you opened it. Load it again, check, then save.",
    action: "Load again",
  },
  unavailable: {
    title: "The shop's server does not answer",
    body: "Nothing was lost. Try again in a moment.",
    action: "Retry",
  },
  error: {
    title: "Something went wrong",
    body: "This could not be loaded. Try again; if it keeps happening, tell our support.",
    action: "Retry",
  },
  // The page is leaving for the sign-in page.
  session: { title: "Your session has ended", body: "Opening the sign-in page…" },
} as const;

export type SignInError = keyof typeof SIGN_IN_ERRORS;

const KNOWN = new Set<string>(Object.values(SIGN_IN_ERRORS));

export function signInError(code: string | undefined): string | null {
  if (!code || !(code in SIGN_IN_ERRORS)) return null;
  return SIGN_IN_ERRORS[code as SignInError];
}

/** Only a sentence this app wrote is shown. Anything else is treated as unavailable. */
export function knownError(value: unknown): string {
  if (typeof value === "string" && KNOWN.has(value)) return value;
  return SIGN_IN_ERRORS.unavailable;
}

/** The product screen (issue 2313). */
export const PRODUCT = {
  pageTitle: "Product",
  preview: "Preview",
  oldAdmin: "Open in the old admin",
  newTab: " (opens in a new tab)",
  back: "Back to products",
  notFound: {
    title: "Product not found",
    description: "It may have been deleted, or the link is not right.",
  },
  readOnly: "Your role can see this product but not change it.",
  close: "Close",
  save: "Save",
  saving: "Saving…",
  saved: "Saved",
  skus: "SKU",
  noSku: "No SKU yet",
  noPhoto: "No photo yet",
  photoAlt: (name: string) => `Photo of ${name}`,
  tooLong: (max: number) => `Too long: at most ${max} characters.`,
  count: (count: number, max: number) => `${count} / ${max}`,
  basics: {
    title: "Basics",
    name: "Name",
    nameRequired: "Enter a name.",
    description: "Description",
    descriptionHelp: "Plain text, shown on the product page.",
    handle: "Page address",
    handleHelp: "The last part of the product page's web address.",
    handleRequired: "Enter an address.",
    handleChanged: (old: string) => `The old address /${old} will lead to the new one.`,
  },
  status: {
    title: "Status",
    published: "Published",
    publishedHelp: "Customers can see and buy it.",
    draft: "Draft",
    draftHelp: "Hidden from the shop; texts, stock and history stay.",
    confirmTitle: "Publish with something missing?",
    confirmBody: "Customers will see this product, but it has:",
    unknownGaps:
      "Could not check what is missing (price, category, stock count). Check them before you publish.",
    confirm: "Publish anyway",
    cancel: "Go back",
    gaps: {
      no_price: "No price",
      no_category: "No category",
      stock_not_counted: "Stock not counted (Managed inventory is off)",
      needs_photo: "No photo, or the photo is marked for replacing",
    },
  },
  brand: {
    title: "Brand",
    search: "Search brands",
    none: "No brand",
    noMatch: "No brand matches.",
    more: "Only the first ones are shown: type to narrow.",
  },
  categories: {
    title: "Categories",
    help: "A product can be in several categories.",
    search: "Search categories",
    noMatch: "No category matches.",
    none: "In no category yet.",
    chosen: (n: number) => (n === 1 ? "1 chosen" : `${n} chosen`),
  },
} as const;

export const NO_PERMISSIONS = {
  title: "No permissions yet",
  description: "Your role has no rights in this app yet. Ask the Owner.",
} as const;

// --- Add a new product (issue 2318) ---
export const NEW_PRODUCT = {
  pageTitle: "New product",
  add: "Add product",
  back: "Back to products",
  intro:
    "It is saved as a draft: customers do not see it until you publish it. Photos and specifications come next.",
  details: "Product details",
  name: "Name",
  nameHelp: "As customers will see it, with the model, for example “Dome Camera 4MP IR”.",
  nameRequired: "Enter a name.",
  sku: "SKU",
  skuHelp: "Your own code for this product. One product only: never use an old SKU again.",
  skuRequired: "Enter the SKU.",
  skuTaken: "Another product already has this SKU. Use a different one.",
  brand: "Brand",
  noBrand: "No brand",
  category: "Category",
  categoryHelp: "Where customers find it in the shop. You can add more categories later.",
  categoryRequired: "Choose a category.",
  choose: "Choose…",
  priceTitle: "Price",
  priceKind: "How customers see the price",
  withPrice: "Price",
  withPriceHelp: "Customers see this price and can order.",
  callForPrice: "Call for price",
  callForPriceHelp: "No price is shown; customers call or ask for a quote.",
  price: "Cash price (Tk)",
  priceHelp: "Whole taka, no decimals.",
  priceRequired: "Enter the price.",
  priceNotWhole: "Enter a whole number of taka above 0, without commas.",
  priceTooHigh: (max: string) => `The price can be at most ${max} taka.`,
  description: "Description (optional)",
  create: "Create as draft",
  creating: "Creating…",
  cancel: "Cancel",
  noCategories: "There are no categories yet. Make them in the current admin first.",
  noChannel: {
    title: "The shop has no sales channel",
    body: "The product was not created. Tell our support.",
  },
  refused: {
    title: "The shop did not accept this product",
    body: "Nothing was created. The page address made from the name, or the brand, may not be accepted: check them and try again.",
  },
  unfinished: {
    title: "Finish this product",
    body: "The draft was created, but call for price is not switched on yet.",
    noVariant:
      "The draft was created, but call for price could not be switched on here. Open the product to finish it.",
    retry: "Try again",
    open: "Open the product",
  },
  nextSteps: {
    title: "Next steps",
    intro: "The draft is saved. To put it on sale:",
    photos: "Add photos",
    publish: "Check and publish",
    publishHelp: "Publishing names anything still missing before it goes live.",
  },
} as const;
