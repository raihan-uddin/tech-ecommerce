import {
  brandContentSchema,
  categoryContentSchema,
  CONTENT_LIMITS,
  CONTENT_MESSAGES,
  CONTENT_STATUSES,
  dhakaToday,
  filterPageSchema,
  productContentSchema,
  productDetailsSchema,
  productSeoSchema,
} from "@technova/clients/content";
import {
  charCount,
  lengthCheck,
  type LengthCheck,
  type LengthTone,
  SERP_DESCRIPTION_CHARS,
  SERP_TITLE_CHARS,
  textChars,
} from "@technova/clients/content-rules";
import type { Text } from "./i18n";
import { issueText, type Issue } from "./settings";

// Form ↔ API conversion for the page-content widgets (issues 309, 304, 303): the metadata keys the
// storefront reads. The forms are checked with the schemas the server uses on save
// (`@technova/clients/content`), so a widget refuses what the server would refuse.

/**
 * `charCount`: how many characters a reader sees (an emoji or a Bangla letter with its signs and
 * joined consonants is one). The counters, the preview and the save check all count with it.
 */
export { charCount, CONTENT_LIMITS, dhakaToday, lengthCheck };
export type { LengthTone };

type Meta = Record<string, unknown> | null | undefined;
export type Pair = { en: string; bn: string };

const str = (v: unknown) => (typeof v === "string" ? v : "");
const pair = (v: unknown): Pair => {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  return { en: str(o.en), bn: str(o.bn) };
};

// --- SEO overrides (product and category metadata) ---

export const SEO_TEXT_KEYS = [
  "seo_title",
  "seo_title_bn",
  "seo_description",
  "seo_description_bn",
  "og_image",
] as const;
export type SeoText = Record<(typeof SEO_TEXT_KEYS)[number], string>;

/** About what a search result shows before it is cut; longer text is saved, up to the hard limit. */
export const SEO_SHOWN = { title: SERP_TITLE_CHARS, description: SERP_DESCRIPTION_CHARS } as const;
/** The lengths a search title and description are judged by: `shown` warns, `max` is refused. */
export const SEO_LENGTHS = {
  title: { shown: SEO_SHOWN.title, max: CONTENT_LIMITS.seo_title },
  description: { shown: SEO_SHOWN.description, max: CONTENT_LIMITS.seo_description },
} as const;

/**
 * The few words a counter adds beside its number when the save would refuse the text (issue 1648):
 * the hard limit when the counter shows the recommended length, or that the text is too much to
 * save although its count looks fine (the stored-size ceiling). The tone and the reason come from
 * `lengthCheck`, the rule the save uses.
 */
export function lengthNote(
  check: LengthCheck,
  limits: { shown?: number; max?: number },
): Text | undefined {
  if (check.over === "stored") {
    return { en: "too much to save: shorten it", bn: "সেভ করার জন্য বেশি বড়: ছোট করুন" };
  }
  if (check.over === "chars" && limits.shown !== undefined) {
    return { en: `limit ${limits.max}`, bn: `সীমা ${limits.max}` };
  }
  return undefined;
}

/**
 * Text as a search result cuts it (the SERP preview, issue 304): whole words up to `max`
 * characters, then "…". Never cut inside a character (an emoji, a Bangla conjunct). A guide
 * only: nothing is cut on save.
 */
