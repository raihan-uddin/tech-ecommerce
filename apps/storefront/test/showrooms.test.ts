import { describe, expect, it } from "vitest";
import type { BusinessSettings, OpeningHours } from "../src/lib/data/settings.ts";
import {
  appliedCity,
  cityCounts,
  filterOutlets,
  hoursSummary,
  isStoreSlug,
  locatorControls,
  openState,
  outletsFromSettings,
  showroomJsonLd,
  slugFromAddress,
  slugify,
  telHref,
  uniqueSlug,
  type Outlet,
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

function outlet(partial: Partial<Outlet> & Pick<Outlet, "slug" | "name" | "address">): Outlet {
  return {
    nameEn: partial.name,
    addressEn: partial.address,
    phones: [],
    hours: [],
    ...partial,
  };
}

describe("outletsFromSettings", () => {
  it("returns nothing without settings or without an address in that locale", () => {
    expect(outletsFromSettings(null, "en")).toEqual([]);
    expect(outletsFromSettings({ trading_name: { en: "Sample Store" } }, "en")).toEqual([]);
    expect(outletsFromSettings({ address: { bn: { city: "ঢাকা" } } }, "en")).toEqual([]);
  });

  it("maps the published shop: English slug, locale address, real contact only", () => {
    const [en] = outletsFromSettings(settings(), "en");
    expect(en?.slug).toBe("dhaka");
    expect(en?.name).toBe("Sample Store");
    expect(en?.nameEn).toBe("Sample Store");
    expect(en?.address).toBe("Shop 1, 1st floor, Sample Tower, Dhaka");
    expect(en?.city).toBe("Dhaka");
    expect(en?.phone).toBe("01700-000000");
    expect(en?.phones).toEqual([{ label: "sales", number: "01700-000001" }]);
    expect(en?.email).toBe("support@example.com");
    expect(en?.whatsapp).toBe("https://wa.me/8801700000000");
    expect(en?.mapsUrl).toBe("https://maps.example.com/sample");
    expect(en?.tagline).toBe("CCTV & security solutions");
    expect(en?.holidayNote).toBe("Closed on Eid day");
    expect(en?.lat).toBe(23.78);

    const [bn] = outletsFromSettings(settings(), "bn");
    expect(bn?.slug).toBe("dhaka");
    expect(bn?.name).toBe("স্যাম্পল স্টোর");
    expect(bn?.address).toBe("দোকান ১, ১ম তলা, স্যাম্পল টাওয়ার, ঢাকা");
    expect(bn?.city).toBe("ঢাকা");
    expect(bn?.cityEn).toBe("Dhaka");
    expect(bn?.addressEn).toContain("Dhaka");
    expect(bn?.holidayNote).toBeUndefined();
  });

  it("hides an English tagline on Bangla and ignores a map URL that is not http(s)", () => {
    const source = settings();
    source.tagline = { en: "English only" };
    source.address!.maps_url = "javascript:alert(1)";
    const [bn] = outletsFromSettings(source, "bn");
    expect(bn?.tagline).toBeUndefined();
    expect(bn?.mapsUrl).toBeUndefined();
  });

  it("prefers the English area for the slug and falls back to the legal name", () => {
    const source = settings();
    source.trading_name = undefined;
    source.address!.en!.area = "Gulshan 1";
    const [en] = outletsFromSettings(source, "en");
    expect(en?.slug).toBe("gulshan-1");
    expect(en?.name).toBe("Sample Store Ltd.");
    expect(en?.nameEn).toBe("Sample Store Ltd.");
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

  it("numbers a slug that is already taken", () => {
    const taken = new Set(["dhaka"]);
    expect(uniqueSlug("dhaka", taken)).toBe("dhaka-2");
    taken.add("dhaka-2");
    expect(uniqueSlug("dhaka", taken)).toBe("dhaka-3");
    expect(slugFromAddress({ city: "Dhaka" }, new Set(["dhaka"]))).toBe("dhaka-2");
    expect(slugFromAddress(undefined, new Set())).toBe("showroom");
  });
});

describe("filterOutlets", () => {
  const outlets = [
    outlet({ slug: "dhaka", name: "North", address: "Shop 1, Dhaka", city: "Dhaka" }),
    outlet({ slug: "sylhet", name: "East", address: "Road 2, Sylhet", city: "Sylhet" }),
    outlet({ slug: "plain", name: "Plain", address: "No city named" }),
  ];

  it("matches a city ignoring case, and ignores an unknown city at the page boundary", () => {
    expect(filterOutlets(outlets, "", "dhaka").map((item) => item.slug)).toEqual(["dhaka"]);
    expect(appliedCity(outlets, "DHAKA")).toBe("Dhaka");
    expect(appliedCity(outlets, "Rajshahi")).toBe("");
    expect(cityCounts(outlets)).toEqual([
      { city: "Dhaka", count: 1 },
      { city: "Sylhet", count: 1 },
    ]);
  });

  it("matches a search against the name, address and city", () => {
    expect(filterOutlets(outlets, "road", "").map((item) => item.slug)).toEqual(["sylhet"]);
    expect(filterOutlets(outlets, "  ", "Sylhet").map((item) => item.slug)).toEqual(["sylhet"]);
  });

  it("shows search only for several outlets, and city chips only for several cities", () => {
    expect(locatorControls(outlets.slice(0, 1))).toEqual({ search: false, cities: false });
    expect(locatorControls([outlets[0]!, { ...outlets[0]!, slug: "dhaka-2" }])).toEqual({
      search: true,
      cities: false,
    });
    expect(locatorControls(outlets)).toEqual({ search: true, cities: true });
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
    expect(hoursSummary([...week, { day: "fri", closed: true }], label, "Closed")).toBe(
      "Sat–Thu 10:00–20:00 · Fri Closed",
    );
    expect(hoursSummary([], label, "Closed")).toBeUndefined();
  });

  it("builds a tel link from the published number", () => {
    expect(telHref(" 01700-000000 ")).toBe("tel:01700000000");
    expect(telHref("+880 1700-000000")).toBe("tel:+8801700000000");
  });
});

describe("showroomJsonLd", () => {
  it("emits an ElectronicsStore from English fields and leaves ratings out", () => {
    const [shop] = outletsFromSettings(settings(), "bn");
    const ld = showroomJsonLd(shop!, "https://shop.test/stores/dhaka");
    expect(ld).toMatchObject({
      "@type": "ElectronicsStore",
      name: "Sample Store",
      url: "https://shop.test/stores/dhaka",
      telephone: "01700-000000",
      email: "support@example.com",
      hasMap: "https://maps.example.com/sample",
      address: {
        "@type": "PostalAddress",
        streetAddress: "Shop 1, 1st floor, Sample Tower, Dhaka",
        addressLocality: "Dhaka",
        postalCode: "1200",
        addressCountry: "BD",
      },
      geo: { "@type": "GeoCoordinates", latitude: 23.78, longitude: 90.41 },
    });
    const specs = ld?.openingHoursSpecification as { opens: string; closes: string }[];
    expect(specs).toHaveLength(6);
    expect(specs[0]).toMatchObject({ opens: "10:00", closes: "20:00" });
    expect(ld).not.toHaveProperty("aggregateRating");
    expect(JSON.stringify(ld)).not.toMatch(/review/i);
  });

  it("omits the block without an English name, and omits empty hours and a one-sided geo", () => {
    expect(
      showroomJsonLd(
        outlet({ slug: "x", name: "দোকান", nameEn: "", address: "ঢাকা", addressEn: "" }),
        "https://shop.test/stores/x",
      ),
    ).toBeUndefined();
    const ld = showroomJsonLd(
      outlet({
        slug: "dhaka",
        name: "Sample Store",
        nameEn: "Sample Store",
        address: "Dhaka",
        addressEn: "Dhaka",
        lat: 1,
      }),
      "https://shop.test/stores/dhaka",
    );
    expect(ld).not.toHaveProperty("openingHoursSpecification");
    expect(ld).not.toHaveProperty("geo");
    expect(ld).not.toHaveProperty("hasMap");
  });
});
