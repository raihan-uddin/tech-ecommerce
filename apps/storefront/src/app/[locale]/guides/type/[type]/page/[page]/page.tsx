import type { Locale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { notFound, permanentRedirect } from "next/navigation";
import { GuidesListing } from "../../../../../../../components/guides/GuidesListing.tsx";
import { href } from "../../../../../../../lib/catalog/categories.ts";
import { guidesMetadata, loadGuidePage } from "../../../../../../../lib/cms/page.ts";
import {
  guidesListPath,
  parseGuidePage,
  parseGuideType,
} from "../../../../../../../lib/cms/paths.ts";

// /guides/type/{type}/page/2 (issue 519). Page 1 redirects to the type hub.

export const revalidate = 600;
export const dynamicParams = true;

export function generateStaticParams() {
  return [];
}

type Props = { params: Promise<{ locale: string; type: string; page: string }> };

export async function generateMetadata({ params }: Props) {
  const { locale, type: typeRaw, page: pageRaw } = await params;
  const type = parseGuideType(typeRaw);
  const page = parseGuidePage(pageRaw);
  if (!type || page === null) notFound();
  if (page === 1) return {};
  return guidesMetadata(locale as Locale, type, page);
}

export default async function GuidesTypePaged({ params }: Props) {
  const { locale, type: typeRaw, page: pageRaw } = await params;
  const type = parseGuideType(typeRaw);
  const page = parseGuidePage(pageRaw);
  if (!type || page === null) notFound();
  const loc = locale as Locale;
  if (page === 1) permanentRedirect(href(guidesListPath(type, 1), loc));
  setRequestLocale(loc);
  return <GuidesListing locale={loc} view={await loadGuidePage(loc, type, page)} />;
}
