import type { Locale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { notFound, permanentRedirect } from "next/navigation";
import { GuidesListing } from "../../../../../components/guides/GuidesListing.tsx";
import { href } from "../../../../../lib/catalog/categories.ts";
import { guidesMetadata, loadGuidePage } from "../../../../../lib/cms/page.ts";
import { parseGuidePage } from "../../../../../lib/cms/paths.ts";

// /guides/page/2 (issue 519). Page 1 redirects to /guides so the hub has one URL.

export const revalidate = 600;
export const dynamicParams = true;

export function generateStaticParams() {
  return [];
}

type Props = { params: Promise<{ locale: string; page: string }> };

export async function generateMetadata({ params }: Props) {
  const { locale, page: raw } = await params;
  const page = parseGuidePage(raw);
  if (page === null) notFound();
  if (page === 1) return {};
  return guidesMetadata(locale as Locale, "all", page);
}

export default async function GuidesPaged({ params }: Props) {
  const { locale, page: raw } = await params;
  const page = parseGuidePage(raw);
  if (page === null) notFound();
  const loc = locale as Locale;
  if (page === 1) permanentRedirect(href("/guides", loc));
  setRequestLocale(loc);
  return <GuidesListing locale={loc} view={await loadGuidePage(loc, "all", page)} />;
}
