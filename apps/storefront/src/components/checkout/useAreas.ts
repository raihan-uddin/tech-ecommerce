"use client";

import type { SelectOption } from "@technova/ui";
import type { areasFor as AreasFor } from "@technova/ui/areas";
import { useEffect, useState } from "react";

/**
 * The upazila / thana options of a district in the page's language, with the English name as the
 * value: like the district and division (`city`, `province`), the area is stored in English for
 * staff and couriers (issue 1283), so orders, emails and invoices read it as it is.
 */
export function areaOptions(
  areasFor: typeof AreasFor,
  districtId: string,
  locale: "en" | "bn",
): SelectOption[] {
  const en = areasFor(districtId, "en");
  return areasFor(districtId, locale).map((o, i) => ({ value: en[i]!.label, label: o.label }));
}

/**
 * `<AddressFields areas>` for the checkout and the address book. The list (~10 KB gzipped) loads
 * once the fields are on screen; until then, and for a district without a list, the area is
 * free text.
 */
export function useAreas(locale: "en" | "bn") {
  const [areas, setAreas] = useState<(districtId: string) => SelectOption[]>();
  useEffect(() => {
    let live = true;
    void import("@technova/ui/areas").then(({ areasFor }) => {
      if (live) setAreas(() => (districtId: string) => areaOptions(areasFor, districtId, locale));
    });
    return () => {
      live = false;
    };
  }, [locale]);
  return areas;
}
