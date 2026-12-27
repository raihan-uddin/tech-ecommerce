import { isValidElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import en from "../messages/en.json" with { type: "json" };

// While staff keep an info page unpublished it answers 404, so cart, checkout, the "page not
// found" page, llms.txt and the texts of other pages do not link to it (issue 1981).

vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn }));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  cache: (fn: unknown) => fn,
}));
const locale = vi.hoisted(() => ({ now: "en" }));
vi.mock("../src/i18n/navigation.ts", () => ({ Link: "a", useRouter: () => ({}) }));
vi.mock("next-intl/server", () => ({
  getLocale: async () => locale.now,
  getMessages: async () => en,
  getTranslations: async () =>
    Object.assign((key: string) => key, { raw: (key: string) => key, rich: (key: string) => key }),
  setRequestLocale: () => {},
}));
const loadPageSnapshot = vi.fn();
vi.mock("../src/lib/cms/page-snapshot.ts", () => ({ loadPageSnapshot }));
vi.mock("payload", () => ({ getPayload: async () => ({}) }));
vi.mock("@payload-config", () => ({ default: {} }));
vi.mock("../src/lib/data/categories.ts", async (original) => ({
  ...(await original<object>()),
  listCategories: async () => [],
}));
const cart = {
  id: "cart_1",
  currency_code: "bdt",
  items: [
    {
      id: "li_1",
      title: "USB Mouse",
      product_id: "p_1",
      variant_id: "v_1",
      quantity: 1,
      unit_price: 500,
      total: 500,
      subtotal: 500,
    },
  ],
  subtotal: 500,
  item_subtotal: 500,
  item_total: 500,
  total: 500,
};
vi.mock("../src/lib/cart.ts", () => ({
  pageCart: async () => cart,
  getShortLines: async () => [],
}));
vi.mock("../src/lib/account.ts", () => ({
  currentCustomer: async () => null,
  listAddresses: async () => [],
}));
vi.mock("../src/lib/data/settings.ts", async (original) => ({
  ...(await original<object>()),
  getBusinessSettings: async () => null,
  getStorefrontSettings: async () => null,
}));
vi.mock("../src/lib/data/products.ts", async (original) => ({
  ...(await original<object>()),
  getStockStates: async () => new Map(),
}));
vi.mock("../src/lib/builder/server.ts", () => ({
  builderOn: async () => false,
  securityOn: async () => false,
  packageInstallations: async () => ({}),
}));
vi.mock("../src/lib/theme-preview.ts", () => ({
  themeFlags: async () => ({}),
  currentTheme: async () => ({ flags: {} }),
}));
vi.mock("../src/lib/checkout-data.ts", async (original) => ({
  ...(await original<object>()),
  getPaymentMethods: async () => ({ by_shipping: { delivery: [], pickup: [] } }),
  listShippingChoices: async () => [],
}));

const { forgetCmsReads } = await import("../src/lib/data/cms-read.ts");
const { linkablePages, unpublishedPages } = await import("../src/lib/data/cms-pages.ts");
const { renderContent, renderFaq } = await import("../src/lib/content.ts");
const { siteUrl } = await import("../src/lib/site.ts");

const unpublish = (...slugs: string[]) =>
  loadPageSnapshot.mockResolvedValue({
    status: Object.fromEntries(slugs.map((slug) => [slug, "unpublished"])),
    pages: [],
  });

beforeEach(() => {
  vi.stubEnv("CMS_SHOP_DATABASE_URL", "postgres://shop@db.invalid/payload");
  vi.stubEnv("CMS_UNPUBLISHED_PAGES", "");
  forgetCmsReads();
  unpublish();
  locale.now = "en";
});

/** Every value of a prop in what a page returns; its components are not run. */
function props(node: ReactNode, name: string): unknown[] {
  if (Array.isArray(node)) return node.flatMap((n) => props(n, name));
  if (!isValidElement(node)) return [];
  return Object.entries(node.props as Record<string, unknown>).flatMap(([key, value]) =>
    key === name ? [value] : props(value as ReactNode, name),
  );
}
const page = (path: string) => ({
  params: Promise.resolve({ locale: path }),
  searchParams: Promise.resolve({}),
});

describe.each(["en", "bn"] as const)("an unpublished page, %s", (lang) => {
  const base = lang === "bn" ? "/bn" : "";

  it("cart: no contact link", async () => {
    const { default: Cart } = await import("../src/app/[locale]/cart/page.tsx");
    const hrefs = async () => props(await Cart(page(lang) as never), "href");
    expect(await hrefs()).toContain(`${base}/contact`);
    unpublish("contact");
    expect(await hrefs()).not.toContain(`${base}/contact`);
  });

  it("checkout: the words of the policy stay, without a link", async () => {
    const { default: Checkout } = await import("../src/app/(checkout)/[locale]/checkout/page.tsx");
    const legal = async () => props(await Checkout(page(lang) as never), "legalPages");
    expect(await legal()).toEqual([{ terms: true, refund: true, privacy: true }]);
    unpublish("terms", "warranty");
    expect(await legal()).toEqual([{ terms: "words", refund: "words", privacy: true }]);
  });

  it("page not found: no help link", async () => {
    const { default: NotFound } = await import("../src/app/[locale]/not-found.tsx");
    locale.now = lang;
    const hrefs = async () =>
      (props(await NotFound(), "links").flat() as { href: string }[]).map((l) => l.href);
    expect(await hrefs()).toContain(`${base}/help`);
    unpublish("help");
    expect(await hrefs()).not.toContain(`${base}/help`);
  });
});

it("llms.txt leaves the page out", async () => {
  const { GET } = await import("../src/app/llms.txt/route.ts");
  expect(await (await GET()).text()).toMatch(/\/privacy\)/);
  unpublish("privacy");
  const text = await (await GET()).text();
  expect(text).not.toMatch(/\/privacy\)/);
  expect(text).toMatch(/\/terms\)/);
});

it("the list of the last deploy counts while the shop does not read the CMS", async () => {
  vi.stubEnv("CMS_SHOP_DATABASE_URL", "");
  vi.stubEnv("CMS_UNPUBLISHED_PAGES", "terms,track-order");
  expect(await unpublishedPages()).toEqual(["terms"]);
  const linkable = await linkablePages("en");
  expect([linkable("terms"), linkable("privacy"), linkable("track-order")]).toEqual([
    false,
    true,
    true,
  ]);
});

describe("links inside texts", () => {
  const body = (md: string, hidden: string[]) =>
    renderContent({ title: "", status: "approved", body: md }, {}, hidden);

  it.each([
    "/privacy",
    "/bn/privacy",
    "/privacy/",
    "/privacy#data",
    "/privacy?x=1",
    new URL("/privacy", siteUrl()).href,
  ])("%s keeps its words only", (to) => {
    const md = `See our [**privacy** policy](${to}).`;
    expect(body(md, [])).toContain("<a ");
    expect(body(md, ["privacy"])).toBe("<p>See our <strong>privacy</strong> policy.</p>\n");
  });

  it.each(["/terms", "/privacy-camera", "#privacy", "https://other.test/privacy", "tel:123"])(
    "%s stays a link",
    (to) => expect(body(`[x](${to})`, ["privacy"])).toContain(`href="${to}"`),
  );

  it("also in the answers of the FAQ", () => {
    const doc = {
      title: "",
      status: "approved",
      body: "## Topic\n\n### Question?\n\nSee [terms](/terms).",
    };
    const answer = renderFaq(doc, {}, ["terms"]).groups[0]!.items[0]!.answerHtml;
    expect(answer).toBe("<p>See terms.</p>\n");
  });
});
