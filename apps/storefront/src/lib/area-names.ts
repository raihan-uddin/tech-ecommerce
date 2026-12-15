import { BD_DIVISIONS } from "@technova/ui";
import { BD_AREAS } from "@technova/ui/areas";

/**
 * A stored upazila / thana in the page's language (issue 1283). Areas picked from the list are
 * stored by their English name, like the district (`city`); one the shopper typed, or an older
 * order's, is shown as typed. Server only: the list is ~10 KB gzipped.
 */
export function areaName(districtEn: string | null | undefined, area: string, locale: "en" | "bn") {
  const district = BD_DIVISIONS.flatMap((d) => d.districts).find((d) => d.en === districtEn);
  const found = district && BD_AREAS[district.id]?.find((a) => a.en === area);
  return found ? found[locale] : area;
}
