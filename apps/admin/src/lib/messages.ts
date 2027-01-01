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
    title: "Someone else changed this meanwhile",
    body: "Nothing was saved. Load again shows their change, but what you typed here is then lost: copy it first if you need it.",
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

/** The sign-in page (issue 2369). */
export const LOGIN = {
  title: "Sign in",
  help: "Use the email your staff invite was sent to. Forgot your password? Ask the shop owner.",
} as const;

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
  leave: "You have changes that are not saved. Leave this page and lose them?",
  saveError: {
    title: "Not saved",
    body: "The shop did not take this. What you typed is kept: check it and save again; if it keeps happening, tell our support.",
  },
  basics: {
    title: "Basics",
    name: "Name",
    nameRequired: "Enter a name.",
    description: "Description",
    descriptionHelp: "Plain text, shown on the product page.",
    handle: "Page address",
    handleHelp: "The last part of the product page's web address, for example dome-camera-4mp.",
    handleRequired: "Enter an address.",
    handleRefused:
      "This address cannot be used. Use small letters, numbers and dashes (for example dome-camera-4mp), one that no other product has.",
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
    placeholder: "No brand · type to find one",
    noMatch: "No brand matches.",
    loadError: "The brands could not be read. Try again in a moment.",
    more: "Only the first ones are shown: type to narrow.",
  },
  categories: {
    title: "Categories",
    help: "A product can be in several categories.",
    search: "Search categories",
    placeholder: "Type to find a category",
    addMore: "Add another",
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
  already: {
    title: "Already in the shop?",
    help: "These products have a similar name or SKU. Open one to check it is not the same product.",
    newTab: "(opens in a new tab)",
  },
  nextSteps: {
    title: "Next steps",
    intro: "The draft is saved. To put it on sale:",
    photos: "Add photos",
    publish: "Check and publish",
    publishHelp: "Publishing names anything still missing before it goes live.",
  },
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
  featuresHelp: (max: number) => `One feature per row, at most ${max}. Enter adds the next row.`,
  specs: "Extra spec rows",
  specsHelp:
    "A name and its value, for example Resolution and 4MP. These rows come after the ones in the Specifications card; a row with the same name as one there is not shown twice.",
  rows: {
    name: (n: number) => `Spec row ${n} name`,
    value: (n: number) => `Spec row ${n} value`,
    remove: (n: number) => `Remove spec row ${n}`,
    namePlaceholder: "Name",
    valuePlaceholder: "Value",
    add: "Add row",
    none: "No extra rows.",
  },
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
    too_many: (max: number) => `At most ${max} rows.`,
    line_too_long: (line: string, max: number) =>
      `“${line.slice(0, 40)}”: too long, at most ${max} characters.`,
    spec_name: (name: string, max: number) =>
      `“${name}”: write a name of up to ${max} characters, without a colon, < or > (for example Ratio 16-9).`,
    spec_value: (name: string) => `“${name}”: write its value.`,
    spec_no_name: (value: string) => `A row has the value “${value}” but no name: write its name.`,
    spec_duplicate: (name: string) => `Two rows are named “${name}”: give each its own name.`,
    check: "Check this value.",
  },
  safety: (words: string[]) =>
    `This text says: ${words.map((w) => `“${w}”`).join(", ")}. Never promise that a lock or bracket is for fire doors or gives a safe way out. Say what a lock does in a power cut in plain words, and only if the maker's sheet for this model says so. You can still save.`,
} as const;

// --- Prices on the product screen (issue 2314) ---

