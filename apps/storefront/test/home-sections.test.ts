import { listClients } from "@technova/clients";
import { describe, expect, it, vi } from "vitest";
import {
  extractAboutSummary,
  hasShowroomInfo,
  MAX_HOME_BRANDS,
  shopByNeedTiles,
  topBrandsForHome,
  whatsappFloatHref,
  whatsappHref,
} from "../src/lib/home-sections.ts";
import { loadSite } from "../src/lib/site-load.ts";

describe("topBrandsForHome (issue 883)", () => {
  it("ranks active brands by product count, drops zero-product brands and caps at 8", () => {
    const brands = Array.from({ length: 10 }, (_, i) => ({
      handle: `brand-${i}`,
      name: `Brand ${i}`,
    }));
    const products = [
      { brand: { handle: "brand-2" } },
      { brand: { handle: "brand-2" } },
      { brand: { handle: "brand-2" } },
      { brand: { handle: "brand-0" } },
      { brand: { handle: "brand-0" } },
      { brand: { handle: "brand-1" } },
      { brand: { handle: "brand-3" } },
      { brand: { handle: "brand-4" } },
      { brand: { handle: "brand-5" } },
      { brand: { handle: "brand-6" } },
      { brand: { handle: "brand-7" } },
      { brand: { handle: "brand-8" } },
      // Unknown brand is ignored; brand-9 has 0 products and is dropped.
      { brand: { handle: "ghost" } },
    ];
    const top = topBrandsForHome(brands, products);
    expect(top).toHaveLength(MAX_HOME_BRANDS);
    expect(top[0]).toEqual({ handle: "brand-2", name: "Brand 2", count: 3 });
    expect(top[1]).toEqual({ handle: "brand-0", name: "Brand 0", count: 2 });
    expect(top.some((b) => b.handle === "brand-9")).toBe(false);
    expect(top.some((b) => b.handle === "ghost")).toBe(false);
  });
});

describe("extractAboutSummary (issue 883)", () => {
  it("extracts intro paragraphs before the first ## heading with placeholders filled", () => {
    const body = [
      "# About us",
      "",
      "{{business.tradingName}} sells **security** gear at [our shop](/contact).",
      "",
      "Missing {{unknown.key}} drops this line.",
      "",
      "## Why buy from us",
      "",
      "- Should not appear in the home summary.",
    ].join("\n");
    expect(extractAboutSummary(body, { "business.tradingName": "Sample Store" })).toEqual([
      "Sample Store sells security gear at our shop.",
    ]);
  });

  it("returns an empty array when placeholders are missing for every intro line", () => {
    expect(extractAboutSummary("# About\n\n{{business.tradingName}} shop.", {})).toEqual([]);
  });
});

describe("whatsappHref (issue 883)", () => {
  it("normalises Bangladesh mobile numbers and international numbers into wa.me links", () => {
    expect(whatsappHref("01700-000000")).toBe("https://wa.me/8801700000000");
    expect(whatsappHref("+880 1832-298761")).toBe("https://wa.me/8801832298761");
    expect(whatsappHref("+1 555 234 5678")).toBe("https://wa.me/15552345678");
  });

  it("returns null when unset or invalid so the float is hidden", () => {
    expect(whatsappHref(undefined)).toBeNull();
    expect(whatsappHref("")).toBeNull();
    expect(whatsappHref("   ")).toBeNull();
    expect(whatsappHref("1234")).toBeNull();
  });
});

describe("whatsappFloatHref (issue 135)", () => {
  it("uses wa.me with the message encoded", () => {
    const text = "Hello & welcome";
    expect(whatsappFloatHref("01700-000000", text)).toBe(
      `https://wa.me/8801700000000?text=${encodeURIComponent(text)}`,
    );
    expect(whatsappFloatHref("+880 1832-298761", "হ্যালো")).toBe(
      `https://wa.me/8801832298761?text=${encodeURIComponent("হ্যালো")}`,
    );
  });

  it("is omitted when no number is configured, or there is no message", () => {
    expect(whatsappFloatHref(undefined, "Hello")).toBeNull();
    expect(whatsappFloatHref(null, "Hello")).toBeNull();
    expect(whatsappFloatHref("", "Hello")).toBeNull();
    expect(whatsappFloatHref("   ", "Hello")).toBeNull();
    expect(whatsappFloatHref("1234", "Hello")).toBeNull();
    expect(whatsappFloatHref("01700-000000", "  ")).toBeNull();
  });
});

describe("hasShowroomInfo (issue 883)", () => {
  it("is false when settings are null or empty", () => {
    expect(hasShowroomInfo(null, "en")).toBe(false);
    expect(hasShowroomInfo({}, "en")).toBe(false);
    expect(hasShowroomInfo({ trading_name: { en: "Shop" } }, "en")).toBe(false);
  });

  it("is false without an address, whatever other contact details exist", () => {
    expect(hasShowroomInfo({ hotline: "01700-000000" }, "en")).toBe(false);
    expect(hasShowroomInfo({ opening_hours: [{ day: "sat", open: "10:00" }] }, "en")).toBe(false);
    expect(
      hasShowroomInfo(
        {
          hotline: "01700-000000",
          phones: [{ label: "Sales", number: "01700-000001" }],
          emails: { sales: "sales@example.com" },
          whatsapp: "01700-000000",
          address: { en: {} },
        },
        "en",
      ),
    ).toBe(false);
  });

  it("is true with an address (the English one also serves /bn)", () => {
    expect(hasShowroomInfo({ address: { en: { city: "Dhaka" } } }, "en")).toBe(true);
    expect(hasShowroomInfo({ address: { en: { city: "Dhaka" } } }, "bn")).toBe(true);
  });
});

describe("shopByNeedTiles (issue 1271)", () => {
  const saved = [
    {
      category: "ups-power",
      title: { en: "Keep recording in a power cut", bn: "বিদ্যুৎ গেলেও রেকর্ডিং" },
      subtitle: { en: "Backup power" },
    },
  ];

  it.each(listClients())("%s: the tiles saved in admin win over client.json", (id) => {
    const fromClient = loadSite(id).shopByNeed;
    expect(shopByNeedTiles({ tiles: saved }, fromClient)).toEqual(saved);
    // Unsaved or reset: client.json's tiles, unchanged.
    expect(shopByNeedTiles(null, fromClient)).toBe(fromClient);
    expect(shopByNeedTiles({}, fromClient)).toBe(fromClient);
  });

  it("a saved empty list hides the section; an invalid value falls back and is logged", () => {
    const fromClient = [{ category: "ip-camera", title: { en: "IP" } }];
    expect(shopByNeedTiles({ tiles: [] }, fromClient)).toEqual([]);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(shopByNeedTiles({ tiles: [{ category: "Bad Handle" }] }, fromClient)).toBe(fromClient);
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
  });
});
