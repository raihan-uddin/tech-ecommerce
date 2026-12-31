import { createTranslator } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { PackageGroup } from "../src/lib/builder/cart-package.ts";
import en from "../messages/en.json" with { type: "json" };
import bn from "../messages/bn.json" with { type: "json" };

// The cart's package group (P-09, issues 594 and 1328): installation priced over the phone is
// said in the group, with no amount, and the package total is the parts only.

const messages = { en, bn } as const;
vi.mock("next-intl/server", () => ({
  getTranslations: async ({ locale, namespace }: { locale: "en" | "bn"; namespace: string }) =>
    createTranslator({ locale, messages: messages[locale], namespace: namespace as never }),
}));
// The Remove button is a client component with a server action: not under test here.
vi.mock("../src/components/cart/CartLineControls.tsx", () => ({ RemovePackageButton: () => null }));

const { CartPackageGroup } = await import("../src/components/cart/CartPackageGroup.tsx");

const group = (install: string): PackageGroup => ({
  kind: "package",
  id: "pkg_0123456789abcdef",
  label: {
    en: "CCTV package · Home / flat · 2 cameras",
    bn: "সিসিটিভি প্যাকেজ · বাসা / ফ্ল্যাট · 2টি ক্যামেরা",
  },
  edit: "eyJhIjoxfQ",
  install,
  lines: [
    {
      id: "li_1",
      variantId: "v1",
      productId: "p1",
      title: "Camera",
      unitPrice: 1450,
      quantity: 2,
      total: 2900,
    },
    {
      id: "li_2",
      variantId: "v2",
      productId: "p2",
      title: "Recorder",
      unitPrice: 3300,
      quantity: 1,
      total: 3300,
    },
  ],
  count: 3,
  total: 6200,
});

const html = async (install: string, locale: "en" | "bn" = "en", installation?: number) =>
  renderToStaticMarkup(
    await CartPackageGroup({ group: group(install), issues: new Map(), locale, installation }),
  );

describe("cart package group: installation", () => {
  it.each([
    ["en", "Installation: price confirmed over the phone"],
    ["bn", "ইনস্টলেশন: দাম ফোনে নিশ্চিত করা হবে"],
  ] as const)("%s: by phone, the group says so with no amount", async (locale, text) => {
    const out = await html("phone", locale);
    expect(out).toContain('data-testid="cart-package-installation"');
    expect(out).toContain(text);
    const row = out.slice(out.indexOf('data-testid="cart-package-installation"'));
    expect(row.slice(0, row.indexOf("</li>"))).not.toContain("৳");
    // The package total is the parts' prices only.
    expect(out).toContain("৳6,200");
  });

  it.each(["band", "self", "survey", "off", ""])("%s: no installation row", async (install) => {
    expect(await html(install)).not.toContain("cart-package-installation");
  });
});

describe("cart package group: installation priced by bands (issue 592)", () => {
  it.each([
    [
      "en",
      "Installation",
      "Paid at installation. Not part of this order.",
      "Package with installation",
    ],
    [
      "bn",
      "ইনস্টলেশন",
      "ইনস্টলেশনের সময় পেমেন্ট করবেন। এই অর্ডারের মধ্যে এটি ধরা নেই।",
      "ইনস্টলেশনসহ প্যাকেজ",
    ],
  ] as const)(
    "%s: the amount, that it is not part of the order, and the package with installation",
    async (locale, label, note, withLabel) => {
      const out = await html("band", locale, 2000);
      // The parts total stays what it was, and comes first.
      const footer = out.slice(out.indexOf("<footer"), out.indexOf("</footer>"));
      expect(footer).toContain("৳6,200");
      expect(footer).not.toContain("৳8,200");
      const block = out.slice(out.indexOf('data-testid="cart-package-installation"'));
      expect(out.indexOf("</footer>")).toBeLessThan(out.indexOf("cart-package-installation"));
      expect(block).toContain(label);
      expect(block).toContain("৳2,000");
      expect(block).toContain(note);
      const figure = block.slice(block.indexOf('data-testid="cart-package-with-installation"'));
      expect(figure).toContain(withLabel);
      expect(figure).toContain("৳8,200");
    },
  );

  it.each(["phone", "self", "survey", "off", ""])(
    "%s: an amount is never shown, whatever the page passes",
    async (install) => {
      const out = await html(install, "en", 2000);
      expect(out).not.toContain("cart-package-with-installation");
      expect(out).not.toContain("৳2,000");
      expect(out).not.toContain("৳8,200");
    },
  );
});

describe("cart package group: a 4G-only package (issue 1350)", () => {
  it.each(["en", "bn"] as const)(
    "%s: no recorder line, the cameras and the total",
    async (locale) => {
      const only4g: PackageGroup = {
        ...group("band"),
        lines: [
          {
            id: "li_4g",
            variantId: "v4g",
            productId: "p4g",
            title: "Solar 4G Camera",
            unitPrice: 9000,
            quantity: 2,
            total: 18000,
          },
        ],
        count: 2,
        total: 18000,
      };
      const out = renderToStaticMarkup(
        await CartPackageGroup({ group: only4g, issues: new Map(), locale }),
      );
      expect(out.match(/data-testid="cart-package-line"/g)).toHaveLength(1);
      expect(out).toContain("Solar 4G Camera");
      expect(out).toContain("৳18,000");
    },
  );
});
