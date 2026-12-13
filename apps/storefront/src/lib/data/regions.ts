import "server-only";
import type { HttpTypes } from "@medusajs/types";
import { storeGet, MedusaUnavailableError } from "./store.ts";
import { tags } from "./tags.ts";

const COUNTRY = "bd";
const CURRENCY = "bdt";

/** The installation's Bangladesh region (currency BDT). Prices are always read in this region. */
export async function getRegion(): Promise<HttpTypes.StoreRegion> {
  const res = await storeGet<HttpTypes.StoreRegionListResponse>("/store/regions", {
    query: { fields: "id,name,currency_code,*countries", limit: 50 },
    tags: [tags.settings],
  });
  const region = res?.regions.find(
    (r) => r.currency_code === CURRENCY && r.countries?.some((c) => c.iso_2 === COUNTRY),
  );
  if (!region) {
    throw new MedusaUnavailableError(
      `No region with country "${COUNTRY}" and currency "${CURRENCY}"`,
    );
  }
  return region;
}
