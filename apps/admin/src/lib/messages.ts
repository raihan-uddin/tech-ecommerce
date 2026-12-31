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

/** Stock on the product screen (issue 2317). */
export const STOCK = {
  title: "Stock",
  canBeSold: "Can be sold",
  // 0 places: a kit whose parts lie at different locations.
  total: (units: number, places: number) =>
    places ? `${units} in ${places} ${places === 1 ? "location" : "locations"}` : `${units}`,
  open: "Stock per location",
  panelTitle: "Stock per location",
  state: { in: "In stock", low: "Low", out: "Out" },
  stateLabel: "In the shop",
  location: "Location",
  onHand: "On hand",
  reserved: "Reserved",
  reservedHelp: "for orders not packed yet",
  notStocked: "–",
  notSold: "Not sold in the shop",
  notSoldHelp: "Stock here does not count for the shop.",
  onHandAt: (place: string) => `On hand at ${place}`,
  quantityError: "Enter a whole number from 0 to 1,000,000.",
  changed: {
    title: "The stock changed meanwhile",
    body: "Someone packed or changed it just now. The new number is shown; check yours and save again.",
  },
  unread: {
    title: "The stock of this product could not be loaded",
    body: "The stock list did not find it by its name. Try again, or check it in the old admin.",
  },
  notCounted: "Stock is not counted: customers can order any number.",
  notCountedFor: (sku: string) => `${sku}: stock is not counted: customers can order any number.`,
  countOn: "Count stock",
  countOnTitle: (what: string | null) => `Count the stock of ${what ?? "this product"}?`,
  countOnBody: (what: string | null) => [
    `From now on the shop counts the units of ${what ?? "this product"}.`,
    "Customers can buy only as many as there are at the locations the shop sells from.",
    "Until you enter a number, the shop shows it as out of stock.",
  ],
  countOnConfirm: "Count stock",
  cancel: "Go back",
  noLocation: "Not counted at any location yet.",
  startAt: "Start counting at",
  startQuantity: "Units on the shelf",
  start: "Start counting",
  chooseLocation: "Choose a location",
  noRightToStart: "Your role cannot add stock at a location.",
  kit: "A kit or bundle: its stock comes from its parts. Change the stock of the parts.",
  noItem: "This product has no stock item yet. Set it up in the old admin.",
  variant: (sku: string | null) => sku ?? "Variant without SKU",
} as const;

export const NO_PERMISSIONS = {
  title: "No permissions yet",
  description: "Your role has no rights in this app yet. Ask the Owner.",
} as const;
