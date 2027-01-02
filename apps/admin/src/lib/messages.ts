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
  help: "Use the email your staff invite was sent to. Forgot your password? Press Reset on the sign-in page of the old admin. The new password works here too.",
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

/** "Needs work": the products list's chips (issue 2367) and the product's own (issue 2370). */
const NEEDS_WORK = {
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
} as const;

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
      "This address cannot be used. Use small letters, numbers and dashes (for example dome-camera-4mp), one that no other product, no main category and no page of the shop itself has.",
    handleChanged: (old: string) => `The old address /${old} will lead to the new one.`,
  },
  // What the product still needs, in the meta line (issue 2370), in the words of the list's chips.
  work: {
    loading: "Checking what needs work",
    nothing: "Nothing to fix",
    unknown: "Could not check what needs work.",
    retry: "Retry",
    inOldAdmin: " (opens in the old admin, in a new tab)",
    items: { ...NEEDS_WORK.chips, stock_not_counted: "Stock not counted" },
    help: {
      ...NEEDS_WORK.help,
      stock_not_counted: "The shop does not count its stock, so it never shows as sold out.",
    },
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
  brandPlaceholder: "Type to find or add a brand",
  brandHelp: "Optional. A brand named in the name is suggested first.",
  brandCreated: (name: string) => `Brand “${name}” added.`,
  category: "Category",
  categoryPlaceholder: "Type to find or add a category",
  categoryCreated: (name: string) => `Category “${name}” added, hidden in the shop for now.`,
  addFailed: "It could not be added. Try again, or choose one from the list.",
  addForbidden: "Your role cannot add brands or categories. Choose one from the list.",
  addRefused: "Not added: it may exist already.",
  confirmBrand: (name: string) => `Add the brand “${name}”?`,
  confirmBrandBody:
    "A new brand shows in the shop at once, on its brand page and in filters. Check the spelling first.",
  confirmBrandYes: "Add brand",
  confirmBrandNo: "Go back",
  handleBad: "Use lower-case letters, numbers and single hyphens, for example dome-camera-4mp.",
  handleTaken: "Another product already has this address. Use a different one.",
  handleTakenMade: (made: string) =>
    `Another product already has the address made from this name (/${made}). Enter a different address.`,
  handle: "Page address (optional)",
  handleHelp:
    "The end of the product page's web address. Left empty, the shop makes it from the name.",
  makeFromName: "Make from name",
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
  priceHelp: "Whole taka, for example 18,500.",
  priceRequired: "Enter the price.",
  priceNotWhole: "Enter a whole number of taka above 0, for example 18,500.",
  priceTooHigh: (max: string) => `The price can be at most ${max} taka.`,
  description: "Description (optional)",
  create: "Create as draft",
  creating: "Creating…",
  cancel: "Cancel",
  noCategories: "There are no categories yet. Type a name to add the first one.",
  noChannel: {
    title: "The shop has no sales channel",
    body: "The product was not created. Tell our support.",
  },
  refused: {
    title: "The shop did not accept this product",
    body: "Nothing was created. Check the name, SKU, brand and page address, then create it again.",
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
  cfp: {
    back: "Go back",
    help: "The shop shows “Call for price” instead of a price.",
    onTitle: "Switch on call for price?",
    onBody: (cash: string | null, special = 0) =>
      [
        cash
          ? `The cash price ${cash} is deleted, and so is the card price.`
          : "The card price is deleted.",
        special === 1
          ? "Its special price, for example for a customer group or from a certain quantity, is deleted too."
          : special > 1
            ? `Its ${special} special prices, for example for a customer group or from a certain quantity, are deleted too.`
            : "",
        "Customers see “Call for price” and cannot buy online.",
      ]
        .filter(Boolean)
        .join(" "),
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

/** A price the server refused for the minimum margin: only the Owner saves it (issue 2435). */
export const MARGIN_RULE = {
  title: "Not saved: below the minimum margin",
  owner: "The price is below cost plus the minimum margin. Only you can save it, with a reason.",
  others:
    "The price is below cost plus the minimum margin. Only the Owner can set it, with a reason. Give a higher price, or ask the Owner.",
  lowest: (lowest: string) => `The lowest price that keeps the margin is ${lowest}.`,
  hiddenTitle: "Not saved: your role cannot lower this price",
  hidden:
    "Your role cannot see cost prices, so it can only raise the price of this product. Ask the Owner or a manager to set a new or lower price.",
  reason: "Reason (the activity log keeps it; don't write cost prices)",
  reasonNeeded: "Write a reason of 3 letters or more.",
  confirm: "Save with this reason",
  back: "Go back",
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
  campaignLower: (line: string, own: string) =>
    `${line}. A campaign is cheaper than this sale (${own}).`,
  soldOutNow: (amount: string, pay: string, until: string | null) =>
    until
      ? `Flash deal at ${amount} is sold out: customers pay ${pay}. It runs until ${until}.`
      : `Flash deal at ${amount} is sold out: customers pay ${pay}.`,
  /** `campaign`: what a cheaper campaign gives, else null. */
  notBelow: (
    amount: string,
    paid: string,
    campaign: string | null,
    advice: "change" | "end" | null,
  ) =>
    `The sale price ${amount} is not below the price now (${paid})${
      campaign ? `. A campaign gives ${campaign}.` : `, so customers pay ${paid}.`
    }${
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
  isPercent: (pct: number) => `${pct}% off the normal price`,
  isAmount: (amount: string) => `Sale price ${amount}`,
  normal: (amount: string) => `Normal price ${amount}.`,
  starts: "Starts (Bangladesh time)",
  ends: "Ends (Bangladesh time)",
  flash: "Show as a flash deal",
  flashHelp: "A countdown to the end, and a bar of how many are claimed out of the deal quantity.",
  quantity: "Deal quantity",
  quantityHelp: "When this many are ordered, customers pay the normal price again.",
  errors: {
    price: "Enter the sale price in whole taka.",
    above: "The sale price must be lower than the normal price.",
    percent: "Enter a whole percent from 1 to 90.",
    dates: "Enter a start and an end date and time.",
    order: "The sale must end after it starts.",
    past: "The end is in the past.",
    quantity: "Enter the deal quantity as a whole number from 1.",
    reason: "Write a reason of 3 to 500 characters.",
  } as Record<string, string>,
  belowMargin: (pct: number, lowest: string) =>
    pct === 0
      ? `Below the cost price. The lowest price without a loss is ${lowest}.`
      : `Below cost plus the minimum margin (${pct}%). The lowest price that keeps it is ${lowest}.`,
  belowMarginOwner: "Only you can save it, with a reason.",
  belowMarginOthers: "Only the Owner can save a sale this low.",
  reason: "Reason (the activity log keeps it)",
  refused:
    "Not saved: this sale price is below cost plus the minimum margin. Only the Owner can set it, with a reason.",
  needReason:
    "Not saved: this sale price is below cost plus the minimum margin. Write a reason below and save again.",
  refused400:
    "The shop did not take this sale. The card now shows the normal price: check the sale price and the dates, then save again.",
  listChanged:
    "This sale was changed in the old admin: it now has other products, or a price for one customer group or one region only. It cannot be changed here. End or cancel it here, then start a new sale. If that does not work: open the sale’s price list in the old admin, press “Edit”, set “Status” to “Draft” and press “Save”. This stops the sale for every product in that list.",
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
      // Rounded down: a file of the size named is never refused again.
      size: (maxBytes: number) =>
        `Too big: at most ${Math.floor((maxBytes / (1024 * 1024)) * 10) / 10} MB.`,
      forbidden: "Your role does not allow adding photos.",
      conflict:
        "This product was changed meanwhile. Press Retry: it loads the product again and adds the photo.",
      busy: "This photo is being used in another save or an import, or is being deleted right now. Try again in a few minutes.",
      deleted: "This photo was deleted from the library. Choose another one.",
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
    conflict:
      "Nothing was added. Load again reads the product as it is now; the photos you chose stay chosen.",
    reloaded: "Loaded again. The photos you chose are still chosen.",
    notAdded: "Nothing was added",
    // `n`: how many photos were chosen.
    busy: (n: number) =>
      `${n === 1 ? "This photo" : "One of these photos"} is being used in another save or an import, or is being deleted right now. Try again in a few minutes.`,
    deleted: (n: number) =>
      n === 1
        ? "This photo was deleted from the library. Choose another one."
        : "One of these photos was deleted from the library. Choose another one; the others stay chosen.",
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
    // Issue 2339: the brands are searched on the server, a page at a time.
    brandMore: "Only the first brands are shown: type to find the others.",
    brandLoadError: "The brands could not be read. Try again in a moment.",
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
    low: "Low stock",
    out: "Out of stock",
    notCounted: "Not counted",
    notSold: (name: string, units: string) => `${name} ${units} (not for sale)`,
  },
  needs: NEEDS_WORK,
  content: { unique: "Unique", distributor_copy: "Distributor copy", missing: "No text" },
  // Publishing only; the stock state is its own pill in the Stock column (issue 2400).
  status: {
    active: "Active",
    draft: "Draft",
    other: "Hidden",
  },
  noPhoto: "No photo",
  // Row select and the bulk bar (issue 2360, slice 3; B05 149:2125's dark bar).
  select: {
    row: (name: string) => `Select ${name}`,
    page: "Select all on this page",
  },
  bulk: {
    label: "Change the selected products",
    selected: (n: string) => `${n} selected`,
    publish: "Publish",
    draft: "Make draft",
    clear: "Clear",
    working: "Saving…",
    published: (n: number) => (n === 1 ? "1 product published" : `${n} products published`),
    drafted: (n: number) => (n === 1 ? "1 product is a draft now" : `${n} products are drafts now`),
    failed: "The change was not saved. Try again.",
    unknown: "No answer. Check the list, then try again.",
    confirmBody: "Customers will see them, but some have gaps:",
    gapCount: (gap: string, n: number) => (n === 1 ? `${gap}: 1 product` : `${gap}: ${n} products`),
    forbidden: "Your role does not allow this.",
  },
  /** The keyboard help under the list. */
  keys: "Press / to search, j and k to move, Enter to open.",
  categoryIn: (parents: string) => `in ${parents}`,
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
    of: (page: string, total: string) => `Page ${page} of ${total}`,
  },
} as const;

/** Catalogue → Brands: the list and one brand (issue 394, the look of A04 143:2). */
export const BRANDS = {
  title: "Brands",
  intro: "Shown on product pages, in the brand filter and on each brand's own page.",
  summary: (count: string) => (count === "1" ? "1 brand" : `${count} brands`),
  add: "Add brand",
  back: "Back to brands",
  products: "Products",
  search: "Search",
  searchHelp: "Name or web address",
  clear: "Clear search",
  columns: {
    brand: "Brand",
    handle: "Web address",
    products: "Products",
    order: "Order",
    status: "On the shop",
  },
  noLogo: "No logo",
  shown: "Shown",
  hidden: "Hidden",
  empty: {
    title: "No brands yet",
    description: "Brands appear here once they are added or imported.",
  },
  noMatch: {
    title: "No brands match",
    description: "Try another name or web address.",
  },
  paging: {
    label: "Pages",
    previous: "Previous page",
    next: "Next page",
    page: "Page",
    showing: (from: string, to: string, total: string) => `${from}–${to} of ${total}`,
  },
  notFound: {
    title: "Brand not found",
    description: "It may have been deleted, or the link is not right.",
  },
  readOnly: "Your role can see this brand but not change it.",
  textOnly: "Your role can change the texts of this brand's page, not the brand itself.",
  view: "View on the shop",
  newTab: " (opens in a new tab)",
  /** Load again fills every card: this page's cards are one record with one version. */
  changed: {
    title: "Someone else changed this brand meanwhile",
    body: "Nothing was saved. Load again shows their change, but everything typed on this page and not saved yet is then lost: copy it first if you need it.",
    action: "Load again",
  },
  busy: { title: "Another save is still running.", body: "Try again in a moment." },
  fixFirst: "Fix the fields marked in red, then save.",
  details: {
    title: "Brand",
    newTitle: "New brand",
    newMeta: "The texts of its page come next, after you add it.",
    name: "Name",
    handle: "Web address",
    handleHelp: (handle: string) => `The brand's page: /brand/${handle || "…"}`,
    handleChanged: (from: string, to: string) =>
      `When you save, /brand/${from} leads to /brand/${to}, and so do its filter pages (a category's address followed by /${from}). This works within a minute; old links and Google results then keep working.`,
    logo: "Logo",
    logoHelp:
      "JPEG, PNG, WebP, AVIF or GIF, at most 5 MB. A wide logo on a white or transparent background looks best.",
    logoAlt: "Brand logo",
    upload: "Upload a logo",
    replace: "Replace the logo",
    removeLogo: "Remove",
    uploading: (percent: number) => `Uploading ${percent}%`,
    uploaded: "Uploaded. Save to use it.",
    uploadFailed: {
      type: "Not an image we take: use JPEG, PNG, WebP, AVIF or GIF.",
      size: "Too big: at most 5 MB.",
      forbidden: "Your role does not allow adding images.",
      conflict: "It could not be uploaded. Try again.",
      unavailable: "The shop's server does not answer. Try again in a moment.",
      error: "It could not be uploaded. Try again; if it keeps happening, tell our support.",
      busy: "This image is being used in another save or an import, or is being deleted right now. Try again in a few minutes.",
      deleted: "This image was deleted from the library. Upload it again.",
      session: "Your session has ended.",
    },
    website: "Maker's website (optional)",
    rank: "Order",
    rankHelp: "A lower number comes first. Brands with the same number go by name.",
    active: "Show on the shop",
    activeHelp: "Off: the brand's page and its filter pages are hidden. Its products stay on sale.",
    create: "Add brand",
    created: (name: string) => `${name} is added. Now write its page.`,
    errors: {
      name: "Enter a name.",
      name_long: (max: number) => `Too long: at most ${max} characters.`,
      handle:
        "Use small letters a–z, numbers and single dashes, for example acme-vision (at most 100).",
      website: "Start with https:// or http://, for example https://www.example.com.",
      rank: "Write a whole number from 0 to 1,000,000.",
      taken: "Another brand already has this name or web address. Choose another one.",
      addressTaken: "Another brand already has this web address. Choose another one.",
    },
  },
  text: {
    help: (handle: string) =>
      `What shoppers and Google read on /brand/${handle}. Plain text only. A language you leave empty shows nothing in that language, except in the intro, the series and the search texts (SEO): each of those says what is shown instead. Write only what you can back up: no “best price” or warranty promises the brand does not give.`,
    english: "English",
    bangla: "বাংলা",
    in: (label: string, language: string) => `${label} (${language})`,
  },
  introCard: {
    title: "Intro",
    help: "A few lines under the brand's name. Without a Bangla intro the English one is shown.",
    label: "Intro",
  },
  bottom: {
    title: "Text under the products",
    help: "A heading and a longer text, such as why shoppers pick this brand. Each language needs both, or neither.",
    heading: "Heading",
    text: "Text",
  },
  faqs: {
    title: "Questions and answers",
    help: (max: number) =>
      `Up to ${max}, shown under the products. A question needs its answer in the same language.`,
    row: (n: number) => `Question ${n}`,
    question: "Question",
    answer: "Answer",
    add: "Add a question",
    remove: (n: number) => `Remove question ${n}`,
    none: "No questions yet.",
  },
  badges: {
    title: "Badges",
    help: "Shown at the top of the brand's page. Switch on only what is true for your shop.",
    partner: "Official partner",
    partnerHelp: (name: string) => `“Official ${name} partner”`,
    genuine: "Genuine products",
    genuineHelp: (name: string) => `“Genuine ${name} products in Bangladesh”`,
  },
  series: {
    title: "Series",
    help: (max: number) =>
      `Up to ${max} buttons under the categories. Each opens a page of this shop: a filtered category (/cctv-camera?attr_series=pro) or a search (/search?q=pro). Without a Bangla name the English one is shown.`,
    row: (n: number) => `Series ${n}`,
    name: "Name",
    link: "Link",
    add: "Add a series",
    remove: (n: number) => `Remove series ${n}`,
    none: "No series yet.",
  },
  best: {
    title: "Recommended products",
    help: "The page shows this brand's best-sellers of the last 30 days. When too few were sold it shows these products instead, in this order (to move one, remove it and add it again). At most five are shown, and only those in stock. Empty: nothing is shown then.",
    label: "Find a product of this brand",
    placeholder: "Type a product's name",
    noMatch: "No product of this brand that is on sale matches.",
    loadError: "The products could not be read. Try again in a moment.",
    more: "Only the first ones are shown: type to find the others.",
    refused: "One of these is not a product of this brand any more. Remove it and save again.",
  },
  seo: {
    title: "Search appearance (SEO)",
    help: "Empty: the brand's name, its number of products and its categories are used. Google shows about 60 characters of a title and 155 of a description.",
    titleLabel: "Search title",
    descriptionLabel: "Search description",
    image: "Sharing image link",
    imageHelp: "Shown when the page is shared on Facebook or WhatsApp.",
  },
  problems: {
    too_long: (max: number) => `Too long: at most ${max} characters.`,
    too_many: (max: number) => `At most ${max}.`,
    html: "Plain text only: remove the HTML tags.",
    both: "Write both, or leave both empty: the shop shows them only together.",
    og_image: "Use an https:// link, or a path on this shop such as /media/photo.jpg.",
    series_link:
      "Use a page of this shop, such as /cctv-camera?attr_series=pro or /search?q=pro, without /bn or #.",
    series_label: "Write the English name: the button needs it.",
    check: "Check this value.",
  },
  productsCard: {
    title: "Products",
    count: (n: number) =>
      n === 0
        ? "No product has this brand yet, so its page is not on the shop."
        : n === 1
          ? "1 product"
          : `${n} products`,
    see: "See its products",
    help: "A product gets its brand on its own page, in the card Brand.",
  },
  remove: {
    title: "Delete this brand",
    inUse: (n: number) =>
      `${n === 1 ? "1 product still has" : `${n} products still have`} this brand, so it cannot be deleted. Give ${n === 1 ? "it" : "them"} another brand first, or switch off “Show on the shop” to hide the brand.`,
    free: "No product has this brand, so it can be deleted.",
    button: "Delete brand",
    confirmTitle: (name: string) => `Delete ${name}?`,
    confirmBody: (handle: string) =>
      `Its page /brand/${handle}, its filter pages and all its texts go away. Old links to them then show “page not found”: nothing leads them to another page. You cannot undo this here.`,
    confirm: "Delete",
    cancel: "Keep it",
    done: (name: string) => `${name} is deleted.`,
    refused: "Not deleted: a product has this brand now. Give it another brand first.",
    failed: "Not deleted. Try again in a moment; if it keeps happening, tell our support.",
    forbidden: "Your role does not allow deleting a brand.",
  },
} as const;

/** Customers: the list and one customer (issue 422, B11 150:2292). Read-only for now. */
export const CUSTOMERS = {
  title: "Customers",
  summary: (count: string) => `${count} customers · accounts and guest orders`,
  filters: {
    label: "Filter customers",
    search: "Search",
    searchHelp: "Name, mobile or email",
    kind: "Type",
    kindAll: "Accounts and guests",
    kinds: { account: "Has an account", guest: "Guest (ordered without an account)" },
    joined: "Joined",
    joinedAll: "Any time",
    joinedOptions: {
      "7d": "Last 7 days",
      "30d": "Last 30 days",
      "90d": "Last 3 months",
      "365d": "Last 12 months",
    },
    clear: "Clear filters",
  },
  columns: {
    customer: "Customer",
    mobile: "Mobile",
    email: "Email",
    kind: "Type",
    joined: "Joined",
  },
  kind: { account: "Account", guest: "Guest" },
  noName: "No name",
  none: "—",
  empty: {
    title: "No customers yet",
    description: "Customers appear here after the first account or order.",
  },
  noMatch: {
    title: "No customers match",
    description: "Check the spelling, search by mobile number, or clear the filters.",
  },
  beyond: { title: "This page is past what your role may see", action: "Go to page 1" },
  capped: (rows: string) =>
    `Your role sees the first ${rows} customers of a list. Search by name, mobile or email to find anyone else.`,
  paging: {
    label: "Pages",
    previous: "Previous page",
    next: "Next page",
    page: "Page",
    showing: (from: string, to: string, total: string) => `${from}–${to} of ${total}`,
  },
} as const;

/** One customer (issue 422): Customer 360 (150:2521) in the B06 card layout. */
export const CUSTOMER = {
  pageTitle: "Customer",
  back: "Customers",
  meta: (kind: string, joined: string) => `${kind} · joined ${joined}`,
  oldAdmin: "Edit in the old admin",
  oldAdminHelp: "Changes to a customer are made in the old admin for now.",
  newTab: " (opens in a new tab)",
  notFound: {
    title: "This customer does not exist",
    description: "It may have been deleted. Go back to the list and search again.",
  },
  deletion: (day: string) =>
    `This customer asked to delete their account (${day}). The Owner handles it.`,
  glance: {
    title: "At a glance",
    help: "Money counts placed orders only: cancelled orders and drafts are left out.",
    lifetime: "Lifetime spend",
    orders: "Orders",
    ordersValue: (count: string) => (count === "1" ? "1 order" : `${count} orders`),
    average: "Average order",
    paid: "Paid so far",
    lastOrder: "Last order",
    cancelled: "Cancelled",
    returns: "Returns",
    quotations: "Open quotations",
    leads: "Open installation requests",
    alerts: "Watching (price and stock alerts)",
    reviews: "Reviews",
    wishlist: "Wishlist",
    noOrders: "No orders yet. Figures appear after the first order.",
    riskHint:
      "Several cancelled orders or returns: phone the customer before sending cash on delivery.",
  },
  contact: {
    title: "Contact",
    email: "Email",
    mobile: "Mobile",
    company: "Company",
    kind: "Type",
    none: "Not given",
    call: (phone: string) => `Call ${phone}`,
    mail: (email: string) => `Email ${email}`,
  },
  addresses: {
    title: "Addresses",
    empty: "No saved addresses.",
    shipping: "Default delivery",
    billing: "Default billing",
  },
  orders: {
    title: "Orders",
    empty: "No orders yet.",
    more: (shown: string, total: string) => `Latest ${shown} of ${total} orders.`,
    caption: "Orders of this customer",
    number: "Order",
    date: "Date",
    status: "Status",
    payment: "Payment",
    delivery: "Delivery",
    total: "Total",
    open: (n: string) => `Open order ${n}`,
  },
  quotations: {
    title: "Quotations",
    empty: "No quotations.",
    caption: "Quotations of this customer",
    number: "Quotation",
    date: "Quoted",
    status: "Status",
    total: "Total",
    statuses: {
      quoted: "Open",
      accepted: "Accepted",
      cancelled: "Cancelled",
      expired: "Expired",
    } as Record<string, string>,
  },
  activity: {
    title: "Activity",
    help: "Changes to this account and its addresses, by staff or by the customer.",
    empty: "No changes recorded yet.",
    by: (who: string) => `by ${who}`,
  },
  /** Medusa's order states, in plain words. Unknown ones show as they are. */
  status: {
    pending: "Open",
    completed: "Completed",
    canceled: "Cancelled",
    archived: "Archived",
    requires_action: "Needs action",
    draft: "Draft",
  } as Record<string, string>,
  payment: {
    // Cash on delivery and showroom orders stay "authorized" until the money is taken.
    not_paid: "Not paid",
    awaiting: "Not paid yet",
    authorized: "Not paid yet",
    partially_authorized: "Part not paid yet",
    captured: "Paid",
    partially_captured: "Part paid",
    partially_refunded: "Part refunded",
    refunded: "Refunded",
    canceled: "Cancelled",
    requires_action: "Needs action",
  } as Record<string, string>,
  delivery: {
    not_fulfilled: "Not packed",
    partially_fulfilled: "Part packed",
    fulfilled: "Packed",
    partially_shipped: "Part with courier",
    shipped: "With courier",
    partially_delivered: "Part delivered",
    delivered: "Delivered",
    canceled: "Cancelled",
  } as Record<string, string>,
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
    trigger: "Search products or pages",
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
      brands: "Brands",
      newProduct: "Add product",
      categories: "Categories & filters",
      noPrice: "Find products with no price",
      drafts: "Show draft products",
      outOfStock: "Show products out of stock",
      promotions: "Promotions",
      newCampaign: "New sale campaign",
      flashDeals: "Flash deals",
      orders: "Orders",
      shipments: "Shipments",
      courierPerformance: "Courier performance",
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
  meta: (day: string, role: string) => `${day} · Signed in as ${role}`,
  greeting: {
    morning: "Good morning",
    afternoon: "Good afternoon",
    evening: "Good evening",
  },
  actions: {
    find: "Find a product",
    prices: "Change prices",
    add: "Add product",
    refresh: "Refresh",
  },
  opensOld: "(opens the old admin in a new tab)",
  today: {
    title: "Orders waiting",
    range: (from: string, to: string) => `New, paid and packed: orders placed ${from} – ${to}`,
    allDates: "New, paid and packed: all orders",
    capped: "newest 1,000 orders only",
    new: "New orders",
    newHint: "To confirm and pack",
    paid: "Paid",
    paidHint: "To pack or cancel",
    packed: "Packed",
    packedHint: "To hand over or collect",
    cash: "Cash to settle",
    atLeast: (amount: string) => `At least ${amount}`,
    amountUnknown: "Amount unknown",
    cashHint: (n: number, unknown: number) =>
      n === 0
        ? "No delivered order waits"
        : `${n} delivered ${n === 1 ? "order" : "orders"}${unknown ? ` · ${unknown} to check` : ""}`,
  },
  attention: {
    title: "Needs attention",
    open: "Open",
    clear: "All clear",
    clearHint: "Nothing waits for you right now.",
    unsettled: (n: number) => `${n} online payment ${n === 1 ? "issue" : "issues"} to sort out`,
    unsettledHint: "Payments without an order, unclear refunds, notes on paid orders",
    system: (n: number) => `${n} shop ${n === 1 ? "system needs" : "systems need"} a look`,
    systemHint: "A service is down, an email failed or no one gets order alerts",
    reviews: (r: number | null, q: number | null) =>
      `${[
        r === null ? null : `${r} ${r === 1 ? "review" : "reviews"}`,
        q === null ? null : `${q} ${q === 1 ? "question" : "questions"}`,
      ]
        .filter(Boolean)
        .join(" · ")} waiting`,
    reviewsHint: "Approve or answer before they show on the shop",
    demand: (n: number) => `${n} customer ${n === 1 ? "request" : "requests"} open`,
    demandHint: (alerts: number) =>
      `Price and stock requests to call back · ${alerts} restock ${alerts === 1 ? "alert" : "alerts"} active`,
    checks: (n: number) => `${n} ${n === 1 ? "product" : "products"} to check`,
    checksHint: "Possible duplicates and data checks",
    reorder: (n: number) => `${n} ${n === 1 ? "item" : "items"} to reorder`,
    reorderHint: "At or below the reorder point, from last night's report",
  },
  catalogue: {
    title: "Catalogue health",
    meta: (n: number) => `${n} ${n === 1 ? "product" : "products"}`,
    all: "All products",
    gaps: {
      no_price: "No price",
      needs_photo: "No photo",
      missing_seo: "Missing SEO",
      out_of_stock: "Out of stock",
      low_stock: "Low stock",
      draft: "Drafts",
    },
  },
  health: {
    title: "Store health",
    open: "Details",
    parts: {
      database: "Database",
      redis: "Cache and jobs",
      search: "Search",
      email: "Email",
      storage: "Photo storage",
      purge: "Page refresh (CDN)",
    },
    states: { ok: "Working", down: "Down", not_configured: "Not set up", unknown: "Unknown" },
    emailsFailed: (n: number) => `${n} ${n === 1 ? "email" : "emails"} failed`,
  },
  activity: {
    title: "Recent activity",
    open: "Open all",
    empty: "Nothing recorded yet.",
    system: "System",
    justNow: "just now",
    minutes: (n: number) => `${n} min ago`,
    hours: (n: number) => `${n} h ago`,
    days: (n: number) => `${n} ${n === 1 ? "day" : "days"} ago`,
  },
  unavailable: "Could not load these numbers. Refresh to try again.",
  access: {
    title: "Your access",
    role: "Role",
    // Issue 2400: what the role may do in plain words, not a count of permissions.
    rights: "What you can do",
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
    searching: "Searching…",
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
  cfpOnWarning: "Switching it on deletes the cash price and any special prices when you save.",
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
    below_margin:
      "Not saved: below cost plus the minimum margin. Only the Owner can set this price, with a reason.",
    needs_cost_view:
      "Not saved: your role cannot see cost prices, so it can only raise this price. Ask the Owner or a manager.",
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
  // After a save: the rows only the Owner can save (issue 2435).
  owner: {
    title: "Save below the minimum margin with a reason?",
    body: "These prices were not saved: they are below cost plus your shop's minimum margin. Only you can save them.",
    line: (name: string, price: string, lowest: string) =>
      `${name}: ${price} (lowest that keeps it: ${lowest})`,
    /** On the row once the question is closed. */
    again: "Not saved: below cost plus the minimum margin. Save again to give a reason.",
  },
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

/** The stock columns of Catalogue → Prices (issue 2319). English only in R1. */
export const PRICE_STOCK = {
  title: "Prices & stock",
  intro:
    "Change the prices and stock of many products, then save them together. The price is what customers pay.",
  column: (place: string) => `Stock: ${place}`,
  notSold: "not sold in the shop",
  label: (name: string, place: string) => `Stock of ${name} at ${place}`,
  reserved: (n: number) => `${n} reserved`,
  untracked: "Not counted",
  untrackedHelp: "Stock is not counted: customers can order any number.",
  kit: "Kit",
  kitHelp: "A kit's stock comes from its parts: change it on the parts.",
  none: "–",
  noneHelp: "No stock here yet. Count it first on the product page.",
  invalid: "Enter a whole number from 0 to 1,000,000.",
  changed: "Changed",
  saved: "Saved",
  failed: {
    changed: (now: number) =>
      `Changed by someone else meanwhile: it is ${now} now. Check your number and save again.`,
    busy: "Not saved: someone is changing this stock right now. Save again in a moment.",
    unclear: "Changed meanwhile, and the new number could not be read. Not saved.",
    forbidden: "Not saved: your role cannot change stock here.",
    unavailable: "Not saved: the shop's server did not answer. Save again.",
    session: "Not saved: you were signed out.",
    conflict: "Not saved: changed meanwhile. Save again.",
    error: "Not saved. Save again; if it keeps happening, tell our support.",
  },
  loadFailed: "The stock could not be loaded, so the stock columns are hidden.",
  reloadFailed: "The stock could not be read again, so the numbers shown may be old.",
  retry: "Try again",
  leave: "You have unsaved changes. Leave without saving them?",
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
    belowMargin:
      "Not saved: it would sell products below cost plus the minimum margin. Only the Owner can do that, with a reason: under “Include the products below the margin”.",
    partlyBelowMargin:
      "Only part of the change was saved, and the campaign is not switched on: it would sell products below cost plus the minimum margin. Only the Owner can do that, with a reason: under “Include the products below the margin”.",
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
    // Someone else changed it while this page's save was writing (issue 2429).
    staleDuring: (off: boolean) =>
      `Someone changed this campaign while your save ran, so the rest of your change was not saved. Part of it may be saved already${off ? ", and the campaign is switched off now" : ""}. Load it again, then make your change.`,
    // This page's prices were sent, and not confirmed: what is there may be theirs, or its own.
    staleUnsure: (off: boolean) =>
      `We could not confirm your save, and this campaign's prices are not the ones you started from. Your new prices may be saved already, or someone else changed them${off ? ". The campaign is switched off now" : ""}. Load it again and check the prices before you save.`,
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
    stale:
      "Someone changed this coupon after you opened it. Nothing was saved. Load it again, then make your change.",
    stalePartly:
      "Someone changed this coupon after you opened it. Your change may be saved already, in part or in full. Load it again, check everything, then finish your change.",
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
  help: "The last 20 changes recorded for this product, its prices and its stock.",
  empty: "No changes recorded yet.",
  forbidden: "Your role cannot see the activity log.",
  system: "System",
  supportAccess: "Support access",
  allLocations: "All locations",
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
    "products.import": "In an imported file",
    "products.imports": "In an imported file",
    "product.attributes.update": "Changed specifications",
    "product.content.update": "Changed product texts",
    "product.seo.update": "Changed search texts (SEO)",
    "product.details.update": "Changed details",
    "product.documents.update": "Changed documents",
    "product.discontinued.update": "Changed discontinued",
    "product.stock_threshold.update": "Changed the low-stock level",
    "product.check.flag": "Flagged for a data check",
    "product.check.resolve": "Marked as checked",
    "variant.update": "Changed the variant",
    "variant.sale_unit.update": "Changed how it is sold",
    "price.update": "Changed the price",
    "price.batch": "Changed variants or prices",
    "price.bulk.update": "Changed the quantity prices",
    "price.sale.update": "Changed the sale",
    "price.sale.end": "Ended the sale",
    "cost.update": "Changed the cost",
    "stock.adjust": "Changed the stock",
    "stock.batch": "Changed the stock",
    "stock.count": "Stock count",
    "stock.transfer": "Moved stock between locations",
    "stock.hold_released": "Released held stock",
    "expected_restock.create": "Added an expected delivery",
    "expected_restock.update": "Changed the expected delivery",
    "expected_restock.cancel": "Cancelled the expected delivery",
    "expected_restock.receive": "Delivery received",
    "reorder_point.set": "Changed the reorder level",
    "reorder_point.clear": "Removed the reorder level",
    "inventory-items.update": "Changed the stock item",
    "inventory-items.location-levels": "Started the stock at a location",
  } as Record<string, string>,
} as const;

// --- Orders (issue 2360, B05 Order Pipeline 149:2125) ---
export const ORDERS = {
  title: "Orders",
  meta: "Newest first. Open an order to see everything about it.",
  range: (from: string, to: string) => `Orders placed ${from} – ${to}`,
  rangeHelp: "Your role sees up to 31 days at a time and the first 200 orders of a list.",
  capped: "Only the newest 1,000 orders of these days are in the list. Use the filters.",
  tabsLabel: "Order stages",
  tabs: {
    all: "All",
    new: "New",
    paid: "Paid",
    packed: "Packed",
    shipped: "Shipped",
    delivered: "Delivered",
    returns: "Returns",
    cancelled: "Cancelled",
  },
  status: {
    new: "New",
    paid: "Paid",
    packed: "Packed",
    shipped: "Shipped",
    delivered: "Delivered",
    returns: "Return open",
    cancelled: "Cancelled",
  },
  filters: {
    label: "Filter orders",
    toggle: "Filters",
    toggleCount: (n: string) => `Filters (${n})`,
    payment: "Payment",
    paymentAll: "Any payment",
    delivery: "Delivery",
    deliveryAll: "Any delivery",
    courier: "Courier",
    courierAll: "Any courier",
    codCall: "COD call",
    codCallAll: "Any call result",
    clear: "Clear filters",
  },
  search: {
    label: "Find an order",
    placeholder: "Order number, name or phone",
    results: (count: string) => `Orders found: ${count}`,
    more: (count: string) => `The first ${count} are shown. Type more to narrow it down.`,
    none: "No order matches. Check the number or the spelling.",
    clear: "Back to the list",
  },
  payment: { cod: "Cash on delivery", showroom: "Pay at showroom", other: "Another way of paying" },
  paymentShort: { cod: "COD", showroom: "Showroom", other: "Other" },
  paid: "Paid",
  unpaid: "Not paid",
  delivery: {
    inside_dhaka: "Inside Dhaka",
    outside_dhaka: "Outside Dhaka",
    pickup: "Store pickup",
    other: "Other",
  },
  codCall: {
    none: "Not called yet",
    confirmed: "Confirmed",
    no_answer: "No answer",
    call_again: "Call again later",
    cancel_requested: "Wants to cancel",
  },
  courier: { none: "No courier yet", pickup: "Pickup at the showroom", own: "Own delivery" },
  stockShort: "Stock short",
  stockShortHelp: "Products are missing for this order. Sort it out on the order page.",
  age: {
    minutes: (n: string) => `${n}m`,
    hours: (n: string) => `${n}h`,
    days: (n: string) => `${n}d`,
    label: (age: string) => `Placed ${age} ago`,
  },
  columns: {
    order: "Order",
    customer: "Customer",
    total: "Total",
    payment: "Payment",
    delivery: "Delivery",
    courier: "Courier or tracking",
    status: "Stage",
    age: "Age",
  },
  open: (number: string) => `Open order ${number}`,
  empty: {
    title: "No orders yet",
    description: "Orders from the shop and from staff appear here.",
  },
  emptyTab: "No orders at this stage.",
  noMatch: {
    title: "No orders match these filters",
    description: "Change the filters, or clear them.",
  },
  paging: {
    label: "Pages",
    previous: "Previous page",
    next: "Next page",
    page: "Page",
    showing: (from: string, to: string, total: string) => `${from}–${to} of ${total}`,
  },
  beyondCap: {
    title: "Your role sees the first 200 orders of a list",
    description: "Use the filters or Find an order to reach older ones.",
    action: "Back to the first page",
  },
  drawer: {
    title: (number: string) => `Order ${number}`,
    close: "Close",
    placed: (when: string) => `Placed ${when}`,
    items: "Items",
    itemLine: (qty: string, price: string) => `${qty} × ${price}`,
    returnedUnits: (qty: string) => `${qty} came back`,
    stateLoading: "Loading the stage and payment…",
    stateFailed:
      "The stage and payment of this order could not be loaded, so it is not shown whether it is paid. Try again, or check it in the old admin.",
    retry: "Retry",
    sku: (sku: string) => `SKU ${sku}`,
    amounts: "Amounts",
    subtotal: "Products",
    shipping: "Delivery",
    discount: "Discount",
    coupon: (code: string) => `Coupon ${code}`,
    returned: "Returned items",
    fee: (percent: string) => `Online payment fee (${percent}%)`,
    adjustment: "Adjustment",
    vat: (rate: string) => `Includes VAT ${rate}%`,
    total: "Total",
    customer: "Customer",
    noCustomer: "No name given",
    address: "Delivery address",
    noAddress: "No address: picked up at the showroom, or not given.",
    parcels: "Parcels",
    noParcels: "Not packed yet.",
    parcel: (n: string) => `Parcel ${n}`,
    packed: (when: string) => `Packed ${when}`,
    shipped: (when: string) => `Sent ${when}`,
    delivered: (when: string) => `Delivered ${when}`,
    cancelledParcel: (when: string) => `Cancelled ${when}`,
    tracking: (number: string) => `Tracking ${number}`,
    notes: "Notes and calls",
    noNotes: "No notes or COD calls yet.",
    call: (outcome: string) => `COD call: ${outcome}`,
    by: (who: string, when: string) => `${who} · ${when}`,
    history: "History",
    noHistory: "No changes recorded yet.",
    historyFailed: "The history could not be loaded.",
    actions: "Work on this order",
    actionsHelp:
      "These steps are not in the new admin yet. Each button opens this order in the old admin, where its box is.",
    oldAdmin: " (opens the old admin)",
    oldAdminShort: "· old admin",
    openOld: "Open in the old admin",
    noOldAdmin: "The old admin's address is not set for this shop.",
    // Writing a COD call or a staff note (issue 2405).
    codForm: {
      title: "COD confirmation call",
      help: "Phone the customer before sending a Cash on Delivery order, then record what they said.",
      result: "Call result",
      choose: "Choose a result…",
      note: "Call note (optional)",
      noteHelp: "Only staff see this.",
      save: "Save call",
      saved: "Call saved.",
    },
    noteForm: {
      label: "Add a note",
      help: "Only staff see notes. A note cannot be changed or removed once added.",
      save: "Add note",
      saved: "Note added.",
    },
    saving: "Saving…",
    tooLong: (max: string) => `Too long: at most ${max} characters.`,
    writeFailed: {
      forbidden: "Your role does not allow this.",
      notFound: "This order no longer exists.",
      other:
        "Not saved. What you typed is kept: try again, and if it keeps happening, tell our support.",
    },
    // The order's invoice (issue 2406): a PDF in a new tab, from the shop's business details.
    invoice: "Print the invoice",
    invoiceBn: "Invoice in বাংলা",
    invoiceHelp: "Opens the invoice as a PDF in a new tab. Print it from there.",
    act: {
      pack: "Pack",
      booking: "Book the courier",
      returns: "Returns and refunds",
    },
  },
} as const;

/** The invoice's tab when there is no PDF to show (issue 2406): one plain sentence. */
export const FILE_FAILED = {
  forbidden: "Your role does not allow this.",
  notFound: "This order was not found, so there is no invoice. Close this tab.",
  other: "The invoice could not be made just now. Close this tab and try again.",
  refused: "Open the invoice again from the order.",
} as const;

// --- Product screen: quantity prices (issue 2366) ---
/** Lower prices from a number of pieces up (the Medusa admin's "Bulk prices"). Amounts come formatted. */
export const QUANTITY_PRICES = {
  title: "Quantity prices",
  titleOf: (variant: string) => `Quantity prices · ${variant}`,
  help: "A lower price for each piece when a customer buys more. Each row runs from its number of pieces up to the next row. The cart charges it by itself, and the product page shows the table.",
  onePrice: "1 piece",
  noBase: "This variant has no price yet. Set the cash price first, then add quantity prices.",
  none: "No quantity prices: every customer pays the normal price.",
  from: "From",
  pieces: "pieces",
  columnPieces: "From (pieces)",
  columnPrice: "Price each (৳)",
  quantityLabel: (n: number) => `Row ${n}: from how many pieces`,
  amountLabel: (n: number) => `Row ${n}: price each (whole taka)`,
  each: "each",
  remove: (n: number) => `Remove row ${n}`,
  add: "Add a quantity price",
  max: (n: number) => `At most ${n} rows.`,
  save: "Save quantity prices",
  less: (taka: string, pct: number) => `${taka} less each (−${pct}%)`,
  example: (pieces: number, total: string) => `${pieces} pieces: ${total} in all`,
  suggestQuantity: "Usual quantities",
  suggestAmount: "Suggested prices",
  problem: {
    quantityInvalid: "Whole pieces, from 2 up to 1,00,000.",
    quantityNotRising: "Must be more pieces than the row above.",
    amountInvalid: "Whole taka, above 0.",
    amountNotFalling: "Must be lower than the price above it.",
  },
  fixFirst: "Fix the marked rows, then save.",
  rowLow: (lowest: string) =>
    `Below cost plus the minimum margin. Lowest that keeps it: ${lowest}.`,
  refusedTitle: "The shop refused these prices",
  refused: "Load them again, check and save.",
  loading: "Loading quantity prices…",
  loadError: "The quantity prices could not be loaded.",
  staleTitle: "The latest prices could not be read",
  staleBody: "The price of one piece and the rows may be old. What you typed stays. Try again.",
  retry: "Retry",
  readOnly: "Your role can see quantity prices but not change them.",
  lists: {
    offTitle: "Customers do not pay these prices",
    off: (title: string) =>
      `The price list of this card, “${title}”, is switched off. To switch it on, open it in the old admin under Price Lists and set its status to Active. Not sure? Ask the Owner or our support.`,
    ended: (title: string, when: string) =>
      `The price list of this card, “${title}”, ended on ${when}. To use the prices again, open it in the old admin under Price Lists and change its end date. Not sure? Ask the Owner or our support.`,
    offEnded: (title: string, when: string) =>
      `The price list of this card, “${title}”, is switched off, and it ended on ${when}. To use the prices again, open it in the old admin under Price Lists, set its status to Active and change its end date. Not sure? Ask the Owner or our support.`,
    own: (title: string, terms: string) =>
      `The prices in this card are in the price list “${title}”: ${terms}.`,
    other: (title: string, terms: string) =>
      `Another quantity price list has prices for this variant too: “${title}” (${terms}). They are not in this card. To see or change them, open that list in the old admin under Price Lists.`,
    everyone: "for every customer",
    some: "only for some customers or one region",
    groups: (names: readonly string[]) =>
      `only for the customer group${names.length > 1 ? "s" : ""} ${names.join(", ")}`,
    from: (when: string) => `from ${when}`,
    until: (when: string) => `until ${when}`,
    fromUntil: (from: string, until: string) => `from ${from} until ${until}`,
    noEnd: "no end date",
  },
  restricted:
    "At least one of these prices is for one customer group or one region only, so they cannot be changed here. To keep that price, or if you are not sure which one it is, remove nothing and ask the Owner or our support. To remove it, in the old admin: open “Bulk pricing” under Price Lists and press “Edit prices” in the Products box. Press the small icon in the price cell of the variant, remove the row with its X and press “Save”, then save the page too. After that you can change the prices here again. Prices in this card are for every customer: do not type the price of one group here.",
} as const;

/**
 * A customer with an account but no email who forgot the password (issue 2000): the Owner has the
 * shop send a link that adds the address. Texts as in the old admin's card.
 */
export const EMAIL_RECOVERY = {
  title: "Forgot the password, no email",
  intro:
    "This account has no email, so the customer cannot get a new password. After the two checks below, the shop sends a link to the customer's email address. The address is added only when the customer opens that link and enters the mobile number they sign in with. After that, they press “Forgot password?” on the login page of the shop.",
  called: "I called the number of this account myself and spoke to the customer",
  proof: "Second check",
  proofs: {
    recent_order: "They described a recent order",
    id_with_name: "They showed an ID with the name on this account in the showroom",
  },
  checkHelp:
    "Someone who calls you is not enough: call the number yourself. Let the customer describe the order, and do not give any details yourself. Do not send a link if the account has no orders and no name, or if the customer no longer has the number. They can order without an account, or make a new account with another mobile number. This number cannot be used to register again.",
  address: "The customer's email address",
  addressHelp: "Read the address back to the customer, letter by letter.",
  invalidAddress: "Enter a full email address, like name@example.com.",
  language: "Language of the email",
  languages: { en: "English", bn: "বাংলা" },
  send: "Send the link",
  sending: "Sending…",
  sent: "The link is sent. Tell the customer: open it within 30 minutes and enter the mobile number you sign in with. If it is not in the inbox, look in the spam folder. When the email shows on this page, call the customer's number once more and tell them. Did they not add it themselves? Tell our support at once.",
  errors: {
    has_email:
      "This account has an email now. The customer can press “Forgot password?” on the login page of the shop.",
    no_password: "This account signs in with Google only, so it has no password to reset.",
    email_in_use: "Another account uses this email address.",
    not_found: "This customer has no account any more. Reload the page.",
    too_many:
      "The link was not sent: a limit for this hour or today is reached (links you sent, links to this address or wrong numbers entered). Try again later.",
    forbidden: "Only the Owner can send this link.",
    invalid: "Check the email address and both checks.",
    unavailable: "The link was not sent. Try again later. If it happens again, tell the developer.",
  },
} as const;

/** Settings → Staff (moved from the old admin's Roles & staff, issue 286). */
export const STAFF_ROLES = {
  title: "Staff & roles",
  meta: "Each person has one role. The role decides what they can see and change.",
  back: "Settings",
  invite: "Invite staff",
  staff: "Staff",
  name: "Name",
  role: "Role",
  place: "Showroom",
  allPlaces: "All",
  twoFactor: "2FA",
  account: "Account",
  activity: "Activity log",
  on: "On",
  off: "Off",
  noRole: "No role yet",
  locked: "Sign-in locked",
  lockedSome: "Locked on some networks",
  you: "You",
  actions: "Actions",
  changeRole: "Change role",
  switchOff: "Switch off",
  switchOn: "Switch on",
  notes: {
    lastOwner: "The only active Owner. Give someone else the Owner role first.",
    developer: "Support access for this account is given in the old admin.",
  },
  more: "Unlock a sign-in, two-factor setups, support access and the roles' rights: old admin",
  waiting: "Waiting invites",
  waitingHelp:
    "People who have not accepted yet. They get the chosen role when they accept; check it above afterwards.",
  expires: "Expires",
  expired: "Expired",
  copyLink: "Copy link",
  resend: "Resend",
  cancelInvite: "Cancel invite",
  form: {
    email: "Email",
    role: "Role",
    chooseRole: "Choose a role",
    location: "Showroom or warehouse",
    chooseLocation: "Choose one",
    allLocations: "All locations",
    noLocations: "Add a showroom or warehouse under Settings → Locations before giving this role.",
    invalidEmail: "Enter a full email address, like name@example.com.",
    send: "Send invite",
    sending: "Sending…",
    save: "Change role",
    saving: "Saving…",
    cancel: "Cancel",
    close: "Close",
    roleFor: (name: string) => `Change the role of ${name}`,
  },
  switchOffAsk: {
    title: (name: string) => `Switch off ${name}?`,
    body: "They are signed out everywhere at once and cannot use the admin until switched on again. Invites they sent that are still pending are cancelled, and their two-factor setup is removed (they set it up again if switched back on).",
    confirm: "Switch off",
  },
  cancelInviteAsk: {
    title: (email: string) => `Cancel the invite for ${email}?`,
    body: "Its link stops working at once. To let this person in later, send a new invite.",
    confirm: "Cancel invite",
    keep: "Keep it",
  },
  done: {
    invited: (email: string) => `Invite sent to ${email}.`,
    noEmail:
      "No email was sent: email isn't set up or is switched off. Copy the link under “Waiting invites” and send it yourself.",
    noEmailAsk:
      "No email was sent: email isn't set up or is switched off. Only the Owner can copy the link of this invite.",
    resent: "Invite sent again.",
    cancelled: "Invite cancelled.",
    copied: "Link copied. Send it only to this person: it works once.",
    roleChanged: "Role changed.",
    switchedOff: "Account switched off.",
    switchedOn: "Account switched on.",
  },
  errors: {
    forbidden: "Your role does not allow this.",
    invalid: "This was not accepted. Check the email, the role and the location, then try again.",
    gone: "This invite is no longer waiting. Reload the page.",
    copy: "The link could not be copied. Try again, or use another browser.",
    unavailable: "Nothing was changed: the shop's server did not answer. Try again.",
  },
} as const;

/** Apps & integrations (issue 576, B07 149:2674): read only; set up in the old admin. */
export const APPS = {
  title: "Apps & integrations",
  meta: (available: number, on: number) =>
    `What the shop is connected to · ${available} listed · ${on} on`,
  note: "Keys are added and changed in the old admin. This page shows only whether something is set up, never a key.",
  all: "All",
  filter: "Show",
  categories: {
    payments: "Payments",
    couriers: "Couriers",
    messaging: "Messaging",
    marketing: "Marketing",
    analytics: "Analytics & SEO",
    security: "Security",
  },
  states: {
    connected: "Connected",
    untested: "Set up, not tested yet",
    attention: "Needs a look",
    off: "Not set up",
  },
  tested: (day: string) => `Last test ${day}`,
  where: {
    "/settings/business": "Set up in the old admin: Settings → Business & legal → Integrations",
    "/seo": "Set up in the old admin: SEO",
  },
  open: (name: string) => `Open ${name} in the old admin`,
  indexnow: "IndexNow",
  feeds: "Product feeds (Google, Meta)",
  lines: {
    email: "Order and account emails",
    search_console: "Search queries and indexing",
    bing_webmaster: "Bing search data",
    cloudflare_access: "Staff sign-in to the admin",
    ga4: "Visits and sales, with Consent Mode",
    meta: "Pixel and Conversions API",
    pathao: "Book, track, COD settlement",
    steadfast: "Book, track, COD settlement",
    redx: "Book, track, COD settlement",
    ecourier: "Book, track, COD settlement",
    indexnow: "Tells search engines about new and changed pages",
    feeds: "Product listings for Merchant Center and Meta",
  } as Record<string, string>,
  empty: {
    title: "Nothing to show for your role",
    description: "Your role cannot see the shop's integrations. Ask the Owner if you need them.",
  },
  noneHere: "No apps in this group.",
} as const;

/** Orders → Shipments and Courier performance (issue 581, B14 176:2543). */
export const SHIPMENTS = {
  title: "Shipments",
  meta: "Every packed parcel and where it is now, last packed first. Store pickups are not here.",
  range: (from: string, to: string) =>
    from === to ? `Parcels packed on ${from}.` : `Parcels packed ${from} – ${to}.`,
  rangeFrom: (from: string) => `Parcels packed since ${from}.`,
  rangeTo: (to: string) => `Parcels packed until ${to}.`,
  rangeHelp: "Your role sees up to 31 days at a time and the first 200 parcels of a list.",
  ownLocation: "Your role sees the parcels packed at your own location.",
  capped:
    "Only the newest 1,000 parcels of these days are counted and listed. Choose a shorter range of dates.",
  tabsLabel: "Where the parcels are",
  tabs: {
    all: "All",
    waiting: "Waiting for a courier",
    booked: "Booked",
    on_the_way: "On the way",
    on_hold: "On hold",
    failed: "Failed attempt",
    returning: "Returned or cancelled",
    delivered: "Delivered",
  },
  /** The exact step, where the courier or our staff said it. */
  status: {
    packed: "Booked, waiting for pickup",
    handed_to_courier: "Handed to courier",
    in_transit: "In transit",
    at_hub: "At the courier hub",
    out_for_delivery: "Out for delivery",
    delivered: "Delivered",
    failed_attempt: "Delivery attempt failed",
    returning: "Coming back to the shop",
    returned: "Returned to the shop",
    cancelled: "Cancelled at the courier",
  },
  notArrived: { came_back: "Came back to the shop", lost: "Lost" },
  courierSays: (words: string) => `Courier says: ${words}`,
  test: "Test booking",
  testHelp: "Booked on the courier's test server: no real parcel.",
  unclear: "Booking not certain",
  unclearHelp: "The courier may have this parcel already. Check its website before booking again.",
  byHand: "Sent by hand",
  carriedBy: (who: string) => `Carried by ${who}`,
  parcelOf: (n: string, count: string) => `Parcel ${n} of ${count}`,
  filters: {
    label: "Filter parcels",
    courier: "Courier",
    courierAll: "Any courier",
    courierNone: "No courier yet",
    from: "Packed from",
    to: "Packed until",
    counted: "Only parcels counted in Courier performance",
    clear: "Clear filters",
  },
  countedHelp:
    "Not shown now: parcels that still wait for a courier, test bookings, and bookings cancelled before the courier picked the parcel up.",
  cash: {
    title: "Cash on its way",
    couriers: "Couriers still have to collect",
    own: "Our own team still has to collect",
    help: "From customers, for the parcels that are booked, on the way, on hold or had a failed attempt. It follows the courier and the dates above, not the tab.",
    unsure: (n: number, text: string) =>
      n === 1
        ? "1 parcel is not in it: amount not certain"
        : `${text} parcels are not in it: amount not certain`,
    tests: (n: number, text: string) =>
      n === 1 ? "1 test booking is not in it" : `${text} test bookings are not in it`,
  },
  columns: {
    parcel: "Order",
    courier: "Courier or tracking",
    customer: "Customer",
    cash: "Cash to collect",
    status: "Status",
    updated: "Last change",
  },
  cod: { test: "Test, no cash", unsure: "Check the order", none: "No cash" },
  track: (number: string) => `Track ${number}`,
  select: {
    page: "Select all parcels on this page that can have a label",
    row: (parcel: string) => `Select parcel ${parcel}`,
  },
  labels: {
    region: "Print labels",
    selected: (n: number, text: string) =>
      n === 1 ? "1 parcel selected" : `${text} parcels selected`,
    small: "Labels 100 × 150 mm",
    a4: "Labels on A4",
    bangla: "in বাংলা",
    help: "Prints every packed parcel of these orders that is not delivered yet.",
    clear: "Clear the selection",
  },
  /** The tab that did not get the labels' PDF. */
  labelsFailed: {
    forbidden: "Your role does not print labels for one of these parcels. Close this tab.",
    notFound: "These orders were not found, so there are no labels. Close this tab.",
    other: "The labels could not be made just now. Close this tab and try again.",
    refused: "Open the labels again from Shipments.",
  },
  more: {
    title: "Work on parcels",
    help: "Booking a courier, tracking numbers and what happened to a parcel are still entered in the old admin.",
    book: "Book and update parcels",
    cash: "Record courier cash",
    returns: "Orders with a return",
  },
  empty: {
    title: "No parcels here yet",
    description: "A parcel appears here as soon as an order is marked as packed.",
  },
  emptyTab: "No parcels here.",
  noMatch: {
    title: "No parcels match these filters",
    description: "Change the courier or the dates, or clear them.",
  },
  beyondCap: {
    title: "Your role sees the first 200 parcels of a list",
    description: "Choose a courier or a shorter range of dates to reach older ones.",
    action: "Back to the first page",
  },
  performance: {
    title: "Courier performance",
    back: "Shipments",
    range: (from: string, to: string) => `Parcels packed in the last 30 days, ${from} – ${to}.`,
    capped:
      "There were more than 1,000 parcels in these days. Only the newest 1,000 are counted here.",
    columns: {
      courier: "Courier",
      parcels: "Parcels",
      delivered: "Delivered",
      days: "Time to deliver",
      failed: "Failed attempt",
      returned: "Returned or lost",
    },
    noCourier: "No courier written down",
    outOf: (n: string, of: string) => `${n} of ${of}`,
    percent: (p: string) => `${p}%`,
    underOnePercent: "under 1%",
    overNinetyNine: "over 99%",
    open: (n: string) => `${n} not finished`,
    allFinished: "All finished",
    noneFinished: "None finished yet",
    noneSent: "None sent yet",
    lost: (n: string) => `${n} lost`,
    days: (d: string) => (d === "1" ? "1 day" : `${d} days`),
    underOneDay: "Under 1 day",
    fromParcels: (n: number, text: string) => (n === 1 ? "1 parcel" : `average of ${text} parcels`),
    notKnown: "Not known",
    partly: "Newest status only",
    show: (what: string, courier: string) => `${what}, ${courier}: show these parcels`,
    meaning: {
      title: "What is counted",
      lines: [
        "Parcels: packed in these 30 days and given to a courier or to our own team, or booked. Not counted: parcels that still wait for a courier, store pickups, test bookings and cancelled bookings.",
        "Cancelled booking: cancelled before the courier picked the parcel up. Where the shop does not know if it was picked up, it is a cancelled booking too. It counts for no courier.",
        "Finished: delivered, or returned or lost. The rest is still booked, on the way, on hold or waits for another attempt.",
        "Delivered: our staff marked the parcel as delivered, or the courier's system said so. Shown out of the finished parcels.",
        "Returned or lost: it is coming back, came back, was lost, or was cancelled after the courier picked it up. Products that a customer sends back after the delivery are not here.",
        "Time to deliver: from the moment the parcel was marked as sent, or was booked through the courier's system, to delivered. A parcel marked late makes the time longer than it was.",
        "Failed attempt: parcels with at least one failed attempt on record, out of those that left the shop. A later delivery does not remove it.",
        "Not shown yet: how many parcels came on time, and how long a courier takes to pay out the cash on delivery.",
      ],
      partly:
        "Where it says “Newest status only”, parcels were booked through the courier's system. The shop keeps only the newest status of those, so a failed attempt before it is missing from the figure.",
      percent:
        "A percentage is shown from 10 parcels on: below that, one parcel changes it too much.",
    },
    tests: (n: number, text: string) =>
      n === 1 ? "1 test booking is not counted." : `${text} test bookings are not counted.`,
    cancelled: (n: number, text: string) =>
      n === 1
        ? "1 booking cancelled before pickup. It is not counted."
        : `${text} bookings cancelled before pickup. They are not counted.`,
    empty: {
      title: "No parcels sent in the last 30 days",
      description: "The figures appear when parcels are given to a courier.",
    },
  },
} as const;

/** Reviews & Q&A (issue 427, A11 145:1163). */
export const REVIEWS = {
  title: "Reviews & Q&A",
  meta: "An approved review and an answered question show on the product page. Answers can also go in the product FAQ.",
  settings: "Settings",
  settingsNote: " for reviews and questions on the shop (opens the old admin in a new tab)",
  tabsLabel: "Reviews and questions",
  tabs: {
    pending: "Pending reviews",
    unanswered: "Unanswered questions",
    published: "Published",
    hidden: "Hidden",
    blocked: "Blocked customers",
  },
  kind: { label: "Show", reviews: "Reviews", questions: "Questions" },
  search: "Search",
  searchHelp: "Words in the text, or a product",
  list: { reviews: "Reviews", questions: "Questions", blocks: "Blocked customers" },
  empty: {
    pending: {
      title: "No reviews are waiting",
      description: "New reviews come here to be approved.",
    },
    unanswered: {
      title: "No questions are waiting",
      description: "New questions from product pages come here to be answered.",
    },
    published: {
      title: "Nothing published yet",
      description: "Approved reviews and answered questions are listed here.",
    },
    hidden: {
      title: "Nothing is hidden",
      description: "What you take off the product page is kept here, so you can show it again.",
    },
    blocked: {
      title: "No one is blocked",
      description: "Customers you stop from writing reviews and questions are listed here.",
    },
  },
  noMatch: { title: "Nothing matches", description: "Try other words, or clear the search." },
  clear: "Clear search",
  bulk: {
    selectAll: (n: number) => `Select the reviews on this page (up to ${n} at a time)`,
    select: (who: string) => `Select the review by ${who}`,
    approve: "Bulk approve",
    approveN: (n: number) => `Bulk approve (${n})`,
    hint: "Tick the reviews to approve first",
    done: (n: number) => (n === 1 ? "1 review approved." : `${n} reviews approved.`),
    // Toasts are one line: short enough to be read whole.
    changed: (n: number) => `${n} not approved: changed meanwhile.`,
    failed: (n: number) => `${n} not approved. Try again.`,
  },
  customer: "Customer",
  on: "on",
  noProduct: "a product that is no longer in the shop",
  rated: (n: number) => `Rated ${n} out of 5`,
  verified: "Verified buyer",
  blocked: "Blocked",
  nameHidden: "Customers see “Customer”, not this name",
  status: { rejected: "Rejected", hidden: "Hidden" } as Record<string, string>,
  question: "Question",
  askedBy: "asked by",
  shopReply: "Reply from the shop",
  answerBy: (who: string) => `Answer from ${who}`,
  theShop: "the shop",
  inFaq: "In the product FAQ",
  actions: {
    approve: "Approve",
    reply: "Reply publicly",
    editReply: "Edit reply",
    removeReply: "Remove reply",
    hide: "Hide",
    publish: "Publish answer",
    editAnswer: "Edit answer",
    remove: "Delete",
    block: "Block customer",
    unblock: "Unblock",
    /** For screen readers: which review or question the button is for. */
    of: (action: string, what: string) => `${action}: ${what}`,
  },
  form: {
    reply: "Public reply",
    replyHelp: "Everyone can read it under the review.",
    approveReply: "Approve with this reply",
    saveReply: "Save reply",
    answer: "Answer",
    answerHelp: "Everyone can read it on the product page.",
    as: "Answer as",
    shop: (name: string) => `The shop (${name})`,
    staff: (name: string) => `My name (${name})`,
    staffNone: "My name (not in your profile)",
    staffHelp: "To answer under your own name, add it to your profile in the old admin.",
    shownAs: (name: string) => `Customers will see: ${name}`,
    faq: "Show in the product FAQ",
    saveAnswer: "Save answer",
    cancel: "Cancel",
  },
  stale: {
    changed:
      "This changed while you were writing. The card shows how it is now. Your text is still in the box, but it is not saved.",
    gone: "This left the list while you were writing, so your text is not saved. Copy it if you still need it.",
    keep: "Go on with my text",
    drop: "Drop my text",
  },
  dropAsk: {
    title: "Drop what you typed?",
    body: "Your text is not saved and will be lost.",
    confirm: "Drop it",
    /** Under the question before Delete. */
    also: "What you typed here is lost as well.",
  },
  removeAsk: {
    title: "Delete this for good?",
    body: "It leaves the shop and this list and cannot be brought back. To take it off the page and keep it, use Hide.",
    /** For a role that can block: once everything they sent is deleted, there is no way to. */
    blockFirst: "To block this customer as well, do that first.",
    confirm: "Delete",
  },
  blockAsk: {
    title: (who: string) => `Block ${who}?`,
    body: "They can no longer write reviews or ask questions, and are not told why. What they sent before stays here. You can unblock them under Blocked customers.",
    confirm: "Block",
  },
  unblockAsk: {
    title: (who: string) => `Unblock ${who}?`,
    body: "They can write reviews and ask questions again.",
    confirm: "Unblock",
  },
  cancel: "Cancel",
  close: "Close",
  columns: { customer: "Customer", since: "Blocked on", actions: "Actions" },
  blockedHelp:
    "These customers cannot write reviews or ask questions. What they sent before stays in the lists.",
  done: {
    approved: "Review approved.",
    replied: "Reply saved.",
    replyRemoved: "Reply removed.",
    hidden: "Hidden. It is not on the product page.",
    answered: "Answer published.",
    answerSaved: "Answer saved.",
    removed: "Deleted.",
    blocked: "Customer blocked.",
    unblocked: "Customer unblocked.",
    alreadyBlocked: "Someone else blocked this customer already.",
    alreadyUnblocked: "Someone else unblocked this customer already.",
  },
  errors: {
    session: SIGN_IN_ERRORS.expired,
    // These two are toasts, one line each.
    changed: "Not saved: someone else changed it first.",
    gone: "Not saved: it was deleted meanwhile.",
    forbidden: "Your role does not allow this.",
    invalid: "The shop did not accept this, and nothing was saved. The list is up to date again.",
    unavailable:
      "The shop's server did not answer. Check in the list whether it was saved before you try again.",
  },
} as const;

// --- Catalogue → Categories & filters (issue 391, A06) ---
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
export const CATEGORIES = {
  title: "Categories & filters",
  meta: "The category tree, each category's page, its filters and the filter pages Google may index.",
  back: "Products",
  readOnly: "You can look at the categories. Your role cannot change them.",
  reorder: "Reorder",
  reorderDone: "Done",
  reorderHelp:
    "Drag a category, or use its arrows, to change the order in the shop's menus. Each move is saved at once. “Move” puts it under another main category, or makes it one. A main category with sub-categories of its own cannot go under another.",
  add: "Add category",
  tree: {
    title: "Category tree",
    empty: {
      title: "No categories yet",
      description: "Add the first one, then put products in it.",
    },
    products: (n: string) => `${n} products`,
    countHelp: "Products, drafts included, with those of the sub-categories.",
    noCounts: "The product counts could not be loaded.",
    old: "The tree could not be read again, so it may be out of date.",
    oldAction: "Load again",
    hidden: "Hidden",
    toggle: (name: string) => `Sub-categories of ${name}`,
    up: (name: string) => `Move ${name} up`,
    down: (name: string) => `Move ${name} down`,
    move: "Move",
    moveLabel: (name: string) => `Move ${name} to another place in the tree`,
    moved: (name: string, place: number, of: number) => `${name} is now number ${place} of ${of}.`,
    movedTo: (name: string, parent: string) => `${name} is now under ${parent}.`,
    movedTop: (name: string) => `${name} is now a main category.`,
  },
  moveAsk: {
    title: (name: string) => `Move ${name}`,
    to: "Put it under",
    choose: "Choose a place",
    top: "No category: make it a main category",
    onlyTop:
      "It has sub-categories of its own. The shop shows two levels, so it can only become a main category.",
    confirm: "Move category",
    cancel: "Cancel",
    close: "Close",
  },
  address: {
    title: "The page's address changes",
    from: "Now",
    to: "New",
    redirect:
      "Within a minute the old address sends visitors and Google on to the new one by itself. Google needs some days to follow, and its place in the results can move meanwhile.",
    below: (n: number) =>
      `The addresses of its ${n} ${plural(n, "sub-category", "sub-categories")} change with it, in the same way.`,
    filterPages: "The addresses of its filter pages change in the same way.",
  },
  notFound: {
    title: "This category is not there any more",
    description: "Somebody may have deleted it. Choose another one from the tree.",
  },
  page: {
    open: "Open in the shop",
    newTab: "(opens in a new tab)",
    hidden: "Hidden: the shop does not show this page.",
    deep: "The shop has pages for two levels. This is the third, so it has no page of its own; its products show on the pages above it.",
    oldAdmin: "Old admin",
  },
  details: {
    title: "Name and address",
    name: "Name",
    nameHelp: "The page's heading (H1) and its name in the menus.",
    nameRequired: "Write a name.",
    handle: "Page address",
    handleNow: (path: string) => `The page is at ${path}`,
    handleNew: (path: string) => `The page moves to ${path}. Saving asks first.`,
    handleRequired: "Write an address.",
    handleCharacters: "Use only letters, digits and dashes, for example ip-cameras.",
    handleRefused:
      "This address was not accepted. A page of the shop itself, a product or another category has it. Choose another one.",
    shown: "Shown in the shop",
    shownHelp: "Off: its page and its sub-categories' pages are gone from the shop and its menus.",
    parentHidden: "A category above it is hidden, so the shop does not show this one either.",
  },
  ask: {
    addressTitle: (name: string) => `Change the address of ${name}?`,
    hideTitle: (name: string) => `Hide ${name} from the shop?`,
    hide: "Its page and the pages of its sub-categories can no longer be opened, and Google drops them after its next visit. The products stay in the shop.",
    saveAddress: "Change address",
    saveHide: "Hide category",
    cancel: "Cancel",
    close: "Close",
  },
  adding: {
    help: "It starts hidden. Write its page first, then switch on “Shown in the shop”.",
    parent: "Under",
    handle: "Page address (optional)",
    handleHelp: "Left empty, it is made from the name.",
    refused:
      "Not added. A page of the shop itself, a product or another category has this address, or it has no letters or digits. Type another one.",
    done: (name: string) => `${name} was added. It is hidden for now.`,
    confirm: "Add category",
  },
  fix: "Correct the marked fields, then save again.",
  text: {
    title: "Page content",
    help: "What shoppers and Google read on this page. Plain text. A language left empty shows nothing in that language. Only the Bangla name is different: without it the English name is shown.",
    nameBn: "Name in Bangla",
    nameBnHelp: "The heading and menu name on the Bangla site. Empty: the English name is used.",
    intro: "Intro (English)",
    introBn: "Intro (বাংলা)",
    introHelp: "A few lines under the name.",
    bottomHeading: "Heading under the products (English)",
    bottomHeadingBn: "Heading under the products (বাংলা)",
    bottomText: "Text under the products (English)",
    bottomTextBn: "Text under the products (বাংলা)",
    bottomHelp: "A heading needs its text in the same language, and a text its heading.",
    faqs: "Questions and answers",
    faqsHelp: (max: number) =>
      `Up to ${max}, under the products and for Google. A question needs its answer in the same language.`,
    question: (n: number) => `Question ${n} (English)`,
    questionBn: (n: number) => `Question ${n} (বাংলা)`,
    answer: (n: number) => `Answer ${n} (English)`,
    answerBn: (n: number) => `Answer ${n} (বাংলা)`,
    faqGroup: (n: number) => `Question ${n}`,
    addFaq: "Add a question",
    removeFaq: (n: number) => `Remove question ${n}`,
  },
  seo: {
    title: "Search appearance (SEO)",
    help: "Leave a field empty and the shop writes it, from the category's name and its number of products.",
    seoTitle: "Title tag (English)",
    seoTitleBn: "Title tag (বাংলা)",
    description: "Search description (English)",
    descriptionBn: "Search description (বাংলা)",
    image: "Sharing image",
    imageHelp:
      "Shown when the page is shared. An https:// link, or a path on this shop such as /media/photo.jpg.",
  },
  menus: {
    title: "Menus and notes",
    featured: "Show as a tile on the home page",
    featuredHelp: "With no category switched on, the home page shows the main categories.",
    icon: "Icon",
    iconHelp: "On category tiles and in the phone menu.",
    noIcon: "No icon (a plain grid is shown)",
    group: "Menu group (English)",
    groupBn: "Menu group (বাংলা)",
    groupBnHelp: "Empty: the Bangla menu shows the English heading.",
    groupHelp:
      "The column heading in the big menu under which this sub-category is listed. Empty: “Categories”.",
    note: "Note beside the name (English)",
    noteBn: "Note beside the name (বাংলা)",
    noteHelp: "A few words such as an offer. Empty: no note.",
    answer: "Price list answer (English)",
    answerBn: "Price list answer (বাংলা)",
    answerHelp:
      "The short answer on top of this category's price list. Empty: written from the real prices.",
  },
  count: (n: number, max: number) => `${n} / ${max}`,
  problems: {
    too_long: "Too long to save: shorten it.",
    html: "Plain text only, no HTML tags.",
    both: "Write both, or leave both empty.",
    og_image: "Use an https:// link, or a path on this shop such as /media/photo.jpg.",
    invalid: "This value cannot be saved. Check it.",
  },
  filters: {
    title: "Filter attributes",
    help: "The filters beside the products, in this order. Brand, price and stock are always there.",
    empty: "No filters here yet.",
    on: (name: string) => `Show the filter ${name}`,
    display: (name: string) => `How the filter ${name} looks`,
    displays: { checkbox: "Tick boxes", range: "Slider", chip: "Buttons" },
    hidden: "Not shown",
    up: (name: string) => `Move the filter ${name} up`,
    down: (name: string) => `Move the filter ${name} down`,
    remove: (name: string) => `Remove the filter ${name}`,
    add: "Add a filter",
    choose: "Choose a specification",
    moved: (name: string, place: number, of: number) => `${name} is now number ${place} of ${of}.`,
    ask: {
      title: (name: string) => `Remove the filter ${name}?`,
      body: "Shoppers can no longer filter this category by it. The products keep their values, and you can add it again.",
      confirm: "Remove filter",
      cancel: "Cancel",
      close: "Close",
    },
  },
  pages: {
    title: "Filter pages that Google may index",
    help: "Only these combinations have an address of their own. The sitemap has those that are open to Google and have products. Google is told to leave every other filter combination out.",
    empty: "No filter pages for this category.",
    page: "Filter page",
    address: "Address",
    demand: "Searches a month",
    unknown: "—",
    status: "Status",
    statuses: { indexed: "Open to Google", noindex: "Hidden from Google", off: "Not in the shop" },
    action: "Change",
    hide: "Hide from Google",
    show: "Let Google index it",
    edit: "Add a filter page or edit its text in the old admin",
  },
  errors: {
    place:
      "Not moved. At that place its address would be that of a page of the shop itself or of a product. Change its page address first.",
    tree: "The tree changed meanwhile, so this move was not saved. You see the tree as it is now: move the category again.",
    filters:
      "The filters changed meanwhile, so nothing was saved. You see them as they are now: make your change again.",
    busy: "Another save of the categories is still running. Nothing was saved: try again in a moment.",
    forbidden: "Your role does not allow this. Nothing was saved.",
    unavailable:
      "The shop's server did not answer, so we do not know if this was saved. Load the page again and check.",
    error: "This was not saved. Load the page again; if it keeps happening, tell our support.",
  },
  conflict: {
    title: "Someone else changed this category meanwhile",
    body: "Nothing was saved. Load again shows their change, but everything you typed for this category and did not save is then lost: copy it first if you need it.",
    action: "Load again",
  },
} as const;

/** Insights, the sales report (issue 452). */
export const INSIGHTS = {
  title: "Insights",
  meta: (from: string, to: string, beforeFrom: string, beforeTo: string) =>
    `${from} – ${to}, compared with ${beforeFrom} – ${beforeTo}`,
  download: "Download CSV",
  fileName: (from: string, to: string) => `sales-${from}-to-${to}.csv`,
  filters: {
    label: "Report period",
    period: "Period",
    periods: {
      "7": "Last 7 days",
      "30": "Last 30 days",
      "90": "Last 90 days",
      "365": "Last 12 months",
      month: "This month",
      last_month: "Last month",
      custom: "Choose dates",
    },
    from: "From",
    to: "To",
    tooLong: (days: string) => `Choose at most ${days} days.`,
    reversed: "The first day must come before the last.",
  },
  tiles: {
    label: "Sales",
    orders: "Orders",
    revenue: "Revenue",
    average: "Average order",
  },
  help: "Orders placed in the period, without cancelled ones. Revenue is what those orders total: products, delivery and fees, after discounts. Returns are not taken off.",
  change: {
    up: (pct: string, before: string) => `Up ${pct}% from ${before}`,
    down: (pct: string, before: string) => `Down ${pct}% from ${before}`,
    same: (before: string) => `Same as before (${before})`,
    none: "Nothing in the period before",
  },
  status: {
    title: "Orders by status",
    help: "Every order placed in the period, cancelled ones too, at the stage it is at now.",
    names: {
      new: "New",
      paid: "Paid",
      packed: "Packed",
      shipped: "Shipped",
      delivered: "Delivered",
      returns: "Returns",
      cancelled: "Cancelled",
    },
  },
  products: { title: "Top products", name: "Product", noName: "A product without a name" },
  brands: { title: "Top brands", name: "Brand", noBrand: "No brand" },
  units: "Units",
  revenue: "Revenue",
  emptyTop: "No products sold in this period.",
  csv: {
    section: "Figure",
    period: "This period",
    before: "Period before",
    from: "From",
    to: "To",
  },
} as const;
