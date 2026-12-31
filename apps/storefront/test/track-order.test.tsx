import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import { TrackingTimeline } from "../src/components/account/TrackingTimeline.tsx";
import { GuestStepper } from "../src/components/track/GuestStepper.tsx";
import { TrackOrderForm } from "../src/components/track/TrackOrderForm.tsx";
import {
  COURIER_STATUSES,
  courierStatusOf,
  RETURN_STATE_MESSAGE_KEYS,
  TRACKING_MESSAGE_KEYS,
  type Shipment,
} from "../src/lib/orders.ts";
import en from "../messages/en.json" with { type: "json" };
import bn from "../messages/bn.json" with { type: "json" };

vi.mock("../src/lib/actions/track.ts", () => ({
  lookupOrder: async () => ({ status: "idle" }),
  cancelGuestOrder: async () => ({ status: "notFound" }),
}));
vi.mock("../src/components/Turnstile.tsx", () => ({ Turnstile: () => null }));

// Guest lookup by tracking number and the courier's status line (issue 1619). Switching the
// form and the lookup itself are covered end to end (e2e/tests/track-order.spec.ts).

const messages = (locale: "en" | "bn") => {
  const m = locale === "bn" ? bn : en;
  return {
    track: m.track,
    turnstile: m.turnstile,
    cancelOrder: m.cancelOrder,
    exchange: m.exchange,
    // What the page passes: only the listed "account" messages.
    account: Object.fromEntries(TRACKING_MESSAGE_KEYS.map((k) => [k, m.account[k]])),
    returnRequest: Object.fromEntries(
      RETURN_STATE_MESSAGE_KEYS.map((k) => [k, m.returnRequest[k]]),
    ),
  };
};
const render = (locale: "en" | "bn", children: ReturnType<typeof createElement>) =>
  renderToStaticMarkup(
    createElement(NextIntlClientProvider, {
      locale,
      timeZone: "Asia/Dhaka",
      messages: messages(locale) as unknown as typeof en,
      children,
    }),
  );

describe("courier status labels", () => {
  it("the storefront knows exactly the backend's statuses", () => {
    // Read as text: the backend's source is not built with the storefront's compiler options.
    const source = readFileSync(
      new URL("../../backend/src/lib/courier-api/provider.ts", import.meta.url),
      "utf8",
    );
    const list = /COURIER_STATUSES = \[([^\]]+)\]/.exec(source)![1]!;
    expect([...COURIER_STATUSES]).toEqual([...list.matchAll(/"([a-z_]+)"/g)].map((m) => m[1]));
    expect(COURIER_STATUSES).toHaveLength(10);
  });

  it("every status has an English and a Bangla label", () => {
    for (const m of [en, bn]) {
      expect(Object.keys(m.account.courierStatus).sort()).toEqual([...COURIER_STATUSES].sort());
      for (const label of Object.values(m.account.courierStatus)) expect(label.trim()).not.toBe("");
    }
    expect(en.account.courierStatus.in_transit).toBe("In transit");
    expect(bn.account.courierStatus.in_transit).toBe("পথে আছে");
    expect(Object.values(bn.account.courierStatus).join("")).not.toMatch(/[A-Za-z0-9০-৯]/);
  });

  it("no status (booked by hand) or an unknown one reads as nothing; a bad time is dropped", () => {
    expect(courierStatusOf({ courier_status: null, courier_status_at: null })).toBeNull();
    expect(courierStatusOf({})).toBeNull();
    expect(courierStatusOf({ courier_status: "teleported", courier_status_at: null })).toBeNull();
    expect(
      courierStatusOf({ courier_status: "at_hub", courier_status_at: "2026-12-24T03:05:00.000Z" }),
    ).toEqual({ status: "at_hub", at: "2026-12-24T03:05:00.000Z" });
    expect(courierStatusOf({ courier_status: "at_hub", courier_status_at: "soon" })).toEqual({
      status: "at_hub",
      at: null,
    });
  });
});

