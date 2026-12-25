import type { AttributeType } from "../modules/attribute/models/attribute";

/**
 * Starting attribute set (ADR 0008 §5), the same for every client. Bangla names come from
 * docs/l10n/glossary.md. An option without Bangla (`opt`) stays Latin on /bn too: units, brand
 * words and technical values such as "12V DC", "PoE" and "IP". The admin can edit labels
 * later; the import fills only a Bangla label that never was there, while the English is still ours (issue 1818).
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

const bn = (en: string, bnLabel: string) => ({ label: { en, bn: bnLabel } });

export const CATALOGUE_ATTRIBUTES: AttributeSeed[] = [
  a("signal", "Signal", "enum", {
    options: [
      { value: "hd_analog", label: { en: "HD analog", bn: "HD অ্যানালগ" } },
      opt("ip", "IP"),
      { value: "hybrid", label: { en: "Hybrid", bn: "হাইব্রিড" } },
    ],
    ...bn("Signal", "সিগন্যাল"),
  }),
  a("resolution_mp", "Resolution", "number", { unit: "MP", ...bn("Resolution", "রেজোলিউশন") }),
  a("channels", "Channels", "number", bn("Channels", "চ্যানেল")),
  a("poe_ports", "PoE ports", "number", bn("PoE ports", "PoE পোর্ট")),
  a("poe_budget_w", "PoE budget", "number", { unit: "W", ...bn("PoE budget", "PoE বাজেট") }),
  // PoE switches (issue 1518): uplink ports apart from the PoE ports, and the uplink speed (100,
  // 1000, 2500 or 10000). The builder chains a second switch on a second uplink and checks the
  // video against the speed. Not storefront filters.
  a("uplink_ports", "Uplink ports", "number", {
    is_filter: false,
    ...bn("Uplink ports", "আপলিংক পোর্ট"),
  }),
  a("uplink_speed_mbps", "Uplink speed", "number", {
    unit: "Mbps",
    is_filter: false,
    ...bn("Uplink speed", "আপলিংক স্পিড"),
  }),
  a("hdd_bays", "HDD bays", "number", bn("HDD bays", "HDD বে")),
  a("max_hdd_tb", "Max HDD per bay", "number", {
    unit: "TB",
    ...bn("Max HDD per bay", "প্রতি বে-তে সর্বোচ্চ HDD"),
  }),
  a("bitrate_mbps_est", "Bitrate (estimate)", "number", {
    unit: "Mbps",
    is_filter: false,
    ...bn("Bitrate (estimate)", "বিটরেট (আনুমানিক)"),
  }),
  a("ip_rating", "IP rating", "enum", bn("IP rating", "IP রেটিং")),
  a("audio", "Audio", "boolean", bn("Audio", "অডিও")),
  a("lens", "Lens", "text", bn("Lens", "লেন্স")),
  // Several power inputs on one product (e.g. PoE + 12V): product-owner decision 3 Dec 2026.
  a("power", "Power", "enum_multi", {
    options: [
      opt("12v", "12V DC"),
      opt("poe", "PoE"),
      opt("ac", "AC"),
      // Cameras with their own power (#1350): the builder adds no 12 V adapter for them.
      { value: "solar", label: { en: "Solar", bn: "সোলার" } },
      { value: "battery", label: { en: "Battery", bn: "ব্যাটারি" } },
      opt("usb_5v", "USB 5V"),
    ],
    ...bn("Power", "পাওয়ার"),
  }),
  // The three values the catalogue import accepts (packages/catalogue-import, merge.ts).
  a("indoor_outdoor", "Indoor / outdoor", "enum", {
    options: [
      { value: "indoor", label: { en: "Indoor", bn: "ইনডোর" } },
      { value: "outdoor", label: { en: "Outdoor", bn: "আউটডোর" } },
      { value: "both", label: { en: "Indoor and outdoor", bn: "ইনডোর ও আউটডোর" } },
    ],
    ...bn("Indoor / outdoor", "ইনডোর / আউটডোর"),
  }),
  // How an IP camera connects (#1350): PoE cable, Wi-Fi or 4G. The builder keeps Wi-Fi and 4G
  // cameras off PoE ports and cable runs. Not a storefront filter.
  a("connection", "Connection", "enum", {
    is_filter: false,
    options: [opt("poe", "PoE"), opt("wifi", "Wi-Fi"), opt("4g", "4G")],
    ...bn("Connection", "সংযোগ"),
  }),
  a("night_colour", "Colour at night", "boolean", bn("Colour at night", "কালার নাইট ভিশন")),
  a("storage_tb", "Storage", "number", { unit: "TB", ...bn("Storage", "স্টোরেজ") }),
  // Built for recorders (always-on writing): the builder prefers these disks (#1352).
  // Four disks: no storefront filter; the Bangla label is for the spec table.
  a("hdd_surveillance", "Surveillance disk", "boolean", {
    is_filter: false,
    ...bn("Surveillance disk", "সার্ভেইল্যান্স ডিস্ক"),
  }),
  // Door access (issue 606): the Security builder's facts about terminals, locks and brackets,
  // from the maker's datasheet (issue 1773). Not storefront filters. The same values as
  // `SECURITY_ATTRIBUTE_VALUES` in @technova/clients/builder-security (a test compares them).
  a("door_part", "Part of a door", "enum", {
    is_filter: false,
    options: [
      { value: "exit_button", label: { en: "Exit button", bn: "এক্সিট বাটন" } },
      { value: "lock", label: { en: "Lock", bn: "লক" } },
      { value: "bracket", label: { en: "Lock bracket", bn: "লকের ব্র্যাকেট" } },
      { value: "power_supply", label: { en: "Power supply", bn: "পাওয়ার সাপ্লাই" } },
      { value: "backup_battery", label: { en: "Backup battery", bn: "ব্যাকআপ ব্যাটারি" } },
    ],
    ...bn("Part of a door", "দরজার অংশ"),
  }),
  a("door_relay", "Can drive a door lock", "boolean", {
    is_filter: false,
    ...bn("Can drive a door lock", "দরজার লক চালাতে পারে"),
  }),
  // The maker's words in brackets are for staff: take them off before a product page shows this.
  a("lock_fail_mode", "Door in a power cut", "enum", {
    is_filter: false,
    options: [
      { value: "fail_safe", label: { en: "Unlocks (fail-safe)", bn: "লক খুলে যায় (fail-safe)" } },
      {
        value: "fail_secure",
        label: { en: "Stays locked (fail-secure)", bn: "লক হয়েই থাকে (fail-secure)" },
      },
    ],
    ...bn("Door in a power cut", "বিদ্যুৎ চলে গেলে দরজা"),
  }),
  a("bracket_type", "Bracket type", "enum", {
    is_filter: false,
    options: [opt("u", "U"), opt("l", "L"), opt("z", "Z"), opt("zl", "ZL")],
    ...bn("Bracket type", "ব্র্যাকেটের ধরন"),
  }),
  a("terminal_functions", "Terminal functions", "enum_multi", {
    is_filter: false,
    options: [
      { value: "access", label: { en: "Access control", bn: "অ্যাক্সেস কন্ট্রোল" } },
      { value: "attendance", label: { en: "Time attendance", bn: "হাজিরা" } },
    ],
    ...bn("Terminal functions", "টার্মিনালের কাজ"),
  }),
];
