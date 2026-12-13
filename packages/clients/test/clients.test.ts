import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ClientConfigError,
  defaultClientsDir,
  isEnabled,
  listClients,
  loadClient,
  loadFilterPages,
  parseClient,
} from "../src/index.ts";

const minimal = {
  id: "demo",
  displayName: "Demo",
  legalName: "Demo Ltd",
  domains: ["demo.test"],
  theme: { preset: "demo" },
  seed: {
    contact: { phone: "0000", address: { street: "1 Road", locality: "Dhaka", country: "BD" } },
    showrooms: [
      { name: "Showroom", address: { street: "1 Road", locality: "Dhaka", country: "BD" } },
    ],
  },
};

function tempClients(files: Record<string, unknown>): string {
  const dir = mkdtempSync(join(tmpdir(), "clients-"));
  for (const [id, body] of Object.entries(files)) {
    mkdirSync(join(dir, id));
    writeFileSync(
      join(dir, id, "client.json"),
      typeof body === "string" ? body : JSON.stringify(body),
    );
  }
  return dir;
}

describe("repo clients", () => {
  it("every client in clients/ validates", () => {
    const ids = listClients();
    expect(ids.length).toBeGreaterThanOrEqual(2);
    for (const id of ids) expect(loadClient(id).id).toBe(id);
  });

  it("every client's logo option exists in its brand/logos.json", () => {
    for (const id of listClients()) {
      const manifest = JSON.parse(
        readFileSync(join(defaultClientsDir, id, "brand", "logos.json"), "utf8"),
      ) as { options: Record<string, unknown> };
      expect(Object.keys(manifest.options), id).toContain(loadClient(id).theme.logo);
    }
  });
});

