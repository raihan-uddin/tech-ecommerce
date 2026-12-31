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

export const NO_PERMISSIONS = {
  title: "No permissions yet",
  description: "Your role has no rights in this app yet. Ask the Owner.",
} as const;

/** Catalogue → Products, the list (issue 382, A04). */
export const PRODUCTS = {
  title: "Products",
  summary: (count: string, needContent: string) =>
    `${count} products · ${needContent} need unique content`,
  tabsLabel: "Show products",
  tabs: {
    all: "All",
    published: "Active",
    draft: "Draft",
    low_stock: "Low stock",
    out_of_stock: "Out of stock",
    missing_seo: "Missing SEO",
  },
  filters: {
    label: "Filter products",
    search: "Search",
    searchHelp: "Name, SKU or web address",
    searchPlaceholder: "Search products",
    brand: "Brand",
    brandPlaceholder: "All brands",
    category: "Category",
    categoryAll: "All categories",
    subcats: "Include sub-categories",
    stock: "Stock",
    stockAll: "Any stock",
    stockOptions: { low: "Low stock", out: "Out of stock", not_counted: "Not counted" },
    noPrice: "No price only",
    clear: "Clear filters",
  },
  columns: {
    product: "Product",
    sku: "SKU",
    brand: "Brand",
    price: "Cash price",
    stock: "Stock (all showrooms)",
    content: "Content",
    status: "Status",
  },
  price: {
    from: (amount: string) => `From ${amount}`,
    call: "Call for price",
    none: "No price",
  },
  stock: {
    notCounted: "Not counted",
    notSold: (name: string, units: string) => `${name} ${units} (not for sale)`,
  },
  content: { unique: "Unique", distributor_copy: "Distributor copy", missing: "No text" },
  status: {
    active: "Active",
    draft: "Draft",
    low: "Low stock",
    out: "Out of stock",
    other: "Hidden",
  },
  noPhoto: "No photo",
  empty: {
    title: "No products yet",
    description: "Products appear here once they are added or imported.",
  },
  noMatch: {
    title: "No products match these filters",
    description: "Change the search or the filters, or clear them.",
  },
  paging: {
    label: "Pages",
    previous: "Previous page",
    next: "Next page",
    page: "Page",
    showing: (from: string, to: string, total: string) => `${from}–${to} of ${total}`,
  },
} as const;
