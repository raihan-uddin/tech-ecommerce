import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import { SummaryPackageRow } from "../src/components/cart/SummaryPackageRow.tsx";
import { CheckoutForm } from "../src/components/checkout/CheckoutForm.tsx";
import { groupCartLines, type PackageGroup } from "../src/lib/builder/cart-package.ts";
import type { CartLineView } from "../src/lib/cart-view.ts";
import en from "../messages/en.json" with { type: "json" };
import bn from "../messages/bn.json" with { type: "json" };

vi.mock("../src/i18n/navigation.ts", () => ({
  Link: ({ href, children, ...rest }: { href: string; children?: React.ReactNode }) =>
    createElement("a", { href, ...rest }, children),
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));
vi.mock("../src/lib/actions/checkout.ts", () => ({
  placeOrder: async () => ({ status: "idle" }),
}));

const PKG_META = (role: string, install = "phone", id = "pkg_0123456789abcdef") => ({
  id,
  role,
  label: {
    en: "CCTV package · Home / flat · 2 cameras",
    bn: "সিসিটিভি প্যাকেজ · বাসা / ফ্ল্যাট · 2টি ক্যামেরা",
  },
  edit: "eyJhIjoxfQ",
  install,
});

const pkgLines = (install = "phone"): CartLineView[] => [
  {
    id: "li_cam",
    variantId: "v_cam",
    productId: "p_cam",
    title: "2MP Indoor Camera",
    unitPrice: 1450,
    quantity: 2,
    total: 2900,
    pkg: PKG_META("camera", install),
  },
  {
    id: "li_rec",
    variantId: "v_rec",
    productId: "p_rec",
    title: "4-ch XVR Recorder",
    unitPrice: 3300,
    quantity: 1,
    total: 3300,
    pkg: PKG_META("recorder", install),
  },
];

const ordinaryLine: CartLineView = {
  id: "li_mouse",
  variantId: "v_mouse",
  productId: "p_mouse",
  title: "USB Mouse",
  unitPrice: 500,
  quantity: 1,
  total: 500,
};

const renderCheckout = (
  items: CartLineView[],
  locale: "en" | "bn" = "en",
  installationPhone?: string,
) => {
  const count = items.reduce((n, i) => n + i.quantity, 0);
  const subtotal = items.reduce((n, i) => n + i.total, 0);
  const msgs = locale === "bn" ? bn : en;
  return renderToStaticMarkup(
    createElement(NextIntlClientProvider, {
      locale,
      messages: { checkout: msgs.checkout, cart: msgs.cart, error: msgs.error },
      children: createElement(CheckoutForm, {
        locale,
        items,
        count,
        subtotal,
        delivery: undefined,
        pickups: [],
        pickupAddress: undefined,
        payment: { delivery: [], pickup: [] },
        legalPages: { terms: false, refund: false, privacy: false },
        installationPhone: installationPhone ?? msgs.builder.installationPhone,
      }),
    }),
  );
};

describe("SummaryPackageRow (issue 1351)", () => {
  it("renders package label with item count, total, and phone installation text without an amount", () => {
    const group = groupCartLines(pkgLines("phone"))[0] as PackageGroup;
    const html = renderToStaticMarkup(
      createElement(SummaryPackageRow, {
        group,
        text: "CCTV package · Home / flat · 2 cameras (3 items)",
        installationPhone: en.builder.installationPhone,
      }),
    );
    expect(html).toContain('data-testid="summary-package"');
    expect(html).toContain("CCTV package · Home / flat · 2 cameras (3 items)");
    expect(html).toContain("৳6,200");
    expect(html).toContain('data-testid="summary-package-installation"');
    expect(html).toContain("Installation: price confirmed over the phone");
    const installSpan = html.slice(html.indexOf('data-testid="summary-package-installation"'));
    expect(installSpan.slice(0, installSpan.indexOf("</span>"))).not.toContain("৳");
  });

  it.each(["band", "self", "survey", "off", ""])(
    "omits phone installation note when install=%s",
    (install) => {
      const group = groupCartLines(pkgLines(install))[0] as PackageGroup;
      const html = renderToStaticMarkup(
        createElement(SummaryPackageRow, {
          group,
          text: "CCTV package · Home / flat · 2 cameras (3 items)",
          installationPhone: en.builder.installationPhone,
        }),
      );
      expect(html).not.toContain("summary-package-installation");
    },
  );
});

describe("CheckoutForm OrderSummary package grouping (issue 1351)", () => {
  it("collapses a builder package into one line in EN and বাংলা, keeping ordinary lines and exact totals", () => {
    const items = [...pkgLines("phone"), ordinaryLine];
    const enHtml = renderCheckout(items, "en");
    expect(enHtml.match(/data-testid="summary-package"/g)).toHaveLength(1);
    expect(enHtml).toContain("CCTV package · Home / flat · 2 cameras (3 items)");
    expect(enHtml).toContain("৳6,200");
    expect(enHtml).toContain("USB Mouse");
    expect(enHtml).toContain("৳500");
    expect(enHtml).not.toContain("2MP Indoor Camera");
    expect(enHtml).not.toContain("4-ch XVR Recorder");
    // Exact total = sum of all lines (2900 + 3300 + 500 = 6700).
    expect(enHtml).toContain("৳6,700");
    expect(enHtml).toContain("Installation: price confirmed over the phone");

    const bnHtml = renderCheckout(items, "bn");
    expect(bnHtml.match(/data-testid="summary-package"/g)).toHaveLength(1);
    expect(bnHtml).toContain("সিসিটিভি প্যাকেজ · বাসা / ফ্ল্যাট · 2টি ক্যামেরা (3টি পণ্য)");
    expect(bnHtml).toContain(bn.builder.installationPhone);
    expect(bnHtml).toContain("৳6,700");
  });

  it("leaves carts without packages completely unchanged", () => {
    const html = renderCheckout([ordinaryLine], "en");
    expect(html).not.toContain('data-testid="summary-package"');
    expect(html).toContain("USB Mouse");
    expect(html).toContain("৳500");
  });
});