/** The price tiles of the product screen's Basics card (issue 2314). Amounts come formatted. */
export const PRICES = {
  label: "Prices",
  variant: (title: string, sku: string | null) => (sku ? `${title} · ${sku}` : title),
  untitled: "Variant",
  noVariants: "This product has no variants yet, so it has no price.",
  cash: "Cash price",
  card: "Card price",
  cost: "Cost",
  costMargin: "Cost · margin",
  costMarginHelp: "What the shop pays for one, and the share of the cash price that is left.",
  margin: (pct: number) => `margin ${pct}%`,
  none: "Not set",
  callForPrice: "Call for price",
  change: "Change",
  changeLabel: (tile: string, variant: string | null) =>
    variant ? `Change ${tile.toLowerCase()} of ${variant}` : `Change ${tile.toLowerCase()}`,
  cancel: "Cancel",
  save: "Save",
  saving: "Saving…",
  saved: "Saved",
  loading: "Loading prices…",
  loadError: "The prices could not be loaded.",
  retry: "Retry",
  readOnly: "Your role can see prices but not change them.",
  noPrice: "This product has no price: customers cannot buy it",
  newPrice: "New cash price (whole taka)",
  priceHelp: "What customers pay. Whole taka, for example 18,500.",
  priceInvalid: "Enter a whole number of taka above 0, at most 10,00,00,000.",
  region: (region: string, shop: string | null) =>
    shop === null
      ? `This product also has a “Price Bangladesh” of ${region}, which customers pay instead of the price here.`
      : `This product also has a “Price Bangladesh” of ${region}, which customers pay instead of the shop price ${shop}.`,
  removeRegion: "Remove “Price Bangladesh” when I save (recommended)",
  cardField: "Card price (whole taka)",
  cardHelp: "Empty means no card price.",
  cardLimits: (min: string, max: string) => `Between ${min} and ${max}.`,
  cardNeedsCash: "A card price needs a cash price first.",
  cardInvalid: (min: string, max: string) =>
    `Enter whole taka between ${min} and ${max}, or leave it empty.`,
  // The card price saved with a new cash price (issue 2355, owner 1 Jan 2027).
  cardFix: {
    note: (card: string, min: string, max: string) =>
      `The card price ${card} does not fit the new price: a card price lies between ${min} and ${max}. Change it here, and both are saved together.`,
    label: "New card price (whole taka)",
    invalid: (min: string, max: string) =>
      `Enter whole taka between ${min} and ${max}, or remove the card price.`,
    remove: "Remove the card price instead",
    removed: "Removed when you save",
    refused:
      "The shop refused the card price with this price. Load the prices again, check both, and save.",
  },
  costField: "Cost (whole taka)",
  costHelp: "What the shop paid for one. Only roles that may see costs see it.",
  costInvalid: "Enter a whole number of taka, 0 or more.",
  tooLow: {
    title: "Price is too low",
    body: (pct: number, lowest: string) =>
      `It is below cost plus the minimum margin (${pct}%). The lowest price that keeps it is ${lowest}.`,
    confirm: "Save anyway",
    back: "Go back",
  },
  cfp: {
    help: "The shop shows “Call for price” instead of a price.",
    onTitle: "Switch on call for price?",
    onBody: (cash: string | null) =>
      cash
        ? `The cash price ${cash} is deleted, and so is the card price. Customers see “Call for price” and cannot buy online.`
        : "Customers see “Call for price” and cannot buy online. The card price is deleted.",
    onConfirm: "Switch on",
    offTitle: "Switch off call for price",
    offBody: "Enter the new cash price to switch it off.",
    offConfirm: "Save price",
  },
  saveError: {
    title: "Not saved",
    body: "What you typed is kept. Try again; if it keeps happening, tell our support.",
  },
} as const;

