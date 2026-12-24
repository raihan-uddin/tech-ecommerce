import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// While the shop reads the CMS, the shop's own menus and footer do not link to an info page that
// staff unpublished: it answers 404 (issue 1893). A published CMS menu checks its links itself.

vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn }));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  cache: (fn: unknown) => fn,
}));
const loadPageSnapshot = vi.fn();
vi.mock("../src/lib/cms/page-snapshot.ts", () => ({ loadPageSnapshot }));
vi.mock("payload", () => ({ getPayload: async () => ({}) }));
vi.mock("@payload-config", () => ({ default: {} }));

const { forgetCmsReads } = await import("../src/lib/data/cms-read.ts");
const { unpublishedPages } = await import("../src/lib/data/cms-pages.ts");
const { Footer } = await import("../src/components/shell/Footer.tsx");
type FooterProps = Parameters<typeof Footer>[0];

beforeEach(() => {
  vi.stubEnv("CMS_SHOP_DATABASE_URL", "postgres://shop@db.invalid/payload");
  vi.spyOn(console, "error").mockImplementation(() => {});
  forgetCmsReads();
});

describe("unpublishedPages", () => {
  it("names what staff unpublished; the order lookup stays", async () => {
    loadPageSnapshot.mockResolvedValue({
      status: { terms: "unpublished", privacy: "published", "track-order": "unpublished" },
      pages: [],
    });
    expect(await unpublishedPages()).toEqual(["terms"]);
  });

  it("is empty while the CMS is off or cannot be read: the shop's frame still renders", async () => {
    loadPageSnapshot.mockRejectedValue(new Error("connection refused"));
    expect(await unpublishedPages()).toEqual([]);
    vi.stubEnv("CMS_SHOP_DATABASE_URL", "");
    expect(await unpublishedPages()).toEqual([]);
  });
});

describe("the footer", () => {
  const LOGO = { src: "/logo.svg", width: 100, height: 20 };
  const footer = (hiddenPages?: readonly string[]) => {
    const t = Object.assign((key: string) => key, { rich: (key: string) => key });
    const props = {
      locale: "en",
      t,
      days: t,
      name: "Shop",
      logo: { light: LOGO, dark: LOGO },
      categories: [],
      settings: null,
      installation: false,
      year: 2026,
      hiddenPages,
    };
    return renderToStaticMarkup(<Footer {...(props as unknown as FooterProps)} />);
  };

  it("has no link to a hidden page, and keeps the others", () => {
    expect(footer()).toContain('href="/privacy"');
    expect(footer()).toContain('href="/warranty"');
    const html = footer(["privacy", "warranty"]);
    expect(html).not.toMatch(/href="\/(privacy|warranty)"/);
    expect(html).toContain('href="/terms"');
  });
});
