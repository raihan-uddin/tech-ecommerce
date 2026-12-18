import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FlashDealGate } from "../src/components/home/FlashCountdown.tsx";
import { SaleBar } from "../src/components/shell/SaleBar.tsx";
import type { SaleBarOffer } from "../src/lib/catalog/campaigns.ts";

// Sale bar (issue 1437): a coupon that ends before the offer has its own browser gate, so a tab
// left open stops showing the coupon line at the coupon's end while the offer's line stays.

const labels = {
  region: "Current offer",
  flash: "Flash Deals",
  endsIn: "ends in",
  clock: "{d}d : {h}h : {m}m",
  endsAt: (date: string) => `Ends ${date}`,
  code: (code: string, off: string) => `Use code ${code} — ${off}`,
  offAmount: (amount: string) => `${amount} off`,
  offPercent: (n: string) => `${n}% off`,
};
const OFFER_END = "2026-12-31T00:00:00Z";
const COUPON_END = "2026-12-21T00:00:00Z";
const offer = (couponEnd: string | null): SaleBarOffer => ({
  title: { en: "Winter sale", bn: "শীতের সেল" },
  endsAt: OFFER_END,
  path: "/campaign/winter-sale",
  coupon: { code: "SAVE5", type: "percentage", value: 5, endsAt: couponEnd },
  expiresAt: couponEnd ?? OFFER_END,
});

/** Every FlashDealGate in the element tree (without rendering client components). */
function gates(node: ReactNode): ReactElement<{ endsAt: string; children: ReactNode }>[] {
  if (Array.isArray(node)) return node.flatMap(gates);
  if (!isValidElement<{ children?: ReactNode; endsAt?: string }>(node)) return [];
  const own =
    node.type === FlashDealGate
      ? [node as ReactElement<{ endsAt: string; children: ReactNode }>]
      : [];
  return [...own, ...gates(node.props.children)];
}

describe("SaleBar coupon gate (issue 1437)", () => {
  it("a coupon with an end: the coupon line sits in its own gate at the coupon's end", () => {
    const tree = SaleBar({ offer: offer(COUPON_END), locale: "en", labels });
    const [outer, ...inner] = gates(tree);
    expect(outer!.props.endsAt).toBe(OFFER_END);
    expect(inner.map((g) => g.props.endsAt)).toEqual([COUPON_END]);
    expect(renderToStaticMarkup(<>{inner[0]!.props.children}</>)).toBe(
      '<span class="font-medium">Use code SAVE5 — 5% off</span>',
    );
  });

  it("an open-ended coupon: no gate of its own; the HTML is the same either way", () => {
    const tree = SaleBar({ offer: offer(null), locale: "en", labels });
    expect(gates(tree).map((g) => g.props.endsAt)).toEqual([OFFER_END]);
    const html = (end: string | null) =>
      renderToStaticMarkup(<SaleBar offer={offer(end)} locale="en" labels={labels} />);
    // Server HTML (and cached copies) show the coupon until the gate hides it in the browser.
    expect(html(COUPON_END)).toContain("Use code SAVE5 — 5% off");
    expect(html(COUPON_END)).toBe(html(null));
  });
});
