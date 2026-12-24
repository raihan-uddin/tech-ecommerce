import "server-only";
import { formatPrice } from "@technova/ui";
import type { Locale } from "next-intl";
import { getTranslations } from "next-intl/server";
import {
  fillMarkdown,
  parseFaq,
  type ContentDoc,
  type ContentSet,
  type Placeholders,
} from "./content-doc.ts";
import {
  addressLine,
  getBusinessSettings,
  getStorefrontSettings,
  pickL10n,
  type BusinessSettings,
  type Weekday,
} from "./data/settings.ts";
import { pageMarked } from "./markdown.ts";
import { formatHours } from "./opening-hours.ts";
import { shopReadsCms } from "../payload/enabled.ts";
import { routes } from "./routes.ts";
import { site, siteUrl } from "./site.ts";

// Info and policy pages at launch (#757, lead decision 3 Dec 2026): Markdown from
// clients/<CLIENT>/content, inlined at build (next.config.ts TN_CONTENT). Business details are
// {{placeholders}} filled from admin settings (#367), never typed into the text. Payload (#574)
// replaces this after launch.

const content: ContentSet = JSON.parse(process.env.TN_CONTENT ?? "{}");

/** Content pages with a route, keyed by their file slug. */
export const contentPaths = {
  about: routes.about,
  contact: routes.contact,
  delivery: routes.delivery,
  "how-to-buy": routes.howToBuy,
  warranty: routes.warranty,
  terms: routes.terms,
  privacy: routes.privacy,
  returns: routes.returns,
  refund: routes.refund,
  "payment-terms": routes.paymentTerms,
  "emi-terms": routes.emiTerms,
  "reward-points": routes.rewardPoints,
  "cookie-policy": routes.cookiePolicy,
  "corporate-sales": routes.corporateSales,
  "track-order": routes.trackOrder,
  help: routes.help,
  faq: routes.faq,
} as const;

export type ContentSlug = keyof typeof contentPaths;

/**
 * While the shop does not read the CMS, deploy.sh names the pages that staff unpublished there
 * (issue 1893): the release's text of those stays away, so page, menus and sitemap leave them out.
 * /track-order keeps its text, as with the CMS on.
 */
export function deployedUnpublished(): readonly string[] {
  if (shopReadsCms()) return [];
  return (process.env.CMS_UNPUBLISHED_PAGES ?? "")
    .split(",")
    .filter((slug) => slug && slug !== "track-order");
}

/** The release's own text of the page. */
export function getContentDoc(slug: ContentSlug, locale: Locale): ContentDoc | undefined {
  if (deployedUnpublished().includes(slug)) return undefined;
  return content[slug]?.[locale];
}

/**
 * Whether to link to the page in `locale`. A missing Bangla text is fine (the /bn URL 301s to
 * English); a client with no file for the page gets no link.
 */
export function hasContentPage(slug: ContentSlug, locale: Locale): boolean {
  // /track-order always exists: it carries the guest order lookup (#710), with or without text.
  if (slug === "track-order") return true;
  return !!(getContentDoc(slug, locale) ?? getContentDoc(slug, "en"));
}

/** The condition the shop's policy page asks the return form to repeat; none for most pages. */
export function returnFormNote(locale: Locale): string | undefined {
  return (getContentDoc("warranty", locale) ?? getContentDoc("warranty", "en"))?.returnFormNote;
}

/** The values for the {{placeholders}} (README in clients/<id>/content), from admin settings. */
export async function contentValues(
  locale: Locale,
): Promise<{ values: Placeholders; settings: BusinessSettings | null }> {
  const [s, storefront, days, t] = await Promise.all([
    getBusinessSettings(),
    getStorefrontSettings(),
    getTranslations({ locale, namespace: "days" }),
    getTranslations({ locale, namespace: "footer" }),
  ]);
  const fee = (n: number | undefined) => (n === undefined ? undefined : formatPrice(n));
  const map = s?.address?.maps_url;
  return {
    settings: s,
    values: {
      "business.tradingName": pickL10n(s?.trading_name, locale) || site.name,
      "business.legalName": s?.legal_name,
      "contact.hotline": s?.hotline,
      "contact.phones": s?.phones?.map((p) => `${p.label}: ${p.number}`).join(", "),
      "contact.email": s?.emails?.info ?? s?.emails?.support,
      "address.full": s ? addressLine(s, locale) : undefined,
      "address.mapUrl": map && /^https?:\/\//i.test(map) ? map : undefined,
      hours: s?.opening_hours
        ?.map(
          (h) =>
            `${days(h.day as Weekday)} ${h.closed ? t("closed") : formatHours(h.open ?? "", h.close ?? "", locale)}`,
        )
        .join(", "),
      "legal.tradeLicence": s?.legal?.trade_licence,
      "legal.tin": s?.legal?.tin,
      "legal.bin": s?.legal?.bin,
      "legal.dbid": s?.legal?.dbid,
      "delivery.insideDhaka": fee(storefront?.delivery?.inside_dhaka),
      "delivery.outsideDhaka": fee(storefront?.delivery?.outside_dhaka),
      "site.url": new URL(siteUrl()).host,
    },
  };
}

/** A link in a text to one of these pages keeps its words only: the page answers 404 (issue 1981). */
function pageHtml(md: string, hidden: readonly string[]): string {
  const paths = new Set<string>(hidden.map((slug) => contentPaths[slug as ContentSlug]));
  const origin = new URL(siteUrl()).origin;
  const hiddenPage = (href: string) => {
    const url = URL.canParse(href, origin) ? new URL(href, origin) : null;
    if (url?.origin !== origin || href.startsWith("#")) return false;
    const path = url.pathname.replace(/^\/bn(?=\/)/, "").replace(/\/$/, "");
    return paths.has(path);
  };
  return pageMarked.parse(md, {
    async: false,
    // Without an address the renderer (markdown.ts) writes the words alone.
    walkTokens: (token) => {
      if (token.type === "link" && hiddenPage(token.href)) token.href = "";
    },
  });
}

/**
 * The FAQ page (#527): intro and, per topic, each question with its answer as HTML.
 * `hidden`: the pages that staff unpublished (`unpublishedPages`).
 */
export function renderFaq(doc: ContentDoc, values: Placeholders, hidden: readonly string[]) {
  const { intro, groups } = parseFaq(fillMarkdown(doc.body, values));
  const html = (md: string) => pageHtml(md, hidden);
  return {
    introHtml: html(intro),
    groups: groups.map((g) => ({
      title: g.title,
      items: g.items.map((i) => ({ question: i.question, answerHtml: html(i.answer) })),
    })),
  };
}

/** HTML of the page body. Plain Markdown only (markdown.ts); setting values are escaped when filled. */
export function renderContent(
  doc: ContentDoc,
  values: Placeholders,
  hidden: readonly string[],
): string {
  return pageHtml(fillMarkdown(doc.body, values), hidden);
}
