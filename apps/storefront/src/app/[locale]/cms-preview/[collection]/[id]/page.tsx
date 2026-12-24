import type { Metadata } from "next";
import { hasLocale, type Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { contentRoute } from "../../../../../components/content/ContentPage.tsx";
import { ArticleView } from "../../../../../components/guides/ArticleView.tsx";
import { PreviewBar } from "../../../../../components/shell/PreviewBar.tsx";
import { routing } from "../../../../../i18n/routing.ts";
import { CMS_PREVIEW_EXIT, opensDocument } from "../../../../../lib/cms/preview-core.ts";
import { cmsPreviewSession, previewArticle, previewPage } from "../../../../../lib/cms/preview.ts";
import { contentPaths, type ContentSlug } from "../../../../../lib/content.ts";

// /cms-preview/{posts|pages}/{id} (issue 580): a staff member's preview of one CMS draft, drawn
// by the same components as the public page. Only in draft mode with a session token for this
// very document (lib/cms/preview-core.ts); a 404 for everyone else. Rendered per request, sent
// `private, no-store` and noindex (proxy.ts), and not linked from anywhere.
export const dynamic = "force-dynamic";

export const metadata: Metadata = { robots: { index: false, follow: false } };

type Props = { params: Promise<{ locale: string; collection: string; id: string }> };

export default async function CmsPreviewPage({ params }: Props) {
  const { locale, collection, id } = await params;
  const session = await cmsPreviewSession();
  if (!opensDocument(session, collection, id) || !hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const lang = locale === "bn" ? "bn" : "en";
  const t = await getTranslations({ locale, namespace: "common" });
  const bar = (
    <PreviewBar
      text={t("cmsPreviewBar")}
      exitLabel={t("previewExit")}
      exitHref={`${CMS_PREVIEW_EXIT}?to=${lang}`}
    />
  );
  const empty = (
    <>
      {bar}
      <main id="main" className="mx-auto max-w-page px-gutter py-8">
        <p className="text-body text-fg-secondary">{t("cmsPreviewEmpty")}</p>
      </main>
    </>
  );

  if (session.collection === "posts") {
    const view = await previewArticle(id, lang);
    if (view.kind !== "article" && view.kind !== "untranslated") return empty;
    return (
      <>
        {bar}
        <ArticleView locale={locale as Locale} view={view} />
      </>
    );
  }

  const page = await previewPage(id);
  const view = page?.[lang];
  if (!page || !view || !Object.hasOwn(contentPaths, page.slug)) return empty;
  const { ContentRoutePage } = contentRoute(page.slug as ContentSlug, async () => ({
    outcome: "cms",
    view,
  }));
  return (
    <>
      {bar}
      <ContentRoutePage params={params} />
    </>
  );
}
