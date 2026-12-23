// Test-only JSON-LD checker (#178, #263): the required fields Google's Rich Results Test and
// schema.org ask for, per type. Shared by the unit tests (builders) and the e2e spec (rendered
// pages). Returns a list of problems; an empty list means valid. Not a full schema.org validator:
// the real Rich Results Test runs against the live domain (go-live step).

type Obj = Record<string, unknown>;

const AVAILABILITY = new Set(
  [
    "InStock",
    "OutOfStock",
    "PreOrder",
    "BackOrder",
    "Discontinued",
    "SoldOut",
    "LimitedAvailability",
  ].map((a) => `https://schema.org/${a}`),
);
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";
const isUrl = (v: unknown) => {
  if (!isStr(v)) return false;
  try {
    return /^https?:$/.test(new URL(v).protocol);
  } catch {
    return false;
  }
};
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined ? [] : [v]);

function offer(o: unknown, at: string, out: string[]) {
  if (!isObj(o) || o["@type"] !== "Offer") return void out.push(`${at}: not an Offer`);
  const price = o.price;
  if (!(typeof price === "number" ? price >= 0 : isStr(price) && Number(price) >= 0))
    out.push(`${at}.price must be a non-negative number`);
  if (!isStr(o.priceCurrency) || !/^[A-Z]{3}$/.test(o.priceCurrency))
    out.push(`${at}.priceCurrency must be an ISO 4217 code`);
  if (o.availability !== undefined && !AVAILABILITY.has(String(o.availability)))
    out.push(`${at}.availability is not a schema.org ItemAvailability URL`);
  if (o.url !== undefined && !isUrl(o.url)) out.push(`${at}.url must be absolute`);
}

