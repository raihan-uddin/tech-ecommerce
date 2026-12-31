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

/** The product's specifications and its model, warranty and key specs (issue 2316). */
export const SPECS = {
  title: "Specifications",
  help: "These values drive the category filters, the spec table on the product page and the builders.",
  noCategory: "Choose a category first to see its specifications.",
  noAttributes: "No specifications are set up for this product's category yet.",
  empty: "Empty",
  emptyCount: (empty: number, total: number) =>
    empty === 0 ? `All ${total} filled in.` : `${empty} of ${total} empty.`,
  type: {
    number: (unit: string | null) => (unit ? `Number, in ${unit}` : "Number"),
    boolean: "Yes or no",
    enum: "One from a list",
    enum_multi: "Several from a list",
    text: "Text",
  },
  choose: "Not set",
  yes: "Yes",
  no: "No",
  notInList: (value: string) => `${value} (not in the list)`,
  errors: {
    number: "Enter a number, such as 4 or 2.5.",
    rule: (hint: string) => `Must be ${hint}.`,
    notInList: (values: string[]) =>
      `${values.map((v) => `“${v}”`).join(", ")} ${values.length === 1 ? "is" : "are"} not in the list. Choose from the list.`,
    refused: "The shop refused this value. Check it against the list or the allowed numbers.",
    fix: "Fix the fields marked in red, then save.",
    refusedHiddenTitle: "Nothing was saved",
    refusedHidden: (label: string) =>
      `The shop refused the value already stored for “${label}”, a field this screen does not show. Correct it in the old admin, then save here again.`,
  },
  readOnlyField: "Your role cannot change this field.",
  door: {
    link: "Door fields: open in the old admin",
    help: "Locks, brackets, exit buttons and terminals: the Security builder needs these fields. Fill them in from the maker's datasheet for this exact model.",
  },
} as const;

export const DETAILS = {
  title: "Model, warranty and key specs",
  help: "Shown on the product page. Plain text. Anything you leave empty is not shown.",
  model: "Model number",
  mpn: "Maker's part number (MPN)",
  modelHelp:
    "The model number is printed on the page and used in the Google title. The part number is only sent to Google; leave it empty if you do not know it.",
  warranty: "Warranty (months)",
  warrantyHelp:
    "Whole months, such as 12 or 24. Empty = the page promises no warranty. Only write what the maker or the shop really gives.",
  features: "Key features",
  featuresHelp: (max: number) => `One feature per line, at most ${max} lines.`,
  specs: "Extra spec rows",
  specsHelp:
    "One row per line, written as “Name: value”, for example “Resolution: 4MP”. These rows come after the ones in the Specifications card; a row with the same name as one there is not shown twice.",
  needsPhoto: "No real photo yet",
  needsPhotoHelp:
    "On: the shop shows its “no photo” picture and keeps the product out of Google. After you upload a real photo, switch this off.",
  featured: "Show first in Featured on the home page",
  featuredHelp:
    "On: this product comes before the newest ones in the home page's Featured row. A product hidden from Google is not shown there.",
  needsEdit: "Your role cannot change this. Ask the Owner or a Manager.",
  errors: {
    too_long: (max: number) => `Too long: at most ${max} characters.`,
    html: "Plain text only: remove the HTML tags.",
    warranty: (max: number) => `Write whole months from 1 to ${max}, or leave it empty.`,
    too_many: (max: number) => `At most ${max} lines.`,
    line_too_long: (line: string, max: number) =>
      `“${line.slice(0, 40)}”: too long, at most ${max} characters.`,
    spec_name: (name: string, max: number) =>
      `“${name}”: write a name of up to ${max} characters before the colon, without < or >.`,
    spec_value: (name: string) => `“${name}”: write a value after the colon.`,
    check: "Check this value.",
  },
  safety: (words: string[]) =>
    `This text says: ${words.map((w) => `“${w}”`).join(", ")}. Never promise that a lock or bracket is for fire doors or gives a safe way out. Say what a lock does in a power cut in plain words, and only if the maker's sheet for this model says so. You can still save.`,
} as const;