export function serpCut(text: string, max: number): string {
  const chars = textChars(text.replace(/\s+/g, " ").trim());
  if (chars.length <= max) return chars.join("");
  const cut = chars.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).join("").trimEnd()}…`;
}

/**
 * The link line of a search result: "shop.example › bn › dahua-ipc" from the shop's address and
 * the page's path. Without an address (none is set on this installation) it is the path alone.
 */
export function serpUrl(siteUrl: string | null | undefined, path: string): string {
  let host = "";
  try {
    host = siteUrl ? new URL(siteUrl).host : "";
  } catch {
    // not an address: the path alone
  }
  if (!host) return path;
  return [host, ...path.split("/").filter(Boolean)].join(" › ");
}

export function seoTextFromMetadata(metadata: Meta): SeoText {
  const m = metadata ?? {};
  return Object.fromEntries(SEO_TEXT_KEYS.map((k) => [k, str(m[k])])) as SeoText;
}

/** The product's own "hide from Google" switch (`seo_noindex`, saved through the product route). */
export const noindexFromMetadata = (metadata: Meta) => metadata?.seo_noindex === true;

// --- Category page content ---

export type Faq = { q: Pair; a: Pair };
export type CategoryForm = SeoText & {
  /** The page heading in Bangla; the English one is the category's own name. */
  name_bn: string;
  /** Icon-set name; empty shows the generic icon. */
  icon: string;
  /** Mega menu column heading for a sub-category; empty lists it under "Categories". */
  menu_group: Pair;
  /** One of the home page's category tiles. */
  featured: boolean;
  note: string;
  note_bn: string;
  /** The English intro is the category's own description. */
  description: string;
  description_bn: string;
  /** The price list page's quick answer; empty means the page writes its own. */
  price_list_answer: string;
  price_list_answer_bn: string;
  bottom_heading: Pair;
  bottom_text: Pair;
  faqs: Faq[];
};

export const emptyFaq = (): Faq => ({ q: { en: "", bn: "" }, a: { en: "", bn: "" } });
/** A row nobody filled in: it is not sent. */
export const blankFaq = (f: Faq) => ![f.q.en, f.q.bn, f.a.en, f.a.bn].some((s) => s.trim());

export function categoryFormFrom(category: {
  description?: string | null;
  metadata?: Meta;
}): CategoryForm {
  const m = category.metadata ?? {};
  return {
    ...seoTextFromMetadata(m),
    name_bn: str(m.name_bn),
    icon: str(m.icon),
    // An imported group may be one string: the shop shows it in both languages, as `en` does.
    menu_group:
      typeof m.menu_group === "string" ? { en: m.menu_group, bn: "" } : pair(m.menu_group),
    featured: m.featured === true,
    note: str(m.note),
    note_bn: str(m.note_bn),
    description: str(category.description),
    description_bn: str(m.description_bn),
    price_list_answer: str(m.price_list_answer),
    price_list_answer_bn: str(m.price_list_answer_bn),
    bottom_heading: pair(m.bottom_heading),
    bottom_text: pair(m.bottom_text),
    faqs: faqsFrom(m.faqs),
  };
}

/** Saved FAQ rows; a row with nothing readable in it is dropped, as the shop skips it too. */
function faqsFrom(raw: unknown): Faq[] {
  return (Array.isArray(raw) ? raw : [])
    .map((f) => {
      const row = (f && typeof f === "object" ? f : {}) as Record<string, unknown>;
      return { q: pair(row.q), a: pair(row.a) };
    })
    .filter((f) => !blankFaq(f));
}

// --- Brand page content (issue 164) ---

/** The brand page's own text; the intro (`description`) is the brand's own `{en, bn}` field. */
export type BrandForm = SeoText & {
  description: Pair;
  bottom_heading: Pair;
  bottom_text: Pair;
  faqs: Faq[];
  /** Issue 165: the hub's badges, shown only when ticked. */
  official_partner: boolean;
  genuine: boolean;
  /** Series chips: a label and a link to a page of this shop. */
  series: SeriesChip[];
  /** The shop's own best-seller pick: product handles, one per line. */
  best_sellers: string;
};
export type SeriesChip = { label: Pair; href: string };

export const emptySeries = (): SeriesChip => ({ label: { en: "", bn: "" }, href: "" });
/** A chip row nobody filled in: it is not sent. */
const blankSeries = (s: SeriesChip) => ![s.label.en, s.label.bn, s.href].some((v) => v.trim());

function seriesFrom(raw: unknown): SeriesChip[] {
  return (Array.isArray(raw) ? raw : [])
    .map((s) => {
      const row = (s && typeof s === "object" ? s : {}) as Record<string, unknown>;
      return { label: pair(row.label), href: str(row.href) };
    })
    .filter((s) => !blankSeries(s));
}

export function brandFormFrom(brand: { description?: unknown; content?: Meta }): BrandForm {
  const m = brand.content ?? {};
  return {
    ...seoTextFromMetadata(m),
    description: pair(brand.description),
    bottom_heading: pair(m.bottom_heading),
    bottom_text: pair(m.bottom_text),
    faqs: faqsFrom(m.faqs),
    official_partner: m.official_partner === true,
    genuine: m.genuine === true,
    series: seriesFrom(m.series),
    best_sellers: (Array.isArray(m.best_sellers) ? m.best_sellers : [])
      .filter((x) => typeof x === "string")
      .join("\n"),
  };
}

/**
 * What a brand save sends: changed keys only, with the same rules as a category save. Blank
 * chip rows are left out and the pick goes as a list of handles.
 */
export function brandPatch(
  saved: BrandForm,
  form: BrandForm,
): (Omit<Partial<BrandForm>, "best_sellers"> & { best_sellers?: string[] }) | null {
  const send = (f: BrandForm) => ({
    ...f,
    faqs: f.faqs.filter((x) => !blankFaq(x)),
    series: f.series.filter((x) => !blankSeries(x)),
    best_sellers: linesOf(f.best_sellers),
  });
  const patch = changedKeys(send(saved), send(form));
  if (patch && ("bottom_heading" in patch || "bottom_text" in patch)) {
    patch.bottom_heading = form.bottom_heading;
    patch.bottom_text = form.bottom_text;
  }
  return patch;
}

// --- Product page notes ---

export const PRODUCT_LIST_KEYS = [
  "pros",
  "cons",
  "best_for",
  "in_box",
  "compare_with",
  "bought_with",
  // The 360° view's photo links, in turning order (issue 733).
  "view_360",
] as const;
type ListKey = (typeof PRODUCT_LIST_KEYS)[number];
/** The form holds each list as text, one entry per line. */
export type ProductContentForm = Record<ListKey, string> & {
  summary_bn: string;
  take_note: string;
  take_note_bn: string;
  reviewed_by: string;
  reviewed_at: string;
  spec_pdf: string;
  video_url: string;
  /** The name and description on the Bangla page (issue 303). */
  title_bn: string;
  description_bn: string;
  /** The warranty terms in words (needs `catalogue.edit`). */
  warranty_text: string;
  warranty_text_bn: string;
  /** "unique" or "distributor_copy"; "" = nobody marked it. */
  content_status: string;
};

/** One entry per line; blank lines are not entries. */
export const linesOf = (text: string) =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

export function productContentFormFrom(metadata: Meta): ProductContentForm {
  const m = metadata ?? {};
  const lines = (v: unknown) =>
    (Array.isArray(v) ? v : []).filter((x) => typeof x === "string").join("\n");
  return {
    ...(Object.fromEntries(PRODUCT_LIST_KEYS.map((k) => [k, lines(m[k])])) as Record<
      ListKey,
      string
    >),
    summary_bn: str(m.summary_bn),
    take_note: str(m.take_note),
    take_note_bn: str(m.take_note_bn),
    reviewed_by: str(m.reviewed_by),
    reviewed_at: str(m.reviewed_at),
    spec_pdf: str(m.spec_pdf),
    video_url: str(m.video_url),
    title_bn: str(m.title_bn),
    description_bn: str(m.description_bn),
    warranty_text: str(m.warranty_text),
    warranty_text_bn: str(m.warranty_text_bn),
    content_status: (CONTENT_STATUSES as readonly unknown[]).includes(m.content_status)
      ? str(m.content_status)
      : "",
  };
}

/** What a product notes save sends: changed keys only, the lists as arrays. */
export function productContentPatch(saved: ProductContentForm, form: ProductContentForm) {
  const send = (f: ProductContentForm) => ({
    ...f,
    ...(Object.fromEntries(PRODUCT_LIST_KEYS.map((k) => [k, linesOf(f[k])])) as Record<
      ListKey,
      string[]
    >),
  });
  return changedKeys(send(saved), send(form));
}

// --- Product facts (issue 297) ---

/** Text boxes; `features` one per line, `key_specs` one "Name: value" per line. */
export type ProductDetailsForm = {
  model_number: string;
  mpn: string;
  warranty: string;
  features: string;
  key_specs: string;
  needs_photo: boolean;
  featured: boolean;
};

export function productDetailsFormFrom(metadata: Meta): ProductDetailsForm {
  const m = metadata ?? {};
  const specs = m.key_specs && typeof m.key_specs === "object" ? m.key_specs : {};
  return {
    model_number: str(m.model_number),
    mpn: str(m.mpn),
    warranty: typeof m.warranty === "number" && m.warranty > 0 ? String(m.warranty) : "",
    features: (Array.isArray(m.features) ? m.features : [])
      .filter((x) => typeof x === "string")
      .join("\n"),
    // What the product page prints: text and number values only.
    key_specs: Object.entries(specs)
      .filter(([, v]) => typeof v === "string" || typeof v === "number")
      .map(([k, v]) => `${k}: ${v}`)
      .join("\n"),
    needs_photo: m.needs_photo === true,
    featured: m.featured === true,
  };
}

/** "Name: value" lines as an object; a line without a colon keeps an empty value (an error). */
export function specsOf(text: string): Record<string, string> {
  return Object.fromEntries(
    linesOf(text).map((l) => {
      const at = l.indexOf(":");
      return at < 0 ? [l, ""] : [l.slice(0, at).trim(), l.slice(at + 1).trim()];
    }),
  );
}

/** What a product facts save sends: changed keys only. Whole months, or the text as typed. */
export function productDetailsPatch(saved: ProductDetailsForm, form: ProductDetailsForm) {
  const send = (f: ProductDetailsForm) => ({
    model_number: f.model_number.trim(),
    mpn: f.mpn.trim(),
    warranty: /^\d+$/.test(f.warranty.trim()) ? Number(f.warranty) : f.warranty.trim(),
    features: linesOf(f.features),
    key_specs: specsOf(f.key_specs),
    needs_photo: f.needs_photo,
    featured: f.featured,
  });
  return changedKeys(send(saved), send(form));
}

// --- Patches and errors ---

/** The keys of `form` that differ from what is saved; null when nothing changed. */
export function changedKeys<T extends Record<string, unknown>>(
  saved: T,
  form: T,
): Partial<T> | null {
  const patch: Partial<T> = {};
  for (const k of Object.keys(form) as (keyof T)[]) {
    if (JSON.stringify(form[k]) !== JSON.stringify(saved[k])) patch[k] = form[k];
  }
  return Object.keys(patch).length ? patch : null;
}

/**
 * What a category save sends: changed keys only. FAQ rows nobody filled in are left out, and the
 * heading and text under the products always travel together (the shop shows them only as a pair).
 */
export function categoryPatch(
  saved: CategoryForm,
  form: CategoryForm,
): Partial<CategoryForm> | null {
  const patch = changedKeys(saved, { ...form, faqs: form.faqs.filter((f) => !blankFaq(f)) });
  if (patch && ("bottom_heading" in patch || "bottom_text" in patch)) {
    patch.bottom_heading = form.bottom_heading;
    patch.bottom_text = form.bottom_text;
  }
  return patch;
}

/** The schema's own messages in staff words; length and count limits come from `issueText`. */
const MESSAGES: Record<string, Text> = {
  [CONTENT_MESSAGES.no_html]: {
    en: "Plain text only: remove the HTML tags",
    bn: "শুধু সাধারণ লেখা দিন: HTML ট্যাগ বাদ দিন",
  },
  [CONTENT_MESSAGES.public_name]: {
    en: "Enter a person's or team's name, not an email address: customers see it",
    bn: "ব্যক্তি বা টিমের নাম লিখুন, ইমেইল ঠিকানা নয়: গ্রাহকরা এটি দেখেন",
  },
  [CONTENT_MESSAGES.og_image]: {
    en: "Use a link that starts with https://, or a path on this site such as /media/photo.jpg",
    bn: "https:// দিয়ে শুরু লিংক দিন, অথবা এই সাইটের পাথ, যেমন /media/photo.jpg",
  },
  [CONTENT_MESSAGES.spec_pdf]: {
    en: "Use a link that starts with https:// and ends in .pdf",
    bn: "https:// দিয়ে শুরু এবং .pdf দিয়ে শেষ লিংক দিন",
  },
  [CONTENT_MESSAGES.video_url]: {
    en: "Use a YouTube or Vimeo link (https://youtu.be/…, https://vimeo.com/…), or the link of an .mp4 video uploaded to this shop",
    bn: "YouTube বা Vimeo লিংক দিন (https://youtu.be/…, https://vimeo.com/…), অথবা এই দোকানে আপলোড করা .mp4 ভিডিওর লিংক",
  },
  [CONTENT_MESSAGES.view_360_frame]: {
    en: "Use links of photos uploaded to this shop (.jpg, .png, .webp or .avif)",
    bn: "এই দোকানে আপলোড করা ছবির লিংক দিন (.jpg, .png, .webp বা .avif)",
  },
  [CONTENT_MESSAGES.view_360_count]: {
    en: "A 360° view needs 8 to 72 photos; leave it empty for none",
    bn: "360° ভিউয়ের জন্য 8 থেকে 72টি ছবি লাগে; না চাইলে খালি রাখুন",
  },
  [CONTENT_MESSAGES.view_360_twice]: {
    en: "The same photo is listed twice",
    bn: "একই ছবি দুবার দেওয়া হয়েছে",
  },
  [CONTENT_MESSAGES.twice]: {
    en: "The same product is listed twice",
    bn: "একই পণ্য দুবার দেওয়া হয়েছে",
  },
  [CONTENT_MESSAGES.spec_label]: {
    en: `Write a name of up to ${CONTENT_LIMITS.spec_label} characters before the colon, without < or >`,
    bn: `কোলনের আগে সর্বোচ্চ ${CONTENT_LIMITS.spec_label} অক্ষরের নাম লিখুন, < বা > ছাড়া`,
  },
  [CONTENT_MESSAGES.key_specs]: {
    en: `No more than ${CONTENT_LIMITS.key_specs} specs allowed`,
    bn: `${CONTENT_LIMITS.key_specs}টির বেশি স্পেক দেওয়া যাবে না`,
  },
  [CONTENT_MESSAGES.icon]: {
    en: "Pick an icon from the list",
    bn: "তালিকা থেকে একটি আইকন বেছে নিন",
  },
  [CONTENT_MESSAGES.canonical]: {
    en: "Use a page of this shop: a path such as /dahua-ipc-hfw1230s, or this shop's full link, without ? or #",
    bn: "এই দোকানের একটি পেজ দিন: যেমন /dahua-ipc-hfw1230s পাথ, বা এই দোকানের পুরো লিংক, ? বা # ছাড়া",
  },
  [CONTENT_MESSAGES.gtin]: {
    en: "Not a valid GTIN: 8, 12, 13 or 14 digits, and the last digit must match (check the barcode)",
    bn: "সঠিক GTIN নয়: 8, 12, 13 বা 14 অঙ্ক, শেষ অঙ্কটি মিলতে হবে (বারকোড দেখুন)",
  },
  [CONTENT_MESSAGES.mpn]: {
    en: "Use the maker's part number: start with a letter or digit, then only letters, digits, spaces and - . / _ ( ) (Google and Facebook refuse anything else)",
    bn: "নির্মাতার পার্ট নম্বর দিন: শুরুতে অক্ষর বা অঙ্ক, তারপর শুধু অক্ষর, অঙ্ক, স্পেস এবং - . / _ ( ) (Google ও Facebook অন্য কিছু নেয় না)",
  },
  [CONTENT_MESSAGES.series_link]: {
    en: "Use a page of this shop, such as /cctv-camera?attr_series=wizsense or /search?q=wizsense, without /bn or #",
    bn: "এই দোকানের একটি পেজ দিন, যেমন /cctv-camera?attr_series=wizsense বা /search?q=wizsense, /bn বা # ছাড়া",
  },
  [CONTENT_MESSAGES.series_label]: {
    en: "Write the English label: the chip needs it",
    bn: "ইংরেজি নামটি লিখুন: চিপে এটি লাগবে",
  },
  [CONTENT_MESSAGES.required]: {
    en: "Write this text: the page needs it in both languages",
    bn: "এই লেখাটি লিখুন: পেজটিতে দুই ভাষাতেই লেখা লাগবে",
  },
  [CONTENT_MESSAGES.date]: {
    en: "Use a real date, as year-month-day",
    bn: "একটি সঠিক তারিখ দিন, বছর-মাস-দিন ক্রমে",
  },
  [CONTENT_MESSAGES.future]: {
    en: "The date cannot be in the future",
    bn: "তারিখ ভবিষ্যতের হতে পারবে না",
  },
  [CONTENT_MESSAGES.latin_digits]: {
    en: "Use Latin digits (0-9)",
    bn: "লাতিন অঙ্ক ব্যবহার করুন (0-9)",
  },
  [CONTENT_MESSAGES.both]: {
    en: "Write both, or leave both empty: the shop shows them only together",
    bn: "দুটোই লিখুন, অথবা দুটোই ফাঁকা রাখুন: দোকানে এগুলো শুধু একসাথে দেখায়",
  },
};

const SCHEMAS = {
  category: categoryContentSchema,
  brand: brandContentSchema,
  product_seo: productSeoSchema,
  product_content: productContentSchema,
  product_details: productDetailsSchema,
  filter_page: filterPageSchema,
} as const;

/** Field path ("seo_title", "faqs.0.a.en") → message, for a patch the server would refuse. */
export function contentErrors(kind: keyof typeof SCHEMAS, patch: unknown): Record<string, Text> {
  const result = SCHEMAS[kind].safeParse(patch);
  const out: Record<string, Text> = {};
  if (result.success) return out;
  for (const issue of result.error.issues as Issue[]) {
    out[issue.path.map(String).join(".")] ??= MESSAGES[issue.message] ?? issueText(issue);
  }
  return out;
}