const checks: Record<string, (d: Obj, out: string[]) => void> = {
  Product(d, out) {
    if (!isStr(d.name)) out.push("Product.name missing");
    // Google: one of offers, review or aggregateRating is required.
    if (!d.offers && !d.review && !d.aggregateRating)
      out.push("Product needs offers, review or aggregateRating");
    for (const [i, o] of list(d.offers).entries()) offer(o, `Product.offers[${i}]`, out);
    for (const [i, img] of list(d.image).entries())
      if (!isUrl(img)) out.push(`Product.image[${i}] must be an absolute URL`);
    if (d.aggregateRating) {
      const r = d.aggregateRating as Obj;
      if (!r.ratingValue || !(r.reviewCount || r.ratingCount))
        out.push("aggregateRating needs ratingValue and reviewCount");
    }
  },
  Organization(d, out) {
    if (!isStr(d.name)) out.push("Organization.name missing");
    if (!isUrl(d.url)) out.push("Organization.url must be absolute");
    if (d.logo !== undefined && !isUrl(d.logo))
      out.push("Organization.logo must be an absolute URL");
    if (d.contactPoint !== undefined) {
      const c = d.contactPoint as Obj;
      if (!isStr(c.contactType)) out.push("ContactPoint.contactType missing");
      if (!isStr(c.telephone) && !isStr(c.email)) out.push("ContactPoint needs telephone or email");
    }
    for (const u of list(d.sameAs)) if (!isUrl(u)) out.push("Organization.sameAs must be URLs");
  },
  WebSite(d, out) {
    if (!isStr(d.name)) out.push("WebSite.name missing");
    if (!isUrl(d.url)) out.push("WebSite.url must be absolute");
  },
  BreadcrumbList(d, out) {
    const items = list(d.itemListElement);
    if (items.length < 2) out.push("BreadcrumbList needs at least 2 items");
    items.forEach((it, i) => {
      const li = it as Obj;
      if (li["@type"] !== "ListItem") out.push(`breadcrumb[${i}] is not a ListItem`);
      if (li.position !== i + 1) out.push(`breadcrumb[${i}].position must be ${i + 1}`);
      if (!isStr(li.name)) out.push(`breadcrumb[${i}].name missing`);
      // The last crumb may omit `item` (the current page).
      if (i < items.length - 1 && !isUrl(li.item))
        out.push(`breadcrumb[${i}].item must be absolute`);
      else if (li.item !== undefined && !isUrl(li.item))
        out.push(`breadcrumb[${i}].item must be absolute`);
    });
  },
  ItemList(d, out) {
    const items = list(d.itemListElement) as Obj[];
    if (!items.length) out.push("ItemList has no items");
    if (typeof d.numberOfItems === "number" && d.numberOfItems < items.length)
      out.push("ItemList.numberOfItems smaller than the list");
    // Positions are ranks in the whole list: page 1 starts at 1, a later page where the one
    // before ended, and they run on without a gap.
    const first = items[0]?.position;
    const seen = new Set<unknown>();
    items.forEach((li, i) => {
      if (li["@type"] !== "ListItem") out.push(`item[${i}] is not a ListItem`);
      if (typeof li.position !== "number") out.push(`item[${i}].position missing`);
      else if (!Number.isInteger(first) || (first as number) < 1)
        out.push(`item[${i}].position must count from 1`);
      else if (li.position !== (first as number) + i)
        out.push(`item[${i}].position must be ${(first as number) + i}`);
      if (!isStr(li.name) && !(isObj(li.item) && isStr(li.item.name)))
        out.push(`item[${i}].name missing`);
      // A summary entry has `url` and `name`; an entry with a full `item` carries them there.
      const url = li.url ?? (isObj(li.item) ? li.item.url : undefined);
      if (!isUrl(url)) out.push(`item[${i}].url must be absolute`);
      else if (seen.has(url)) out.push(`item[${i}].url repeats an earlier item`);
      seen.add(url);
    });
  },
  // Google FAQPage: mainEntity of Questions, each with a name and an acceptedAnswer with text;
  // answer HTML limited to the tags Google allows.
  FAQPage(d, out) {
    const qs = list(d.mainEntity);
    if (!qs.length) out.push("FAQPage.mainEntity needs at least one Question");
    const allowed = /^(h[1-6]|br|ol|ul|li|a|p|div|b|strong|i|em)$/i;
    qs.forEach((q, i) => {
      const o = q as Obj;
      if (o["@type"] !== "Question") out.push(`FAQPage.mainEntity[${i}] is not a Question`);
      if (!isStr(o.name)) out.push(`FAQPage.mainEntity[${i}].name missing`);
      const a = o.acceptedAnswer as Obj | undefined;
      if (!isObj(a) || a["@type"] !== "Answer" || !isStr(a.text)) {
        out.push(`FAQPage.mainEntity[${i}].acceptedAnswer needs @type Answer and text`);
        return;
      }
      const tags = new Set(
        [...String(a.text).matchAll(/<\/?([a-z][a-z0-9]*)/gi)].map((m) => m[1]!),
      );
      for (const tag of tags)
        if (!allowed.test(tag)) out.push(`FAQPage.mainEntity[${i}] answer uses <${tag}>`);
    });
  },
  ElectronicsStore(d, out) {
    if (!isStr(d.name)) out.push("LocalBusiness.name missing");
    if (d.address !== undefined && !isObj(d.address))
      out.push("LocalBusiness.address must be a PostalAddress");
    for (const [i, h] of list(d.openingHoursSpecification).entries()) {
      const s = h as Obj;
      if (!isStr(s.opens) || !isStr(s.closes) || !/^\d{2}:\d{2}/.test(String(s.opens)))
        out.push(`openingHoursSpecification[${i}] needs opens/closes as HH:MM`);
    }
  },
};

/** Problems found in one JSON-LD object; unknown types are reported so none slips through. */
export function jsonLdProblems(data: unknown): string[] {
  const out: string[] = [];
  if (!isObj(data)) return ["not an object"];
  if (data["@context"] !== "https://schema.org") out.push('@context must be "https://schema.org"');
  const type = String(data["@type"]);
  const check = checks[type];
  if (!check) out.push(`no rules for @type ${type}`);
  else check(data, out);
  return out;
}