/** The product screen's Sale card and the sale line on the cash tile (issue 2390). */
export const SALE = {
  title: "Sale",
  titleOf: (variant: string) => `Sale · ${variant}`,
  help: "A lower price for a time. The shop shows the normal price struck through. If a campaign is cheaper, customers get the lower price; sales never add up.",
  none: "Not on sale.",
  now: (amount: string, was: string, until: string) => `${amount} now, was ${was} until ${until}`,
  nowOpenEnded: (amount: string, was: string) => `${amount} now, was ${was}`,
  upcoming: (amount: string, from: string, until: string | null) =>
    until ? `${amount} from ${from} until ${until}` : `${amount} from ${from}`,
  soldOutNow: (amount: string, paid: string, until: string | null) =>
    until
      ? `Flash deal at ${amount} is sold out: customers pay ${paid}. It runs until ${until}.`
      : `Flash deal at ${amount} is sold out: customers pay ${paid}.`,
  notBelow: (amount: string, paid: string, advice: "change" | "end" | null) =>
    `The sale price ${amount} is not below the price now (${paid}), so customers pay ${paid}.${
      advice === "change"
        ? " Change the sale or end it."
        : advice === "end"
          ? " You can end it."
          : ""
    }`,
  ended: (amount: string, at: string) => `Last sale: ${amount}, ended ${at}`,
  cancelled: (amount: string) => `Last sale: ${amount}, cancelled before it started`,
  other: (title: string, amount: string, until: string | null) =>
    until ? `Also in “${title}”: ${amount} until ${until}` : `Also in “${title}”: ${amount}`,
  flashBadge: "Flash deal",
  by: "Give the sale as",
  byAmount: "Price (৳)",
  byPercent: "% off",
  amountField: "Sale price (whole taka)",
  percentField: "Percent off (1–90)",
  isPercent: (pct: number) => `${pct}% off the price customers pay now`,
  isAmount: (amount: string) => `Sale price ${amount}`,
  paid: (amount: string) => `Customers pay ${amount} now.`,
  starts: "Starts (Bangladesh time)",
  ends: "Ends (Bangladesh time)",
  flash: "Show as a flash deal",
  flashHelp: "A countdown to the end, and a bar of how many are claimed out of the deal quantity.",
  quantity: "Deal quantity",
  quantityHelp: "When this many are ordered, customers pay the normal price again.",
  errors: {
    price: "Enter the sale price in whole taka.",
    above: "The sale price must be lower than the price customers pay now.",
    percent: "Enter a whole percent from 1 to 90.",
    dates: "Enter a start and an end date and time.",
    order: "The sale must end after it starts.",
    past: "The end is in the past.",
    quantity: "Enter the deal quantity as a whole number from 1.",
    reason: "Write a reason of 3 to 500 characters.",
  } as Record<string, string>,
  belowMargin: (pct: number, lowest: string) =>
    `Below cost plus the minimum margin (${pct}%). The lowest price that keeps it is ${lowest}.`,
  belowMarginOwner: "Only you can save it, with a reason.",
  belowMarginOthers: "Only the Owner can save a sale this low.",
  reason: "Reason (the activity log keeps it)",
  refused:
    "Not saved: this sale price is below cost plus the minimum margin. Only the Owner can set it, with a reason.",
  needReason:
    "Not saved: this sale price is below cost plus the minimum margin. Write a reason below and save again.",
  refused400:
    "The shop did not take this sale. The card now shows the price customers pay: check the sale price and the dates, then save again.",
  listChanged:
    "This sale was changed in the old admin (other products or customer groups were added). Change it there.",
  busy: "Another price save of this product is still running. Try again in a moment.",
  changed:
    "The sale changed while you were editing. Load it again: what you typed here is replaced.",
  callForPrice: "This product is call for price. Give it a price before putting it on sale.",
  noPrice: "Give the product a cash price first: without one it cannot go on sale.",
  loading: "Loading the sale…",
  loadError: "The sale could not be loaded.",
  save: "Save sale",
  end: "End sale",
  cancelUpcoming: "Cancel sale",
  endTitle: "End the sale now?",
  endBody: "Customers pay the normal price from now on.",
  cancelTitle: "Cancel the sale?",
  cancelBody: "It will not start.",
  endDropsInput: "What you changed on the card and did not save is dropped.",
  endConfirm: "End sale",
  cancelConfirm: "Cancel sale",
  back: "Keep it",
  readOnly: "Your role can see sales but not change them.",
  endOnly: "Your role can end a sale but not set one.",
  soldOutCheckLater:
    "Saved. Whether the deal quantity is already sold could not be checked now; it is checked again with the next order.",
} as const;

