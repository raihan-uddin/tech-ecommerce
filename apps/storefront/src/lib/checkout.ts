import { BD_DIVISIONS, normalizeBdMobile } from "@technova/ui";

// Checkout form rules (#206-#209), shared by the browser (instant errors) and the place-order
// server action (the check that counts). Pure: no Medusa calls here.

/** Seeded delivery shipping-option type codes (apps/backend seed-store.ts). */
export const DELIVERY_DHAKA = "delivery-dhaka";
export const DELIVERY_OUTSIDE = "delivery-outside-dhaka";
export const DHAKA_DISTRICT = "dhaka";

const MAX_NOTE = 500;
const MAX_TEXT = 200;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type CheckoutField =
  | "name"
  | "phone"
  | "email"
  | "method"
  | "division"
  | "district"
  | "area"
  | "line"
  | "note"
  | "terms";
export type CheckoutErrors = Partial<Record<CheckoutField, "required" | "invalid">>;

export interface CheckoutInput {
  locale: "en" | "bn";
  name: string;
  /** "01XXXXXXXXX". */
  phone: string;
  email?: string;
  /** "delivery", or the id of a store-pickup shipping option. */
  method: string;
  /** Only for home delivery. */
  address?: { division: string; district: string; area: string; line: string };
  note?: string;
}

/** Inside or outside Dhaka: the district decides the delivery option (and its fee). */
export const deliveryCodeFor = (districtId: string) =>
  districtId === DHAKA_DISTRICT ? DELIVERY_DHAKA : DELIVERY_OUTSIDE;

/** The division and district when `districtId` belongs to `divisionId`. */
export function findPlace(divisionId: string, districtId: string) {
  const division = BD_DIVISIONS.find((d) => d.id === divisionId);
  const district = division?.districts.find((d) => d.id === districtId);
  return division && district ? { division, district } : null;
}

export function parseCheckout(
  form: FormData,
): { ok: true; value: CheckoutInput } | { ok: false; errors: CheckoutErrors } {
  const text = (k: string, max = MAX_TEXT) => {
    const v = form.get(k);
    return typeof v === "string" ? v.trim().slice(0, max) : "";
  };
  const errors: CheckoutErrors = {};
  const name = text("name");
  if (!name) errors.name = "required";
  const rawPhone = text("phone", 40);
  const phone = normalizeBdMobile(rawPhone);
  if (!rawPhone) errors.phone = "required";
  else if (!phone) errors.phone = "invalid";
  const email = text("email");
  if (email && !EMAIL.test(email)) errors.email = "invalid";
  const method = text("method");
  if (!method) errors.method = "required";
  if (form.get("terms") !== "on") errors.terms = "required";

  let address: CheckoutInput["address"];
  if (method === "delivery") {
    const division = text("address.division");
    const district = text("address.district");
    const area = text("address.area");
    const line = text("address.line");
    if (!division) errors.division = "required";
    if (!district) errors.district = "required";
    else if (division && !findPlace(division, district)) errors.district = "invalid";
    if (!area) errors.area = "required";
    if (!line) errors.line = "required";
    address = { division, district, area, line };
  }
  const note = text("note", MAX_NOTE + 1);
  if (note.length > MAX_NOTE) errors.note = "invalid";

  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      locale: form.get("locale") === "bn" ? "bn" : "en",
      name,
      phone: phone!,
      ...(email ? { email } : {}),
      method,
      ...(address ? { address } : {}),
      ...(note ? { note } : {}),
    },
  };
}

/**
 * Medusa shipping address. Place names are stored in English for staff and couriers, whichever
 * language the shopper used. The full name goes in `first_name` (BD names do not split cleanly).
 */
export function toShippingAddress(v: CheckoutInput) {
  const place = v.address && findPlace(v.address.division, v.address.district);
  return {
    first_name: v.name,
    phone: v.phone,
    country_code: "bd",
    ...(v.address && place
      ? {
          address_1: v.address.line,
          address_2: v.address.area,
          city: place.district.en,
          province: place.division.en,
        }
      : {}),
  };
}
