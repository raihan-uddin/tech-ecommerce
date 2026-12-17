import type { Locale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { AuthorProfile } from "../../../../components/guides/AuthorProfile.tsx";
import { authorMetadata, loadAuthor } from "../../../../lib/cms/author-page.ts";

// /author/{slug} (issue 525). A new top-level folder, so `author` is in OWN_ROUTES.

export const revalidate = 600;
export const dynamicParams = true;

export function generateStaticParams() {
  return [];
}

type Props = { params: Promise<{ locale: string; slug: string }> };

export async function generateMetadata({ params }: Props) {
  const { locale, slug } = await params;
  return authorMetadata(locale as Locale, slug);
}

export default async function AuthorPage({ params }: Props) {
  const { locale, slug } = await params;
  setRequestLocale(locale as Locale);
  return (
    <AuthorProfile locale={locale as Locale} view={await loadAuthor(locale as Locale, slug)} />
  );
}
