import type { Locale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { HelpCenter } from "../../../components/content/HelpCenter.tsx";
import { contentRoute } from "../../../components/content/ContentPage.tsx";
import {
  contentPaths,
  contentValues,
  getContentDoc,
  hasContentPage,
  renderFaq,
  type ContentSlug,
} from "../../../lib/content.ts";
import { getStorefrontSettings } from "../../../lib/data/settings.ts";
import { currentTheme } from "../../../lib/theme-preview.ts";

// Reads the request (cookies or query), so it is never cached; see lib/static-params.ts (issue 1098).
export const dynamic = "force-dynamic";

// Help Center (252:57421). Metadata still comes from the client's help Markdown.
// The visible page is the search, topic cards and the real FAQ, filtered by ?q= (so the page
// is rendered per request).

const { generateMetadata } = contentRoute("help");

export { generateMetadata };

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ q?: string | string[] }>;
};

function queryOf(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  return (raw ?? "").replace(/\s+/g, " ").trim();
}

/** Keep a question when every word of the query is in the question or its answer. */
function matches(question: string, answerHtml: string, words: string[]): boolean {
  if (!words.length) return true;
  const hay = `${question} ${answerHtml.replace(/<[^>]+>/g, " ")}`.toLowerCase();
  return words.every((word) => hay.includes(word));
}

export default async function HelpPage({ params, searchParams }: Props) {
  const [{ locale: raw }, sp] = await Promise.all([params, searchParams]);
  const locale = raw as Locale;
  // The page itself is fully translated: no redirect to English when only the Markdown is missing.
  if (!hasContentPage("help", locale)) notFound();
  setRequestLocale(locale);

  const query = queryOf(sp.q);
  const words = query.toLowerCase().split(" ").filter(Boolean);
  const [{ values, settings }, storefront] = await Promise.all([
    contentValues(locale),
    getStorefrontSettings(),
  ]);
  const faqDoc = getContentDoc("faq", locale) ?? getContentDoc("faq", "en");
  const faq = faqDoc ? renderFaq(faqDoc, values) : { groups: [] };
  const items = faq.groups
    .flatMap((group) => group.items)
    .filter((item) => matches(item.question, item.answerHtml, words));

  return (
    <HelpCenter
      locale={locale}
      query={query}
      items={items}
      hotline={settings?.hotline}
      hours={values.hours}
      email={settings?.emails?.info ?? settings?.emails?.support}
      pages={(Object.keys(contentPaths) as ContentSlug[]).filter((slug) =>
        hasContentPage(slug, locale),
      )}
      packageBuilder={(await currentTheme(storefront?.theme)).flags.package_builder}
    />
  );
}
