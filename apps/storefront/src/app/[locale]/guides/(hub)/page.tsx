import type { Locale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { GuidesListing } from "../../../../components/guides/GuidesListing.tsx";
import { guidesMetadata, loadGuidePage } from "../../../../lib/cms/page.ts";

// /guides (issue 519). The hub lives in a route group so /guides/page/2 can be a real
// folder. A `page.tsx` file and a `page` directory cannot sit side by side.

export const revalidate = 600;

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props) {
  const locale = (await params).locale as Locale;
  return guidesMetadata(locale, "all", 1);
}

export default async function GuidesPage({ params }: Props) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  return <GuidesListing locale={locale} view={await loadGuidePage(locale, "all", 1)} />;
}
