import type { Locale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { ArticleView } from "../../../../components/guides/ArticleView.tsx";
import { articleMetadata, loadArticle } from "../../../../lib/cms/article-page.ts";

// /guides/{slug} (issue 522). `page` and `type` are static segments, so they are not slugs.

export const revalidate = 600;
export const dynamicParams = true;

export function generateStaticParams() {
  return [];
}

type Props = { params: Promise<{ locale: string; slug: string }> };

export async function generateMetadata({ params }: Props) {
  const { locale, slug } = await params;
  return articleMetadata(locale as Locale, slug);
}

export default async function GuideArticlePage({ params }: Props) {
  const { locale, slug } = await params;
  setRequestLocale(locale as Locale);
  return <ArticleView locale={locale as Locale} view={await loadArticle(locale as Locale, slug)} />;
}
