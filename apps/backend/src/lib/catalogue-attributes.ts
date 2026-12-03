import type { AttributeType } from "../modules/attribute/models/attribute";

/**
 * Starting attribute set (ADR 0008 §5), the same for every client. Bangla labels are left empty
 * ("not translated") for the localization specialist; the admin can edit labels later.
 */
export type AttributeSeed = {
  key: string;
  label: { en: string; bn: string };
  type: AttributeType;
  unit?: string;
  options?: { value: string; label: { en: string; bn: string } }[];
  is_filter: boolean;
  is_builder_attr: boolean;
};

const opt = (value: string, en: string) => ({ value, label: { en, bn: "" } });
const a = (
  key: string,
  en: string,
  type: AttributeType,
  extra: Partial<AttributeSeed> = {},
): AttributeSeed => ({
  key,
  label: { en, bn: "" },
  type,
  is_filter: true,
  is_builder_attr: true,
  ...extra,
});

export const CATALOGUE_ATTRIBUTES: AttributeSeed[] = [
  a("signal", "Signal", "enum", {
    options: [opt("hd_analog", "HD analog"), opt("ip", "IP"), opt("hybrid", "Hybrid")],
  }),
  a("resolution_mp", "Resolution", "number", { unit: "MP" }),
  a("channels", "Channels", "number"),
  a("poe_ports", "PoE ports", "number"),
  a("poe_budget_w", "PoE budget", "number", { unit: "W" }),
  a("hdd_bays", "HDD bays", "number"),
  a("max_hdd_tb", "Max HDD per bay", "number", { unit: "TB" }),
  a("bitrate_mbps_est", "Bitrate (estimate)", "number", { unit: "Mbps", is_filter: false }),
  a("ip_rating", "IP rating", "enum"),
  a("audio", "Audio", "boolean"),
  a("lens", "Lens", "text", { is_filter: false }),
  // Several power inputs on one product (e.g. PoE + 12V): product-owner decision 3 Dec 2026.
  a("power", "Power", "enum_multi", {
    options: [opt("12v", "12V DC"), opt("poe", "PoE"), opt("ac", "AC")],
  }),
  a("indoor_outdoor", "Indoor / outdoor", "enum"),
  a("night_colour", "Colour at night", "boolean"),
  a("storage_tb", "Storage", "number", { unit: "TB" }),
];
