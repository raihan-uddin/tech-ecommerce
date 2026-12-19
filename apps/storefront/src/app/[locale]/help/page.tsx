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
import { demandFlags } from "../../../lib/demand.ts";
import { faqItemVisible, type HelpFlags } from "../../../lib/help-topics.ts";
import { site } from "../../../lib/site.ts";
import { currentTheme } from "../../../lib/theme-preview.ts";

// Reads the request (cookies or query), so it is never cached; see lib/static-params.ts (issue 1098).
export const dynamic = "force-dynamic";

// Help Center (252:57421). Metadata still comes from the client's help Markdown.
// Every visible FAQ entry is in the HTML. The search box filters them in the browser.
// `?q=` is the first filter, so a shared link still opens on the matching answers.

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

export default async function HelpPage({ params, searchParams }: Props) {
  const [{ locale: raw }, sp] = await Promise.all([params, searchParams]);
  const locale = raw as Locale;
  // The page itself is fully translated: no redirect to English when only the Markdown is missing.
  if (!hasContentPage("help", locale)) notFound();
  setRequestLocale(locale);

  const query = queryOf(sp.q);
  const { values, settings } = await contentValues(locale);
  const [theme, storefront] = await Promise.all([currentTheme(), getStorefrontSettings()]);
  const demand = demandFlags(storefront?.demand);
  const flags: HelpFlags = {
    notify: demand.notify,
    request: demand.request,
    builder: theme.flags.package_builder,
    installation: theme.flags.installation,
    emi: site.features.emi,
  };
  const faqDoc = getContentDoc("faq", locale) ?? getContentDoc("faq", "en");
  const faq = faqDoc ? renderFaq(faqDoc, values) : { groups: [] };
  const items = faq.groups
    .flatMap((group) => group.items)
    .filter((item) => faqItemVisible(item.question, item.answerHtml, flags));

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
      flags={flags}
    />
  );
}
