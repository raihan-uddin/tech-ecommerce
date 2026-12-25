import type { Locale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { HelpCenter } from "../../../components/content/HelpCenter.tsx";
import { contentRoute } from "../../../components/content/ContentPage.tsx";
import { asContentDoc, showsPage } from "../../../lib/cms/page-source.ts";
import { contentPaths, contentValues, renderFaq, type ContentSlug } from "../../../lib/content.ts";
import { resolveContentPage, unpublishedPages } from "../../../lib/data/cms-pages.ts";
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

/** Content pages that would not 404 here (CMS or Markdown, issue 530): the topic cards' links. */
async function pagesHere(locale: Locale): Promise<ContentSlug[]> {
  const slugs = Object.keys(contentPaths) as ContentSlug[];
  const shown = await Promise.all(
    slugs.map(async (slug) => showsPage(await resolveContentPage(slug, locale))),
  );
  return slugs.filter((_, i) => shown[i]);
}

export default async function HelpPage({ params, searchParams }: Props) {
  const [{ locale: raw }, sp] = await Promise.all([params, searchParams]);
  const locale = raw as Locale;
  const resolved = await resolveContentPage("help", locale);
  // A CMS draft is a 404. The Help Center UI is translated, so a missing Bangla file stays on
  // this URL when English exists (redirect-en). Only the FAQ text follows that fallback.
  if (resolved.outcome === "not-found") notFound();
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
  // The FAQ text: a published CMS page or the Markdown file (issue 530), English when this
  // language has none. Entries about a switched-off feature are hidden either way (#851).
  const faqHere = await resolveContentPage("faq", locale);
  const faqDoc =
    asContentDoc(faqHere) ??
    (faqHere.outcome === "redirect-en"
      ? asContentDoc(await resolveContentPage("faq", "en"))
      : undefined);
  const faq = faqDoc ? renderFaq(faqDoc, values, await unpublishedPages()) : { groups: [] };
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
      pages={await pagesHere(locale)}
      flags={flags}
    />
  );
}
