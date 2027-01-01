import { createTranslator } from "next-intl";
import type { ReactElement } from "react";
import { prerender } from "react-dom/static.edge";
import { expect, it, vi } from "vitest";
import bn from "../messages/bn.json" with { type: "json" };
import en from "../messages/en.json" with { type: "json" };

// The confirmation page says how the installation of a builder package is paid (issue 2106).

const state = vi.hoisted(() => ({
  locale: "en" as "en" | "bn",
  order: {} as object,
}));
vi.mock("next-intl/server", () => ({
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
  stockShort: () => false,
}));
vi.mock("../src/lib/account.ts", () => ({ currentCustomer: async () => null }));
vi.mock("../src/lib/data/settings.ts", async (original) => ({
  ...(await original<object>()),
  getBusinessSettings: async () => null,
}));

const placed = (install: string, install_amount: number | null = null) => ({
  id: "order_1",
  display_id: 1,
  created_at: "2026-12-04T06:00:00.000Z",
  currency_code: "bdt",
  items: ["ordli_1", "ordli_2"].map((id) => ({
    id,
    title: "Camera",
    quantity: 1,
    unit_price: 5000,
    original_total: 5000,
    total: 5000,
    metadata: {
      package: {
        id: "pkg_0123456789abcdef",
        label: { en: "CCTV package · Home", bn: "সিসিটিভি প্যাকেজ · বাসা" },
        install,
        install_amount,
      },
    },
  })),
  item_total: 10000,
  shipping_total: 60,
  total: 10060,
});

const confirmed = async (order: object, locale: "en" | "bn" = "en") => {
  Object.assign(state, { locale, order });
  const { default: Page } = await import("../src/app/[locale]/order-confirmed/page.tsx");
  const page = await Page({
    params: Promise.resolve({ locale }),
    searchParams: Promise.resolve({}),
  } as never);
  const { prelude } = await prerender(page as ReactElement);
  return (await new Response(prelude).text()).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
};

it.each([
  ["en", "Installation: price confirmed over the phone"],
  ["bn", "ইনস্টলেশন: দাম ফোনে নিশ্চিত করা হবে"],
] as const)("%s, by phone: said once under the total, with no amount", async (locale, text) => {
  // An amount in the data changes nothing.
  const page = await confirmed(placed("phone", 2600), locale);
  expect(page.split(text)).toHaveLength(2);
  expect(page).not.toContain("৳2,600");
  expect(page.indexOf("৳10,060")).toBeLessThan(page.indexOf(text));
});

it.each([
  ["en", "Installation ৳2,600 Paid at installation. Not part of this order."],
  ["bn", "ইনস্টলেশন ৳2,600 ইনস্টলেশনের সময় পেমেন্ট করবেন। এই অর্ডারের মধ্যে এটি ধরা নেই।"],
] as const)("%s, paid there: the amount, outside the total", async (locale, text) => {
  const page = await confirmed(placed("band", 2600), locale);
  expect(page).toContain(text);
  expect(page).toContain("৳10,060");
  expect(page).not.toContain("৳12,660");
});

it("paid there with no amount on the order: only how it is paid", async () => {
  expect(await confirmed(placed("band"))).toContain(
    "Installation Paid at installation. Not part of this order.",
  );
});

it("the customer installs: nothing is said", async () => {
  expect(await confirmed(placed("self"))).not.toMatch(/installation/i);
});
