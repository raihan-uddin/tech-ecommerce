import { BD_DIVISIONS, normalizeBdMobile } from "@technova/ui";
import { findPlace, MAX_LENGTH, tidyName } from "./checkout.ts";

// Address book rules (#222), shared by the browser (instant errors) and the server actions (the
// check that counts). Pure: no Medusa calls here. Saved addresses use the same Medusa fields as
// the checkout (lib/checkout.ts toShippingAddress): full name in `first_name`, address line in
// `address_1`, upazila / thana in `address_2`, district and division in English in `city` and
// `province`, so a saved address can fill the checkout and reads the same for staff and couriers.

export const ADDRESS_LABELS = ["home", "office", "other"] as const;
export type AddressLabel = (typeof ADDRESS_LABELS)[number];

const MAX_TEXT = 200;

export type AddressField = "name" | "phone" | "division" | "district" | "area" | "line";
export type AddressErrors = Partial<Record<AddressField, "required" | "invalid" | "long">>;

export interface AddressInput {
  name: string;
  /** "01XXXXXXXXX". */
  phone: string;
  division: string;
  district: string;
  area: string;
  line: string;
  label: AddressLabel;
  isDefault: boolean;
}

export function parseAddress(
  form: FormData,
): { ok: true; value: AddressInput } | { ok: false; errors: AddressErrors } {
  const text = (k: string, max = MAX_TEXT) => {
    const v = form.get(k);
    return typeof v === "string" ? v.trim().slice(0, max) : "";
  };
  const errors: AddressErrors = {};
  const name = tidyName(text("name", Infinity));
  if (!name) errors.name = "required";
  // The checkout's limit: a saved address fills it in.
  else if (name.length > MAX_LENGTH.name) errors.name = "long";
  const rawPhone = text("phone", 40);
  const phone = normalizeBdMobile(rawPhone);
  if (!rawPhone) errors.phone = "required";
  else if (!phone) errors.phone = "invalid";
  const division = text("address.division");
  const district = text("address.district");
  const area = text("address.area", Infinity);
  const line = text("address.line", Infinity);
  if (!division) errors.division = "required";
  if (!district) errors.district = "required";
  else if (division && !findPlace(division, district)) errors.district = "invalid";
  if (!area) errors.area = "required";
  else if (area.length > MAX_LENGTH.area) errors.area = "long";
  if (!line) errors.line = "required";
  else if (line.length > MAX_LENGTH.line) errors.line = "long";
  if (Object.keys(errors).length) return { ok: false, errors };
  const label = text("label") as AddressLabel;
  return {
    ok: true,
    value: {
      name,
      phone: phone!,
      division,
      district,
      area,
      line,
      label: ADDRESS_LABELS.includes(label) ? label : "home",
      isDefault: form.get("default") === "on",
    },
  };
}

/** Body for POST /store/customers/me/addresses[/:id]. */
export function toCustomerAddress(v: AddressInput) {
  const place = findPlace(v.division, v.district)!;
  return {
    address_name: v.label,
    first_name: v.name,
    phone: v.phone,
    address_1: v.line,
    address_2: v.area,
    city: place.district.en,
    province: place.division.en,
    country_code: "bd",
    is_default_shipping: v.isDefault,
  };
}

/** The fields of a Medusa customer address this app writes and reads. */
export interface SavedAddressSource {
  id: string;
  address_name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  phone?: string | null;
  address_1?: string | null;
  address_2?: string | null;
  city?: string | null;
  province?: string | null;
  is_default_shipping?: boolean;
}

export interface SavedAddress {
  id: string;
  label: AddressLabel;
  isDefault: boolean;
  name: string;
  phone: string;
  line: string;
  area: string;
  /** Ids in the BD dataset, when the stored English names are known (they are for our own). */
  division?: string;
  district?: string;
  /** District and division as stored (English), for display when the ids are unknown. */
  city: string;
  province: string;
}

/**
 * `address_name` is the label we store (`home`, `office`, `other`). Match without case or
 * surrounding space, so a value saved as Home or Office still shows that label.
 */
export function addressLabel(name: string | null | undefined): AddressLabel {
  const key = (name ?? "").trim().toLowerCase();
  return ADDRESS_LABELS.includes(key as AddressLabel) ? (key as AddressLabel) : "other";
}

export function toSavedAddress(a: SavedAddressSource): SavedAddress {
  const division = BD_DIVISIONS.find((d) => d.en === a.province);
  const district = division?.districts.find((d) => d.en === a.city);
  return {
    id: a.id,
    label: addressLabel(a.address_name),
    isDefault: !!a.is_default_shipping,
    name: [a.first_name, a.last_name].filter(Boolean).join(" "),
    phone: a.phone ?? "",
    line: a.address_1 ?? "",
    area: a.address_2 ?? "",
    ...(division && district ? { division: division.id, district: district.id } : {}),
    city: a.city ?? "",
    province: a.province ?? "",
  };
}

/** Shows a stored upazila / thana (English) in the page's language: `areaName` in area-names.ts. */
type AreaName = (
  districtEn: string | null | undefined,
  area: string,
  locale: "en" | "bn",
) => string;

/**
 * A stored order or address-book address as one line. District and division are stored in
 * English (`city`, `province`); known ones are shown in the page's language, as the checkout
 * dropdown showed them (issue 800).
 */
export function storedAddressText(
  a: Pick<SavedAddressSource, "address_1" | "address_2" | "city" | "province">,
  locale: "en" | "bn",
  /** The area in the page's language (`area-names.ts`, server only); as stored without it. */
  area: AreaName = (_, stored) => stored,
): string {
  const division = BD_DIVISIONS.find((d) => d.en === a.province);
  const district = BD_DIVISIONS.flatMap((d) => d.districts).find((d) => d.en === a.city);
  const parts = [
    a.address_1,
    a.address_2 ? area(a.city, a.address_2, locale) : a.address_2,
    district ? district[locale] : a.city,
    division ? division[locale] : a.province,
  ];
  // Dhaka is both a district and a division: say it once.
  return [...new Set(parts)].filter(Boolean).join(", ");
}

/** "House 12, Road 4, Mirpur, Dhaka" with place names in the page's language. */
export function addressText(
  a: SavedAddress,
  locale: "en" | "bn",
  area: AreaName = (_, stored) => stored,
): string {
  const place = a.division && a.district ? findPlace(a.division, a.district) : null;
  const parts = place
    ? [a.line, area(a.city, a.area, locale), place.district[locale], place.division[locale]]
    : [a.line, a.area, a.city, a.province];
  // Dhaka is both a district and a division: say it once.
  return [...new Set(parts)].filter(Boolean).join(", ");
}
