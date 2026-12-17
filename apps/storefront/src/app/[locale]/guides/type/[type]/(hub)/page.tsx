import type { Locale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { GuidesListing } from "../../../../../../components/guides/GuidesListing.tsx";
import { guidesMetadata, loadGuidePage } from "../../../../../../lib/cms/page.ts";
import { parseGuideType } from "../../../../../../lib/cms/paths.ts";

// /guides/type/{type} (issue 519). A type with no published articles is a 404.

export const revalidate = 600;
export const dynamicParams = true;

export function generateStaticParams() {
  return [];
}

type Props = { params: Promise<{ locale: string; type: string }> };

export async function generateMetadata({ params }: Props) {
  const { locale, type: raw } = await params;
  const type = parseGuideType(raw);
  if (!type) notFound();
  return guidesMetadata(locale as Locale, type, 1);
}

export default async function GuidesByType({ params }: Props) {
  const { locale, type: raw } = await params;
  const type = parseGuideType(raw);
  if (!type) notFound();
  const loc = locale as Locale;
  setRequestLocale(loc);
  return <GuidesListing locale={loc} view={await loadGuidePage(loc, type, 1)} />;
}