describe("hero banner images (issue 848)", () => {
  it("every image a client names exists in its brand folder, or is on its own media host", () => {
    for (const id of listClients()) {
      const client = loadClient(id);
      const { heroSlides, heroBanners } = client.home;
      const paths = [
        ...heroSlides.flatMap((s) => [s.image, s.imageMobile]),
        ...heroBanners.map((b) => b.image),
      ].filter((p): p is string => !!p);
      for (const path of paths) {
        if (path.startsWith("https://")) {
          // next/image allows the shop's domains and their subdomains only (next.config.ts).
          const host = new URL(path).hostname;
          const own = client.domains.some((d) => host === d || host.endsWith(`.${d}`));
          expect(own, `${id}: ${path}`).toBe(true);
          continue;
        }
        const file = join(defaultClientsDir, id, "brand", path.replace(/^\/brand\//, ""));
        expect(existsSync(file), `${id}: ${path}`).toBe(true);
      }
    }
  });

  it("only the brand banners folder or an https image", () => {
    const slide = {
      category: "ip-camera",
      tab: { en: "IP" },
      title: { en: "IP cameras" },
      cta: { en: "Shop" },
    };
    const withSlide = (extra: object) =>
      parseClient({ ...minimal, home: { heroSlides: [{ ...slide, ...extra }] } });
    expect(withSlide({ image: "/brand/banners/hero-ip.webp" }).home.heroSlides[0]!.image).toBe(
      "/brand/banners/hero-ip.webp",
    );
    expect(withSlide({}).home.heroSlides[0]!.image).toBeUndefined();
    for (const image of [
      "https://media.shop.test/banners/hero.webp",
      "https://media.shop.test/banners/hero.webp?v=2",
    ]) {
      expect(withSlide({ image }).home.heroSlides[0]!.image).toBe(image);
    }
    for (const image of [
      "http://media.shop.test/hero.webp",
      "https://media.shop.test/hero.webp?x=1",
      "/brand/hero.webp",
      "/brand/banners/../logo.svg",
      "/brand/banners/hero.gif",
    ]) {
      expect(() => withSlide({ image }), image).toThrow();
    }
  });
});

describe("starting filter landing pages (filter-pages.json, issue 859)", () => {
  const intro = { en: "Dahua cameras.", bn: "Dahua ক্যামেরা।" };
  const withPages = (pages: unknown) => {
    const dir = tempClients({ demo: minimal });
    writeFileSync(join(dir, "demo", "filter-pages.json"), JSON.stringify(pages));
    return dir;
  };

  it("every client's file is valid; a client without one starts with no pages", () => {
    for (const id of listClients()) {
      for (const page of loadFilterPages(id)) {
        expect(page.intro.en && page.intro.bn, `${id} ${page.category}/${page.brand}`).toBeTruthy();
      }
    }
    expect(loadFilterPages("demo", tempClients({ demo: minimal }))).toEqual([]);
  });

  it("reads handles and the intro, trimmed", () => {
    const dir = withPages([
      { category: "cctv-camera", brand: "dahua", intro: { en: " Hi. ", bn: "হাই।" } },
    ]);
    expect(loadFilterPages("demo", dir)).toEqual([
      { category: "cctv-camera", brand: "dahua", intro: { en: "Hi.", bn: "হাই।" } },
    ]);
  });

  it("a wrong entry stops the import", () => {
    const page = { category: "cctv-camera", brand: "dahua", intro };
    const bad: unknown[] = [
      {},
      [{ brand: "dahua", intro }],
      [{ ...page, category: "CCTV Camera" }],
      [{ ...page, brand: "Da hua" }],
      [{ ...page, intro: { en: "x" } }],
      [{ ...page, intro: { en: " ", bn: "x" } }],
      [{ ...page, intro: { en: "<b>x</b>", bn: "x" } }],
      [{ ...page, title: "Dahua" }],
      [page, page],
    ];
    for (const pages of bad) {
      expect(() => loadFilterPages("demo", withPages(pages)), JSON.stringify(pages)).toThrow(
        ClientConfigError,
      );
    }
  });
});

describe("schema defaults", () => {
  it("fills defaults for optional fields", () => {
    const c = parseClient(minimal);
    expect(c.locales).toEqual(["en", "bn"]);
    expect(c.currency).toBe("BDT");
    expect(c.theme.appearance).toBe("light");
    expect(c.theme.logo).toBe("A");
    expect(c.seed.showrooms[0]?.pickup).toBe(true);
    expect(c.seed.tax).toEqual({ vatRatePct: 0, pricesIncludeTax: true });
    expect(c.seed.delivery).toEqual({ insideDhaka: 60, outsideDhaka: 120 });
    expect(c.features).toEqual({
      installation: false,
      packageBuilder: false,
      onlinePayments: false,
      courierApi: false,
      darkMode: false,
      bangla: true,
      emi: false,
      quantityPrices: false,
      dealerMode: false,
      smsOtp: false,
    });
  });

  it("reads feature flags", () => {
    const c = parseClient({ ...minimal, features: { installation: true } });
    expect(isEnabled(c, "installation")).toBe(true);
    expect(isEnabled(c, "bangla")).toBe(true);
    expect(isEnabled(c, "onlinePayments")).toBe(false);
  });

  it("rejects unknown keys and bad values with a readable error", () => {
    expect(() => parseClient({ ...minimal, feature: {} }, "x.json")).toThrow(/Invalid x\.json/);
    expect(() => parseClient({ ...minimal, theme: { preset: "demo", logo: "Z" } })).toThrow(
      /theme\.logo/,
    );
    // The hero variant is a published shop setting (Theme & layout), not client config (issue 1068).
    expect(() => parseClient({ ...minimal, theme: { preset: "demo", hero: "A" } })).toThrow(
      /theme/,
    );
  });
});

describe("loadClient", () => {
  it("selects the client from the CLIENT env var", () => {
    const dir = tempClients({ demo: minimal });
    process.env.CLIENT = "demo";
    try {
      expect(loadClient(undefined, dir).displayName).toBe("Demo");
    } finally {
      delete process.env.CLIENT;
    }
  });

  it("explains a missing, unknown or invalid client", () => {
    const dir = tempClients({ demo: minimal, broken: "{", other: { ...minimal, id: "other" } });
    expect(() => loadClient("", dir)).toThrow(/CLIENT is not set/);
    expect(() => loadClient("nope", dir)).toThrow(/Unknown client "nope"/);
    expect(() => loadClient("broken", dir)).toThrow(/not valid JSON/);
    expect(() => loadClient("nope", dir)).toThrow(ClientConfigError);
    expect(() => loadClient("other", dir)).not.toThrow();
  });

  it("rejects an id that does not match its folder", () => {
    const dir = tempClients({ wrong: minimal });
    expect(() => loadClient("wrong", dir)).toThrow(/folder is "wrong"/);
  });
});
