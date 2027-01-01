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
    body: (now: number) => `It is now ${now}. Check your number and save again.`,
  },
  started: {
    title: "Someone else counted here first",
    body: (now: number) => `It is now ${now}. Check your number and save again.`,
  },
  unclear: {
    title: "The stock changed meanwhile",
    body: "The new number could not be read. Your number is not saved.",
  },
  busy: {
    title: "Not saved: the stock is being changed",
    body: "Someone else is changing this stock right now. Try again in a moment.",
  },
  notSaved: {
    title: "Not saved",
    body: "What you typed is still here. Try again; if it keeps happening, tell our support.",
  },
  unread: {
    title: "The stock of this product could not be loaded",
    body: "Try again, or check it in the old admin.",
  },
  oldNumbers:
    "The numbers below may be old, so saving is off until they are read again. What you typed is still here.",
  unsaved: "A number you typed is not saved yet. Open the stock per location to save it.",
  notCounted: "Stock is not counted: customers can order any number.",
  notCountedFor: (what: string) => `${what}: stock is not counted: customers can order any number.`,
  countOn: "Count stock",
  countOnTitle: (what: string | null) => `Count the stock of ${what ?? "this product"}?`,
  countOnBody: (what: string | null, backorder: boolean) => [
    `From now on the shop counts the units of ${what ?? "this product"}.`,
    backorder
      ? "Backorder is on for it: customers can still order any number."
      : "Customers can buy only as many as there are at the locations the shop sells from.",
    "Pack its open orders first: orders placed while it was not counted cannot be packed afterwards, and their units are not held.",
    "If it was counted before, its last numbers come back: check them. If not, the shop shows it as out of stock until you enter a number.",
  ],
  countOnDone: "Stock is counted now. Check the number per location.",
  countOnFailed: {
    title: "Counting could not be switched on",
    body: "Its stock is still not counted. Try again, or switch on Manage inventory for this variant in the old admin.",
  },
  countOnConfirm: "Count stock",
  cancel: "Go back",
  noLocation: "Not counted at any location yet.",
  startAt: "Start counting at",
  startDone: (units: number, place: string) => `Counting started at ${place} with ${units}.`,
  startedElsewhere:
    "Someone else started counting this product meanwhile. Your own first count is not saved yet: save it for its location, or clear it.",
  clear: "Clear",
  startQuantity: "Units on the shelf",
  start: "Start counting",
  chooseLocation: "Choose a location",
  noRightToStart: "Your role cannot add stock at a location.",
  kit: "A kit or bundle: its stock comes from its parts. Change the stock of the parts.",
  noItem: "This product has no stock item yet. Set it up in the old admin.",
  variant: (title: string | null, sku: string | null) =>
    title && sku ? `${title} · ${sku}` : (title ?? sku ?? "Variant without a name"),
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
    mpn: "Start with a letter or digit, then use only letters, digits, spaces and - . / _ ( ) (Google and Facebook refuse other characters).",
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
  dropHint: " or choose photos",
  dropHelp:
    "JPEG, PNG, WebP, AVIF or GIF, up to 5 MB each. Drag a photo to move it, or use its arrows.",
  pick: "Pick from library",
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
  needs: {
    label: "Needs work",
    countsHelp: "Counts cover the search and filters, not the tab.",
    chips: {
      no_price: "No price",
      no_category: "No category",
      needs_photo: "Needs photo",
      missing_content: "Missing content",
      needs_check: "Needs check",
      possible_duplicates: "Possible duplicates",
      noindex: "Hidden from Google",
      distributor_copy: "Distributor text",
    },
    help: {
      no_price: "Customers cannot buy it: no price and not call for price.",
      no_category: "In no category: shoppers find it only by search.",
      needs_photo: "No photo yet, or marked as needing a better one.",
      missing_content: "It has no description yet.",
      needs_check: "Someone asked for its data to be checked.",
      possible_duplicates: "Another product has the same model code or name.",
      noindex: "Marked so that Google does not show it.",
      distributor_copy: "Its text is the distributor's, not the shop's own.",
    },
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
      promotions: "Promotions",
      newCampaign: "New sale campaign",
      flashDeals: "Flash deals",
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

/** The product screen's SEO card (issue 2362, A05 143:414). */
export const SEO = {
  title: "Search appearance (SEO)",
  help: "Leave a field empty to use the product's name and description.",
  titleEn: "Search title (English)",
  titleBn: "Search title (বাংলা)",
  descriptionEn: "Search description (English)",
  descriptionBn: "Search description (বাংলা)",
  counter: (count: number, shown: number) => `${count} / ${shown}`,
  counterHelp: {
    ok: "Fits in a search result.",
    warn: "Google cuts it about here: the rest may not show.",
    error: "Too long to save.",
  },
  fallbackBn: "Empty: the English text is used.",
  suggest: "Suggest",
  suggestion: (text: string) => `Use suggestion: ${text}`,
  problems: {
    too_long: "Too long to save: shorten it.",
    html: "Plain text only, no HTML tags.",
    og_image: "Use an https:// link, or a path on this shop such as /media/photo.jpg.",
  },
  fixFirst: "Fix the fields marked in red, then save.",
  image: {
    label: "Sharing image",
    help: "Shown when the page is shared on Facebook or WhatsApp. Empty: the first product photo is used.",
    none: "No sharing image of its own",
    current: "Current sharing image",
    noPreview: "Preview not available. The link is kept; check it opens the photo.",
    fromPhotos: "Use one of the product's photos",
    usePhoto: (n: number) => `Use photo ${n}`,
    library: "Pick from library",
    link: "Or paste a link",
    clear: "Remove",
  },
  library: {
    title: "Pick a sharing image",
    search: "Search name, tag or product",
    noMatch: "No photo in the library matches.",
    use: (name: string) => `Use ${name}`,
    previous: "Previous",
    next: "Next",
    cancel: "Cancel",
  },
  preview: {
    title: "Search result preview",
    en: "English",
    bn: "বাংলা",
  },
} as const;

/** The product screen's advanced SEO card (issue 2363, A05 143:414 "Advanced"). */
export const SEO_ADVANCED = {
  title: "Advanced SEO",
  index: "Show in Google",
  indexHelp:
    "Off hides this page from search (noindex). Only for pages that must not appear there.",
  indexNoRight: "Your role cannot change this.",
  confirm: {
    title: "Hide this page from Google?",
    body: "Google drops the page from search results after its next visit. Turn it on again any time; it comes back after Google's next visit.",
    hide: "Hide from Google",
    cancel: "Keep it in Google",
  },
  canonical: "Canonical page",
  canonicalHelp:
    "Empty: this page is its own canonical. Only another page of this shop is allowed. Type a product name to find its page.",
  canonicalPlaceholder: "Self (default)",
  checking: "Checking the page…",
  canonicalOk: "This page can be the canonical.",
  problems: {
    canonical: "A path on this shop such as /dahua-ipc-hfw1230s, without ? or #.",
    gtin: "A GTIN of 8, 12, 13 or 14 digits with a correct check digit.",
    too_long: "Too long to save: shorten it.",
  },
  warnings: {
    noindex:
      "This page is hidden from Google, so Google will ignore it as the canonical. Pick a page that is shown in search, or leave the field empty.",
    redirected:
      "This page redirects to a newer product, so Google will ignore it as the canonical. Use the newer product's page instead.",
    missing:
      "This page does not exist on the shop. Check the address for a typo, or leave the field empty.",
  },
  fallback: "Until this is fixed, the shop ignores it and uses this page's own address.",
  feed: "List in Google Merchant Center and Meta",
  feedHelp: "Off: the product is left out of both product feeds. The page itself is not affected.",
  gtin: "GTIN (barcode)",
  gtinHelp: "The EAN or UPC printed on the box. Empty if there is none.",
  gtinOk: "Check digit is right.",
  mpn: "MPN (maker's part number)",
  mpnHelp: (mpn: string) =>
    mpn
      ? `${mpn}: change it in “Model, warranty and key specs”.`
      : "Not set: add it in “Model, warranty and key specs”.",
  fixFirst: "Fix the fields marked in red, then save.",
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
} as const;

// --- Fallback links to the old admin (issue 384) ---
/** Places with no screen here yet open the Medusa admin, which stays at admin.<domain> meanwhile. */
export const OLD_ADMIN = {
  /** ⌘K shows it beside the place's name. */
  section: "Old admin",
  /** The rail's tooltip and screen-reader text. */
  railNote: "Opens the old admin in a new tab",
  srNote: " (opens the old admin in a new tab)",
  title: "In the old admin for now",
  laterTitle: "Comes later",
  note: (place: string) =>
    `${place} is not in the new admin yet. Until it is, use the old admin: it opens in a new tab, and this one stays open.`,
  open: (place: string) => `Open ${place} in the old admin`,
  noHost: (place: string) =>
    `${place} is not in the new admin yet. Use the old admin for it until then.`,
  later: (place: string) =>
    `${place} comes in a later step of the new admin. The old admin has no page for it, so there is nothing to do here yet.`,
  siteEditor:
    "Pages, banners and blog posts are edited in the site editor. It opens in a new tab, and this one stays open.",
  openSiteEditor: "Open the site editor",
  back: "Back to Home",
} as const;

/** An address with no page (issue 384). */
export const NOT_FOUND = {
  title: "Page not found",
  heading: "Nothing at this address",
  body: "The link may be old or mistyped. Use the menu, search with Ctrl K or ⌘K, or go back to Home.",
  home: "Back to Home",
  products: "Open products",
} as const;

// --- Product screen: data check banner (issue 2365) ---
export const CHECKS = {
  needsCheck: "Needs a check",
  flaggedOn: (date: string) => `Flagged on ${date}. Only staff see this.`,
  markChecked: "Mark as checked",
  marking: "Marking…",
  checked: "Marked as checked",
  duplicates: "Possible duplicates",
  duplicatesHelp:
    "Same model code or same name as this product. Keep one, and remove or fix the other.",
  flag: "Flag for check",
  flagIntro: "Something wrong with this product? Flag it so someone checks it.",
  flagging: "Flagging…",
  flagged: "Flagged for check",
  what: "What needs checking?",
  suggested: "suggested",
  note: "Note",
  noteHelp: "Only staff see this. Say what you need to know.",
  draft: "Also take it off the website (draft)",
  draftHelp: "Customers cannot see or buy it until it is published again.",
  cancel: "Cancel",
  pickReason: "Pick at least one reason.",
  reasons: {
    product_unclear: "Product unclear",
    unit_unclear: "Unit unclear",
    no_price: "No price",
    duplicate: "Listed twice",
    other: "Other",
  },
} as const;

// --- Promotions (issue 2391) ---

/** Promotions: sale campaigns, flash deals and coupons (issue 2391). */
export const PROMOTIONS = {
  title: "Promotions",
  meta: (live: number, upcoming: number) => `${live} running · ${upcoming} scheduled`,
  newCampaign: "New campaign",
  newCoupon: "New coupon",
  tabs: {
    label: "Kinds of promotion",
    campaigns: "Campaigns",
    flash: "Flash deals",
    coupons: "Coupons",
  },
  tiles: {
    campaigns: "Campaigns running",
    flash: "Flash deal on the home page",
    flashNone: "None now",
    coupons: "Coupons working",
  },
  noStacking:
    "Offers don't add up: a customer always pays the lowest of the sale, campaign and bulk price. A coupon then comes off the cart total.",
  state: { draft: "Off", upcoming: "Scheduled", live: "Running", ended: "Ended" },
  run: {
    from: (d: string) => `From ${d}`,
    until: (d: string) => `Until ${d}`,
    always: "No dates",
  },
  campaigns: {
    caption: "Sale campaigns",
    name: "Campaign",
    discount: "Discount",
    appliesTo: "Applies to",
    runs: "Runs (Dhaka time)",
    status: "Status",
    open: "Open",
    oldAdmin: "Open in the old admin",
    madeElsewhere: "Made in the old admin",
    emptyTitle: "No sale campaign yet",
    emptyBody:
      "A campaign puts many products on sale at once, for example 10% off every camera of one brand, with a start and an end.",
    percentOff: (n: number) => `${n}% off`,
    amountOff: (amount: string) => `${amount} off`,
    scope: (brands: number, categories: number, products: number) =>
      [
        brands ? `${brands} ${brands === 1 ? "brand" : "brands"}` : "",
        categories ? `${categories} ${categories === 1 ? "category" : "categories"}` : "",
        products ? `${products} ${products === 1 ? "product" : "products"}` : "",
      ]
        .filter(Boolean)
        .join(" · "),
  },
  flash: {
    caption: "Flash deals",
    name: "Deal",
    runs: "Runs (Dhaka time)",
    claimed: "Claimed",
    claimedOf: (claimed: number, quantity: number) => `${claimed} of ${quantity}`,
    noLimit: "No limit",
    products: (n: number) => (n === 1 ? "1 product" : `${n} products`),
    endsIn: (left: string) => `Ends in ${left}`,
    startsIn: (left: string) => `Starts in ${left}`,
    showing: "On the home page now",
    soldOut: (n: number) => (n === 1 ? "1 sold out" : `${n} sold out`),
    emptyTitle: "No flash deal",
    emptyBody:
      "A flash deal is a campaign with a countdown on the home page. Switch on “Show as flash deal” in a campaign to make one.",
    groups: { live: "Running", upcoming: "Scheduled", ended: "Ended", draft: "Off" },
  },
  listCut: (shown: number, total: number) =>
    `The newest ${shown} of ${total} are shown. Open the old admin for the others.`,
  coupons: {
    caption: "Coupons",
    code: "Code",
    discount: "Discount",
    minimum: "Minimum order",
    runs: "Runs (Dhaka time)",
    status: "Status",
    none: "None",
    other: "Other kind: open in the old admin",
    emptyTitle: "No coupon yet",
    emptyBody:
      "Customers type a coupon code in the cart. Give every coupon an end date, and an amount off always a minimum order.",
    ownerOnly: "Only the Owner can see and change coupons.",
  },
  editor: {
    newTitle: "New campaign",
    back: "Promotions",
    meta: {
      new: "Sale campaign · not saved yet",
      unknown: "Sale campaign · state not known",
      saved: (state: string) => `Sale campaign · ${state}`,
    },
    save: "Save campaign",
    saving: "Saving…",
    saved: "Campaign saved",
    basics: "Campaign",
    name: "Name",
    nameHelp: "Staff see it; customers see the struck-through price and the sale price.",
    namePlaceholder: "Eid camera sale",
    on: "Switched on",
    onHelp: "Off: nothing changes in the shop, even between the dates.",
    starts: "Starts (Dhaka time)",
    ends: "Ends (Dhaka time)",
    datesHelp: "Empty start: from now. Empty end: until you switch it off.",
    scope: "Which products",
    scopeHelp:
      "Products of the chosen brands in the chosen categories (with their subcategories), plus any products you pick by name.",
    brands: "Brands",
    categories: "Categories",
    products: "Also these products",
    productsPlaceholder: "Type a product name or SKU",
    anyBrand: "Any brand",
    anyCategory: "Any category",
    discount: "Discount",
    percent: "% off",
    amount: "৳ off",
    discountKind: "Kind of discount",
    value: (type: "percentage" | "amount") =>
      type === "percentage" ? "Percent off (1–90)" : "Taka off each product",
    flashTitle: "Flash deal",
    flashSwitch: "Show as flash deal",
    flashHelp:
      "A countdown on the home page and the Deals page. Needs a start and an end. Only one deal shows at a time: the one that ends first.",
    quantity: "Deal quantity per product",
    quantityHelp:
      "When this many are ordered, that product goes back to its normal price. Empty: no limit.",
    preview: "Live preview",
    previewHelp: "What this campaign sells now, before you save.",
    previewEmpty: "Choose products and a discount to see the preview.",
    previewLoading: "Working out the prices…",
    previewFailed: "The preview could not be worked out. Try again.",
    willSell: (n: number) => (n === 1 ? "1 product on sale" : `${n} products on sale`),
    was: "Now",
    sale: "Sale",
    linesCut: (shown: number) => `The first ${shown} are shown.`,
    lowestMargin: "Lowest margin",
    notChecked: (n: number) => (n === 1 ? "1 without cost price" : `${n} without cost price`),
    skipped: {
      below_margin: (n: number) => `${n} below your minimum margin: left out`,
      call_for_price: (n: number) => `${n} call for price: left out`,
      no_price: (n: number) => `${n} without a price: left out`,
      too_big: (n: number) => `${n} where the discount is more than the price: left out`,
      sold_out: (n: number) => `${n} whose deal quantity is sold out: left out`,
    },
    belowNames: "Below the margin",
    override: "Include the products below the margin",
    overrideHelp:
      "Only the Owner can. The reason goes to the activity log; don't write cost prices.",
    reason: "Reason",
    reasonPlaceholder: "Clearing old stock",
    reasonNeeded: "Write a reason of 3 letters or more.",
    checks: {
      title: "Give the campaign a name.",
      date: "Pick a date and a time.",
      order: "The end must be after the start.",
      flashDates: "A flash deal needs a start and an end.",
      percent: "Type a whole number from 1 to 90.",
      amount: "Type a whole number of taka, 1 or more.",
      scope: "Choose at least one brand, category or product.",
      quantity: "Type a whole number, 1 or more, or leave it empty.",
    },
    fixFirst: "Check the fields marked in red.",
    nothing: "No product in this campaign can get the discount, so nothing was saved.",
    failed: "The campaign could not be saved. Nothing in it was lost; try again.",
    partly:
      "Only part of the change was saved. Nothing was switched on that you did not confirm. Save again to finish.",
    needPreview: "Wait for the preview: saving needs the prices worked out for what you chose.",
    retry: "Try again",
    loadingDates: "Checking whether other coupons share these dates…",
    partlyOff:
      "The campaign is switched off now: its new prices could not all be saved. Save again to finish and switch it back on.",
    stateUnknown:
      "The save stopped part way and the campaign could not be read again, so whether it is on is not known. Read it again before saving.",
    readAgain: "Read it again",
    stale:
      "Someone changed this campaign after you opened it. Nothing was saved. Load it again, then make your change.",
    loadAgain: "Load it again",
    savedCapCheck:
      "Saved, but the sold-out check could not run, so a sold-out product may be on sale at the deal price. The check runs again with the next order; check the flash deal on the Promotions page.",
    confirmNone: "No product would get the discount. Change the products or the discount first.",
    confirmReplaces:
      "Saving replaces every price in this campaign, also any added to it in the old admin.",
    confirmPause: "It is switched off for a moment while the new prices are saved, then on again.",
    mixedNew:
      "The products have different deal quantities, so products new to this campaign get none. Type one number to cap them all.",
    overrideByOwner:
      "The Owner included products below the margin in this campaign. This preview leaves them out: saving a new scope or discount drops them.",
    confirmTitle: "Save this campaign?",
    confirmBody: (products: number, discount: string) =>
      `${products === 1 ? "1 product gets" : `${products} products get`} ${discount}.`,
    confirmOff: "It stays switched off until you switch it on.",
    confirmSave: "Save",
    confirmCancel: "Go back",
    close: "Close",
    overrideLost:
      "The Owner included products below the margin in this campaign. Saving works its prices out again without them. Ask the Owner to save it instead, or go on.",
    mixedQuantity:
      "The products have different deal quantities now. Leave this empty to keep them, or type one number for all.",
    notSale:
      "This price list is not a campaign made here (for example the bulk prices or a customer group's prices), so it can't be changed here. Use the old admin.",
    readOnly: "Your role can see campaigns but not change them.",
  },
  coupon: {
    newTitle: "New coupon",
    meta: { new: "Coupon · not saved yet", saved: (state: string) => `Coupon · ${state}` },
    save: "Save coupon",
    saved: "Coupon saved",
    code: "Code",
    codeHelp: "Short and easy to say on the phone, in capitals: WELCOME10.",
    kind: "Kind",
    percent: "% off the order",
    amount: "৳ off the order",
    value: (type: "percentage" | "fixed") =>
      type === "percentage" ? "Percent off (1–90)" : "Taka off the order",
    minimum: "Minimum order (৳)",
    minimumHelp:
      "The items in the cart, before the discount and without delivery, must come to this. Empty: no minimum.",
    starts: "Starts (Dhaka time)",
    ends: "Ends (Dhaka time)",
    datesHelp: "Give every coupon an end date. It stops at that minute.",
    status: "Status",
    statuses: { draft: "Draft", active: "Active", inactive: "Stopped" },
    statusHelp: "Keep it on Draft until you have tested it in the cart.",
    offersPage: "Publish this code on the Offers & Deals page",
    offersHelp:
      "Every visitor then sees the code. Leave it off for a code only some customers get.",
    noLimit: "No usage limit for now: use an end date and a minimum order instead.",
    otherKind:
      "This promotion has conditions this screen does not show. Change it in the old admin.",
    checks: {
      code: "3 to 30 capital letters, digits, - or _.",
      percent: "Type a whole number from 1 to 90.",
      amount: "Type a whole number of taka, 1 or more.",
      minimumNeeded: "An amount off needs a minimum order, or a small cart becomes free.",
      minimumLow: "Make the minimum order at least twice the discount.",
      minimum: "Type whole taka, or leave it empty.",
      date: "Pick a date and a time.",
      order: "The end must be after the start.",
    },
    taken: "This code is taken. Choose another one.",
    belowMargin:
      "Not switched on: this coupon would sell products below cost plus your minimum margin. It was saved as it was. Make the discount smaller or the minimum order higher, or switch it on anyway with a reason.",
    anyway: "Switch on anyway",
    anywayReason: "Why (goes to the activity log)",
    failed: "The coupon could not be saved. Try again.",
    partly: "The coupon is saved, but not all of the change. Save again to finish.",
    belowMarginEdit:
      "Not saved: with this change the running coupon would sell products below cost plus your minimum margin. Make the discount smaller or the minimum order higher, or set it to Draft first.",
    sharedCheckFailed:
      "The dates are locked for now: we could not check whether other coupons share them. Try again.",
    sharedDates:
      "These dates belong to a campaign other coupons use too, so they can't be changed here. Change them in the old admin.",
  },
} as const;

// --- Product screen: activity card (issue 2364) ---
export const ACTIVITY = {
  title: "Activity",
  help: "The last 20 changes recorded for this product.",
  empty: "No changes recorded yet.",
  forbidden: "Your role cannot see the activity log.",
  system: "System",
  supportAccess: "Support access",
  all: "All",
  filter: "Show changes of one kind",
  showChanges: (n: number) => (n === 1 ? "Show 1 change" : `Show ${n} changes`),
  before: "Before",
  after: "After",
  fullLog: "Full activity log",
  kinds: {
    details: "Details",
    text: "Texts",
    prices: "Prices",
    stock: "Stock",
    photos: "Photos",
    checks: "Data checks",
    other: "Other",
  },
  actions: {
    "products.create": "Added the product",
    "products.update": "Changed the product",
    "products.delete": "Deleted the product",
    "product.attributes.update": "Changed specifications",
    "product.content.update": "Changed product texts",
    "product.seo.update": "Changed search texts (SEO)",
    "product.details.update": "Changed details",
    "product.documents.update": "Changed documents",
    "product.discontinued.update": "Changed discontinued",
    "product.stock_threshold.update": "Changed the low-stock level",
    "product.check.flag": "Flagged for a data check",
    "product.check.resolve": "Marked as checked",
  } as Record<string, string>,
} as const;
