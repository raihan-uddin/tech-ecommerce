import { createTranslator, NextIntlClientProvider } from "next-intl";
import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import bn from "../messages/bn.json" with { type: "json" };
import en from "../messages/en.json" with { type: "json" };

// Both order pages show the VAT inside the total, under it, and nothing without VAT (issue 2122).

const state = vi.hoisted(() => ({
  locale: "en" as "en" | "bn",
  order: {} as object,
  money: null as object | null,
}));
vi.mock("next-intl/server", () => ({
  getMessages: async () => en,
  getTranslations: async ({ namespace }: { namespace: string }) =>
    createTranslator({
      locale: state.locale,
      messages: state.locale === "bn" ? bn : en,
      namespace,
    } as never),
  setRequestLocale: () => {},
}));
vi.mock("../src/lib/order.ts", async () => ({
  getPlacedOrder: async () => ({ order: state.order, pickup: false }),
  PLACED_READ_LIMIT_MS: 5000,
  onlinePayment: () => undefined,
  paidOnline: () => false,
  stockShort: () => false,
}));
vi.mock("../src/lib/account.ts", () => ({
  currentCustomer: async () => null,
  requireCustomer: async () => ({ id: "cus_1" }),
  getOrderDetail: async () => ({
    order: state.order,
    tracking: {
      display_id: 1,
      status: "placed",
      fulfilment: "delivery",
      shipments: [],
      money: state.money,
    },
  }),
}));
vi.mock("../src/lib/actions/account.ts", () => ({ cancelOrder: async () => {} }));
vi.mock("../src/lib/backend-headers.ts", () => ({ backendClientHeaders: async () => ({}) }));
vi.mock("../src/lib/order-return.ts", () => ({ getReturnInfo: async () => null }));
vi.mock("../src/lib/data/cms-pages.ts", () => ({ linkablePages: async () => () => false }));
vi.mock("../src/lib/data/settings.ts", async (original) => ({
  ...(await original<object>()),
  getBusinessSettings: async () => null,
}));

const placed = (tax_lines: { rate: number; total: number }[]) => ({
  id: "order_1",
  display_id: 1,
  created_at: "2026-12-04T06:00:00.000Z",
  currency_code: "bdt",
  items: [
    {
      id: "ordli_1",
      title: "Camera",
      quantity: 1,
      unit_price: 5000,
      original_total: 5000,
      total: 4500,
      tax_lines,
    },
  ],
  item_total: 4500,
  item_discount_total: 500,
  shipping_total: 60,
  total: 4560,
});

const props = {
  params: Promise.resolve({ locale: "en", id: "order_1" }),
  searchParams: Promise.resolve({}),
} as const;
const text = (node: ReactNode) =>
  renderToStaticMarkup(node as ReactElement)
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
const confirmed = async () => {
  const { default: Page } = await import("../src/app/[locale]/order-confirmed/page.tsx");
  return text(await Page(props as never));
};
const account = async () => {
  const { default: Page } = await import("../src/app/[locale]/account/orders/[id]/page.tsx");
  const shell = (await Page(props as never)) as {
    props: { children: ReactNode };
  };
  return text(
    <NextIntlClientProvider locale={state.locale} messages={state.locale === "bn" ? bn : en}>
      {shell.props.children}
    </NextIntlClientProvider>,
  );
};

beforeEach(() => {
  state.locale = "en";
});

describe.each([
  ["order confirmation", confirmed],
  ["order in the account", account],
])("%s", (_name, page) => {
  it("shows the VAT under the total", async () => {
    state.order = placed([{ rate: 7.5, total: 313.95 }]);
    expect(await page()).toMatch(
      /Subtotal ৳5,000 .*− ৳500 .*৳60 .*Total ৳4,560 VAT \(7\.5%, included in prices\) ৳314/,
    );
    state.locale = "bn";
    expect(await page()).toContain("ভ্যাট (7.5%, দামে অন্তর্ভুক্ত) ৳314");
  });

  it("shows no VAT line without VAT on the order", async () => {
    state.order = placed([{ rate: 0, total: 0 }]);
    const shown = await page();
    expect(shown).toMatch(/Total ৳4,560/);
    expect(shown).not.toContain("VAT");
  });
});

it("order in the account after an exchange: its amounts come under the VAT (issue 2098)", async () => {
  state.order = placed([{ rate: 7.5, total: 313.95 }]);
  state.money = { to_return: 1000, paid: 3000, due: 560 };
  expect(await account()).toMatch(
    /Total ৳4,560 VAT \(7\.5%, included in prices\) ৳314 Items to return − ৳1,000 Paid ৳3,000 Still to pay ৳560/,
  );
  state.money = null;
});