// The guest lookup and the account order page (issue 1717) show the same line.
describe.each([
  ["GuestStepper", GuestStepper],
  ["TrackingTimeline", TrackingTimeline],
] as const)("%s courier status line", (_name, Stepper) => {
  const shipment = (over: Partial<Shipment>): Shipment => ({
    courier: "Pathao",
    tracking_number: "DT010126TESTAB",
    tracking_url: null,
    shipped_at: "2026-12-23T06:00:00.000Z",
    delivered_at: null,
    ...over,
  });
  const stepper = (locale: "en" | "bn", shipments: Shipment[]) =>
    render(
      locale,
      createElement(Stepper, {
        steps: [{ key: "placed", at: "2026-12-22T06:00:00.000Z", done: true }],
        shipments,
        status: "shipped",
        pickup: false,
        locale,
      }),
    );
  const at = { courier_status: "in_transit", courier_status_at: "2026-12-24T03:05:00.000Z" };

  it("shows the status and its time in English and Bangla (Latin digits)", () => {
    const html = stepper("en", [shipment(at)]);
    expect(html).toContain("Courier status: In transit");
    expect(html).toMatch(/<time dateTime="2026-12-24T03:05:00.000Z">updated [^<]*9:05/i);
    const bangla = stepper("bn", [shipment(at)]);
    expect(bangla).toContain("কুরিয়ারের স্ট্যাটাস: পথে আছে");
    expect(bangla).toMatch(/<time[^>]*>আপডেট [^<]*9:05/);
    expect(bangla).not.toMatch(/[০-৯]/);
  });

  it("a parcel that came back or is lost: says so, not that nothing was sent yet (issue 1965)", () => {
    const html = (locale: "en" | "bn", didNotArrive: boolean) =>
      render(
        locale,
        createElement(Stepper, {
          steps: [{ key: "placed", at: "2026-12-22T06:00:00.000Z", done: true }],
          shipments: [],
          status: "processing",
          pickup: false,
          locale,
          didNotArrive,
        }),
      );
    for (const [locale, m] of [["en", en] as const, ["bn", bn] as const]) {
      expect(html(locale, true)).toContain(m.account.parcelDidNotArrive);
      expect(html(locale, true)).not.toContain(m.account.noShipmentYet);
      expect(html(locale, false)).toContain(m.account.noShipmentYet);
      expect(html(locale, false)).not.toContain(m.account.parcelDidNotArrive);
    }
  });

  it("own delivery: our own team brings it, no courier, number or link (issue 483)", () => {
    const own = shipment({ courier: "Own delivery", tracking_number: null, own_delivery: true });
    const html = stepper("en", [own]);
    expect(html).toContain("Delivery by our own team");
    expect(html).not.toMatch(/Own delivery|Courier:|Tracking number|<a /);
    const bangla = stepper("bn", [own]);
    expect(bangla).toContain("ডেলিভারির দায়িত্বে: আমাদের নিজস্ব টিম");
    expect(bangla).not.toMatch(/Own delivery|কুরিয়ার:|ট্র্যাকিং নম্বর/);
  });

  it("updates from our team: newest first, notes as plain text (issue 483)", () => {
    const events = [
      { status: "at_hub", at: "2026-12-24T03:05:00.000Z", branch: "Sylhet", note: null },
      { status: null, at: "2026-12-24T04:00:00.000Z", branch: null, note: "<b>Call</b> us" },
      { status: "failed_attempt", at: "2026-12-24T05:00:00.000Z", branch: null, note: null },
      { status: "teleported", at: "2026-12-24T06:00:00.000Z", branch: null, note: null },
    ];
    const html = stepper("en", [shipment({ events })]);
    expect(html).toContain("Updates from our team");
    expect(html).toContain("At the delivery branch · Sylhet");
    expect(html).toContain("&lt;b&gt;Call&lt;/b&gt; us");
    expect(html).not.toContain("teleported");
    expect(html.indexOf("Delivery attempt failed")).toBeLessThan(html.indexOf("Sylhet"));
    const bangla = stepper("bn", [shipment({ events })]);
    expect(bangla).toContain("আমাদের টিমের দেওয়া আপডেট");
    expect(bangla).toContain("ডেলিভারি দেওয়া যায়নি");
    expect(bangla).not.toMatch(/[০-৯]/);
    expect(stepper("en", [shipment({ events: [] })])).not.toContain("parcel-events");
  });

  it("shows nothing extra for a parcel booked by hand or an unknown status", () => {
    for (const s of [
      shipment({}),
      shipment({ courier_status: null, courier_status_at: null }),
      shipment({ courier_status: "teleported", courier_status_at: at.courier_status_at }),
    ]) {
      const html = stepper("en", [s]);
      expect(html).toContain("Tracking number: DT010126TESTAB");
      expect(html).not.toContain("courier-status");
      expect(html).not.toContain("Courier status");
    }
  });
});

describe("TrackOrderForm", () => {
  it("offers order number or tracking number, order number first, every field labelled", () => {
    const html = render("en", createElement(TrackOrderForm));
    expect(html).toMatch(/<fieldset><legend[^>]*>Find your order by<\/legend>/);
    expect(html).toMatch(/<input type="radio"[^>]*name="by" checked="" value="order"/);
    expect(html).toMatch(/<input type="radio"[^>]*name="by" value="tracking"/);
    expect(html.match(/type="radio"/g)).toHaveLength(2);
    expect(html).toMatch(/<label[^>]*>Order ID/);
    expect(html).toContain('name="display_id"');
    expect(html).not.toContain('name="tracking_number"');
    expect(html).toMatch(/<label[^>]*>Phone number/);
  });

  it("the intro fits both choices, in English and Bangla (issue 1717)", () => {
    const en = render("en", createElement(TrackOrderForm));
    expect(en).toContain("enter your order ID or tracking number, and the phone number");
    const bn = render("bn", createElement(TrackOrderForm));
    expect(bn).toContain("অর্ডার নম্বর অথবা ট্র্যাকিং নম্বর, আর চেকআউটে দেওয়া মোবাইল নম্বর");
  });

  it("is translated", () => {
    const html = render("bn", createElement(TrackOrderForm));
    expect(html).toContain("যা দিয়ে অর্ডার খুঁজবেন");
    expect(html).toContain("ট্র্যাকিং নম্বর");
  });

  it("every new message has its Bangla twin", () => {
    expect(Object.keys(bn.track).sort()).toEqual(Object.keys(en.track).sort());
  });
});