/** The product's photos card (issue 2315). */
export const PHOTOS = {
  title: "Photos",
  help: "The first photo is the main one: the shop shows it on cards and first on the product page.",
  main: "Main photo",
  none: "No photos yet",
  photoAlt: (n: number, total: number) => `Photo ${n} of ${total}`,
  moveLeft: (n: number) => `Move photo ${n} left`,
  moveRight: (n: number) => `Move photo ${n} right`,
  remove: (n: number) => `Remove photo ${n}`,
  drop: "+ Drop",
  dropPhone: "Add photos",
  dropHint: " or choose photos",
  dropHelp:
    "JPEG, PNG, WebP, AVIF or GIF, up to 5 MB each. Drag a photo to move it, or use its arrows.",
  pick: "Pick from library",
  saveOrder: "Save photos",
  added: "Photo added.",
  finishOrder: "Save or undo the new order before adding photos.",
  undo: "Undo changes",
  confirmRemove: {
    title: "Remove this photo?",
    body: "It goes from this product when you save. The file stays in the Media library.",
    confirm: "Remove",
    cancel: "Keep it",
  },
  upload: {
    waiting: "Waiting",
    uploading: (percent: number) => `Uploading ${percent}%`,
    adding: "Adding to the product…",
    retry: "Retry",
    dismiss: "Dismiss",
    progress: (name: string) => `Upload of ${name}`,
    failed: {
      type: "Not a photo we take: use JPEG, PNG, WebP, AVIF or GIF.",
      size: "Too big: at most 5 MB.",
      forbidden: "Your role does not allow adding photos.",
      conflict: "This product was changed meanwhile. Load it again, then add the photo.",
      unavailable: "The shop's server does not answer. Try again in a moment.",
      error: "It could not be added. Try again; if it keeps happening, tell our support.",
      session: "Your session has ended.",
    },
  },
  library: {
    title: "Pick from library",
    search: "Search name, tag or product",
    onProduct: "On this product",
    noMatch: "No photo in the library matches.",
    count: (n: number) => (n === 1 ? "1 photo" : `${n} photos`),
    chosen: (n: number) => `${n} chosen`,
    previous: "Previous",
    next: "Next",
    cancel: "Cancel",
    add: "Add to this product",
    added: (n: number) =>
      n === 0
        ? "These photos were already on the product."
        : n === 1
          ? "1 photo added."
          : `${n} photos added.`,
  },
  needsPhoto: {
    title: "Switch off “No real photo yet”?",
    body: "This product is marked as having no real photo, so the shop still shows the placeholder.",
    action: "Switch it off",
    noRight: "Ask someone who may change products to switch it off.",
    done: "“No real photo yet” is off: the shop shows the photos.",
  },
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
    brand: "Brand",
    brandPlaceholder: "All brands",
    category: "Category",
    categoryAll: "All categories",
    subcats: "Include sub-categories",
    stock: "Stock",
    stockAll: "Any stock",
    stockOptions: {
      in: "In stock",
      low: "Low stock",
      out: "Out of stock",
      not_counted: "Not counted",
    },
    noPrice: "No price only",
    clear: "Clear filters",
  },
  columns: {
    product: "Product",
    sku: "SKU",
    brand: "Brand",
    price: "Price",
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
  emptyTab: "No products here.",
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

// --- The B · Modern shell and shared components (issue 2360) ---
export const SHELL = {
  skip: "Skip to content",
  railLabel: "Admin",
  more: "More",
  menuTitle: "Menu",
  newTab: " (opens in a new tab)",
  palette: {
    /** The top bar's search (149:2486). */
    trigger: "Ask or jump anywhere",
    shortcutMac: "⌘K",
    shortcutOther: "Ctrl K",
    title: "Jump to a page or product",
    input: "Search pages and products",
    placeholder: "Type a page, a product name or a SKU",
    pages: "Pages",
    products: "Products",
    searching: "Searching products…",
    noMatch: "Nothing matches.",
    productsFailed: "Products could not be searched. Try again.",
    hint: "↑ ↓ to move · Enter to open · Esc to close",
    close: "Close",
    recent: "Recent",
    actionsGroup: "Actions",
    actions: {
      catalogue: "Catalogue",
      products: "Products",
      newProduct: "Add product",
      noPrice: "Find products with no price",
      drafts: "Show draft products",
      outOfStock: "Show products out of stock",
    },
    sku: (sku: string) => `SKU ${sku}`,
    tooShort: "Type 2 letters or more to search products.",
  },
  shop: {
    open: "Open the shop",
  },
  user: {
    button: "Account",
    role: (role: string) => `Signed in as ${role}`,
  },
  toast: { region: "Notifications", close: "Dismiss" },
} as const;

export const HOME = {
  title: "Home",
  meta: (role: string) => `Signed in as ${role}`,
  catalogue: {
    title: "Catalogue",
    description: "Products, prices, stock and photos.",
    action: "Open products",
  },
  newProduct: {
    title: "Add a product",
    description: "A short form; the rest follows on the product's page.",
    action: "Add product",
  },
  access: { title: "Your access", role: "Role", permissions: "Permissions" },
  later: {
    title: "More comes here",
    description: "Orders, customers and the day's numbers move here as their screens are built.",
  },
} as const;

/** Texts of the shared components in components/ui (issue 2360). */
export const UI = {
  save: "Save",
  saving: "Saving…",
  saved: "Saved",
  unsaved: "Unsaved changes",
  suggestions: "Suggestions",
  combobox: {
    noMatch: "Nothing matches.",
    remove: (label: string) => `Remove ${label}`,
    clear: "Clear",
    recent: "Recent",
    suggested: "Suggested",
    all: "All",
    create: (query: string) => `Create “${query}”`,
    more: (shown: number) => `Showing the first ${shown}. Type to narrow.`,
    selected: (n: number) => (n === 1 ? "1 chosen" : `${n} chosen`),
  },
  listEditor: {
    add: "Add a row",
    remove: (n: number) => `Remove row ${n}`,
    row: (n: number) => `Row ${n}`,
  },
} as const;

// --- Catalogue → Prices (issue 2319) ---

/** Catalogue → Prices: the prices of many products on one screen (issue 2319). */
export const PRICE_TABLE = {
  title: "Prices",
  intro:
    "Change the prices of many products, then save them together. The price is what customers pay.",
  readOnly: "Your role can see prices but not change them.",
  filters: {
    label: "Filter products",
    search: "Search",
    searchHelp: "Name, SKU or web address",
    brand: "Brand",
    brandAll: "All brands",
    category: "Category",
    categoryAll: "All categories",
    subcats: "Include sub-categories",
    noPrice: "No price only",
    clear: "Clear filters",
  },
  columns: {
    product: "Product",
    sku: "SKU",
    price: "Price (whole taka)",
    callForPrice: "Call for price",
    result: "Check",
  },
  priceLabel: (name: string) => `Price of ${name}`,
  callForPriceLabel: (name: string) => `Call for price for ${name}`,
  noPrice: "No price",
  noSku: "—",
  callForPriceOn: "Customers call for the price",
  regionNote: "Customers pay “Price Bangladesh”. Saving a price removes it.",
  openProduct: "Open the product page",
  cardFix: {
    note: (card: string, min: string, max: string) =>
      `The card price ${card} does not fit this price: a card price lies between ${min} and ${max}. The new card price is saved with it.`,
    label: "New card price",
    labelFor: (name: string) => `New card price of ${name}`,
    remove: "Remove the card price instead",
    removeFor: (name: string) => `Remove the card price of ${name} instead`,
    removed: "Removed when you save",
  },
  cfpOnWarning: "Switching it on deletes the cash price when you save.",
  rowErrors: {
    required: "Type a price, or switch call for price on.",
    whole: "Whole taka above 0 only.",
    too_high: (max: string) => `Too high: at most ${max}.`,
    card: (min: string, max: string) =>
      `Card price: whole taka from ${min} to ${max}, or remove it.`,
  },
  margin: (lowest: string) =>
    `Below cost plus the minimum margin. Lowest that keeps it: ${lowest}.`,
  changed: "Changed",
  saved: "Saved",
  saving: "Saving…",
  failed: {
    forbidden: "Not saved: your role does not allow this.",
    unavailable: "Not saved: the shop's server did not answer. Save again.",
    invalid: "Not saved: the shop did not accept it. Check the price and call for price.",
    error: "Not saved. Save again; if it keeps happening, tell our support.",
    conflict: "Changed by someone else meanwhile: check the new price and save again.",
    card: "Not saved: the shop refused the card price with this price. Check both on the product page.",
  },
  bar: {
    label: "Unsaved changes",
    count: (n: number) => (n === 1 ? "1 change" : `${n} changes`),
    save: "Save",
    discard: "Discard",
    fix: (n: number) => (n === 1 ? "1 row needs a fix" : `${n} rows need a fix`),
    limit: (max: number) => `The first ${max} are saved now; save again for the rest.`,
    result: (saved: number, failed: number, skipped = 0, later = 0) =>
      [
        !saved && !failed
          ? "Nothing saved."
          : failed
            ? `${saved} saved, ${failed} not saved.`
            : `${saved} saved.`,
        skipped ? `${skipped} skipped: ${skipped === 1 ? "it needs" : "they need"} a fix.` : "",
        later ? `${later} left for the next save.` : "",
      ]
        .filter(Boolean)
        .join(" "),
  },
  confirm: {
    title: "Save below the minimum margin?",
    body: "These prices are below cost plus your shop's minimum margin:",
    line: (name: string, price: string, lowest: string) =>
      `${name}: ${price} (lowest that keeps it: ${lowest})`,
    save: "Save anyway",
    back: "Go back",
  },
  leave: "You have unsaved price changes. Leave without saving them?",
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
    showing: (from: string, to: string, total: string) => `Products ${from}–${to} of ${total}`,
  },
  close: "Close",
  noPhoto: "No photo",
} as const;

// --- Product screen: Bangla version card (issue 2371) ---
export const BANGLA = {
  // Figma B06 "বাংলা version"; the Bangla word carries lang="bn".
  titleBn: "বাংলা",
  titleEn: "version",
  help: "What customers see on the Bangla page. Brand and model names stay in English.",
  name: "Name in Bangla",
  description: "Description in Bangla",
  summary: "Short summary in Bangla",
  nameEmpty: "Empty: the Bangla page shows the English name.",
  descriptionEmpty: "Empty: the Bangla page shows the English description.",
  summaryHelp: "A few lines near the top of the Bangla page. Empty: no summary is shown.",
  copyEnglish: "Copy English to start",
  copyEnglishHelp: "Fills the empty name and description with the English text, to translate.",
  unsaved: "Unsaved changes",
} as const;
