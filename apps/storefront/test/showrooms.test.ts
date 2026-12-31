import { describe, expect, it } from "vitest";
import type { BusinessSettings, OpeningHours } from "../src/lib/data/settings.ts";
import {
  hoursSummary,
  isStoreSlug,
  openState,
  showroomFromSettings,
  slugFromAddress,
  slugify,
  telHref,
} from "../src/lib/showrooms.ts";

const week = (["sat", "sun", "mon", "tue", "wed", "thu"] as const).map((day): OpeningHours => ({
  day,
  open: "10:00",
  close: "20:00",
  closed: false,
}));

const settings = (): BusinessSettings => ({
  trading_name: { en: "Sample Store", bn: "স্যাম্পল স্টোর" },
  legal_name: "Sample Store Ltd.",
  tagline: { en: "CCTV & security solutions", bn: "সিসিটিভি ও নিরাপত্তা সমাধান" },
  hotline: "01700-000000",
  whatsapp: "01700-000000",
  phones: [
    { label: "sales", number: "01700-000001" },
    { label: "same", number: "01700-000000" },
  ],
  emails: { support: "support@example.com", info: "info@example.com" },
  address: {
    en: {
      shop: "Shop 1",
      floor: "1st floor",
      building: "Sample Tower",
      city: "Dhaka",
      postcode: "1200",
    },
    bn: { shop: "দোকান ১", floor: "১ম তলা", building: "স্যাম্পল টাওয়ার", city: "ঢাকা" },
    country: "BD",
    maps_url: "https://maps.example.com/sample",
    lat: 23.78,
    lng: 90.41,
  },
  opening_hours: [...week, { day: "fri", closed: true }],
  holiday_note: { en: "Closed on Eid day" },
});

describe("showroomFromSettings", () => {
  it("returns nothing without settings or without an address in that locale", () => {
    expect(showroomFromSettings(null, "en")).toBeUndefined();
    expect(showroomFromSettings({ trading_name: { en: "Sample Store" } }, "en")).toBeUndefined();
    expect(showroomFromSettings({ address: { bn: { city: "ঢাকা" } } }, "en")).toBeUndefined();
  });

  it("maps the published shop: English slug, locale address, real contact only", () => {
    const en = showroomFromSettings(settings(), "en");
    expect(en?.slug).toBe("dhaka");
    expect(en?.name).toBe("Sample Store");
    expect(en?.address).toBe("Shop 1, 1st floor, Sample Tower, Dhaka");
    expect(en?.phone).toBe("01700-000000");
    expect(en?.phones).toEqual([{ label: "sales", number: "01700-000001" }]);
    expect(en?.email).toBe("support@example.com");
    expect(en?.whatsapp).toBe("https://wa.me/8801700000000");
    expect(en?.mapsUrl).toBe("https://maps.example.com/sample");
    expect(en?.tagline).toBe("CCTV & security solutions");
    expect(en?.holidayNote).toBe("Closed on Eid day");

    const bn = showroomFromSettings(settings(), "bn");
    expect(bn?.slug).toBe("dhaka");
    expect(bn?.name).toBe("স্যাম্পল স্টোর");
    expect(bn?.address).toBe("দোকান ১, ১ম তলা, স্যাম্পল টাওয়ার, ঢাকা");
    expect(bn?.holidayNote).toBeUndefined();
  });

  it("hides an English tagline on Bangla and ignores a map URL that is not http(s)", () => {
    const source = settings();
    source.tagline = { en: "English only" };
    source.address!.maps_url = "javascript:alert(1)";
    const bn = showroomFromSettings(source, "bn");
    expect(bn?.tagline).toBeUndefined();
    expect(bn?.mapsUrl).toBeUndefined();
  });

  it("prefers the English area for the slug and falls back to the legal name", () => {
    const source = settings();
    source.trading_name = undefined;
    source.address!.en!.area = "Gulshan 1";
    const en = showroomFromSettings(source, "en");
    expect(en?.slug).toBe("gulshan-1");
    expect(en?.name).toBe("Sample Store Ltd.");
  });
});

describe("slugs", () => {
  it("keeps only latin letters and digits", () => {
    expect(slugify("Gulshan-1")).toBe("gulshan-1");
    expect(slugify("ঢাকা")).toBe("");
    expect(isStoreSlug("dhaka")).toBe(true);
    expect(isStoreSlug("Dhaka")).toBe(false);
    expect(isStoreSlug("-dhaka")).toBe(false);
  });

  it("uses the area, then the city, then a fixed word", () => {
    expect(slugFromAddress({ area: "Gulshan 1", city: "Dhaka" })).toBe("gulshan-1");
    expect(slugFromAddress({ city: "Dhaka" })).toBe("dhaka");
    expect(slugFromAddress(undefined)).toBe("showroom");
  });
});

describe("openState", () => {
  const hours: OpeningHours[] = [...week, { day: "fri", closed: true }];

  it("is open during published hours and closed after them, in Asia/Dhaka", () => {
    // Saturday 5 Dec 2026, 10:30 and 20:00 in Dhaka (UTC+6).
    expect(openState(hours, new Date("2026-12-05T04:30:00.000Z"))).toEqual({
      kind: "open",
      close: "20:00",
    });
    expect(openState(hours, new Date("2026-12-05T14:00:00.000Z"))).toEqual({ kind: "closed" });
  });

  it("uses the closed flag, and unknown when the day was not published", () => {
    // Friday 4 Dec 2026, 12:00 Dhaka.
    expect(openState(hours, new Date("2026-12-04T06:00:00.000Z"))).toEqual({ kind: "closed" });
    expect(openState([], new Date("2026-12-05T04:30:00.000Z"))).toEqual({ kind: "unknown" });
    expect(
      openState(
        [{ day: "sat", open: "20:00", close: "10:00" }],
        new Date("2026-12-05T04:30:00.000Z"),
      ),
    ).toEqual({
      kind: "unknown",
    });
  });
});

describe("hoursSummary and telHref", () => {
  it("joins equal neighbours the way the footer does", () => {
    const short: Record<OpeningHours["day"], string> = {
      sat: "Sat",
      sun: "Sun",
      mon: "Mon",
      tue: "Tue",
      wed: "Wed",
      thu: "Thu",
      fri: "Fri",
    };
    const label = (day: OpeningHours["day"]) => short[day];
    expect(hoursSummary([...week, { day: "fri", closed: true }], label, "Closed", "en")).toBe(
      "Sat–Thu 10:00 AM – 8:00 PM · Fri Closed",
    );
    expect(hoursSummary([], label, "Closed", "bn")).toBeUndefined();
  });

  it("builds a tel link from the published number", () => {
    expect(telHref(" 01700-000000 ")).toBe("tel:01700000000");
    expect(telHref("+880 1700-000000")).toBe("tel:+8801700000000");
  });
});
