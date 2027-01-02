import type { MedusaContainer } from "@medusajs/framework/types";
import { MAX_EMAIL_ATTEMPTS, retryDue } from "../order-emails";
import { orderEmailOutdated } from "../outdated";
import {
  BACK_IN_STOCK,
  PRICE_DROP,
  REVIEW_REQUEST,
  STAFF_BUILDER_LEAD,
  STAFF_CONTACT_MESSAGE,
  STAFF_ALERTS_STOPPED,
  STAFF_PAYMENT_CHECKS,
  STAFF_SETTINGS_CHANGED,
  STAFF_PRODUCT_REQUESTS,
  STAFF_UNFINISHED_ORDERS,
  TEMPLATES,
} from "../templates";

/** What staff entered last about ful_1 (issue 483). */
let entered: string | null = null;
afterEach(() => {
  entered = null;
});

const ask = (
  order: object | null,
  template: string,
  ref: object = {},
  changes: object[] = [],
  settings: object | null = null,
) => {
  const container = {
    resolve: () => ({
      graph: async () => ({ data: order ? [order] : [] }),
      listOrderChanges: async () => changes,
      currentEvents: async () =>
        entered ? [{ fulfillment_id: "ful_1", status: entered, happened_at: "2026-12-24" }] : [],
      getSetting: async () => settings,
    }),
    hasRegistration: () => true,
  } as unknown as MedusaContainer;
  return orderEmailOutdated(container, template, { order_id: "order_1", ...ref });
};
const cancelled = { status: "canceled", fulfillments: [] };
const open = { status: "pending", fulfillments: [] };

describe("orderEmailOutdated", () => {
  it("placed and staff alert: not for a cancelled order; cancelled: only while it still is", async () => {
    for (const t of ["order-placed", "order-edited", "staff-new-order"]) {
      expect(await ask(cancelled, t)).toBe(true);
      expect(await ask(open, t)).toBe(false);
    }
    expect(await ask(cancelled, "order-canceled")).toBe(false);
    expect(await ask(open, "order-canceled")).toBe(true);
    // Archived after the cancel. An undone cancel clears `canceled_at`.
    const archived = { ...cancelled, status: "archived", canceled_at: "2026-12-24" };
    expect(await ask(archived, "order-canceled")).toBe(false);
    expect(await ask(archived, "order-placed")).toBe(true);
    expect(await ask({ ...archived, canceled_at: null }, "order-canceled")).toBe(true);
    expect(await ask(null, "order-canceled")).toBe(false); // the send itself reports the error
    expect(await ask(cancelled, "order-delivered")).toBe(false);
    expect(await ask(null, "order-placed")).toBe(false); // the send itself reports the error
    expect(await ask(cancelled, BACK_IN_STOCK)).toBe(false);
  });

  it.each(["order-shipped", "order-out-for-delivery", "order-delivery-failed"])(
    "%s: not for a parcel that is delivered, cancelled, on its way back or gone",
    async (template) => {
      if (template !== "order-shipped") {
        entered = template === "order-delivery-failed" ? "failed_attempt" : "out_for_delivery";
      }
      const booked = (status: string) => ({
        courier_booking: { consignment_id: "C1", status },
      });
      const shipped = (f: object, status = "pending") =>
        ask({ status, fulfillments: [{ id: "ful_1", ...f }, { id: "ful_2" }] }, template, {
          fulfillment_id: "ful_1",
        });
      expect(await shipped({})).toBe(false);
      expect(await shipped({ metadata: booked("in_transit") })).toBe(false);
      expect(await shipped({ delivered_at: "2026-12-24" })).toBe(true);
      expect(await shipped({ canceled_at: "2026-12-24" })).toBe(true);
      expect(await shipped({}, "canceled")).toBe(true);
      for (const status of ["delivered", "cancelled", "returning", "returned"])
        expect(await shipped({ metadata: booked(status) })).toBe(true);
      // Cancelled at the courier, then brought by our own people (issue 483).
      const own = { courier: "own_delivery", ...booked("cancelled") };
      expect(await shipped({ metadata: own })).toBe(false);
      // Or sent by hand: only a cancel after it left counts (issue 1882).
      for (const [hour, outdated] of [
        ["05", false],
        ["07", true],
      ] as const) {
        const booking = { status: "cancelled", status_at: `2026-12-24T${hour}:00:00Z` };
        const f = { shipped_at: "2026-12-24T06:00:00Z", metadata: { courier_booking: booking } };
        expect(await shipped(f)).toBe(outdated);
        const test = { ...f, metadata: { courier_booking: { ...booking, sandbox: true } } };
        expect(await shipped(test)).toBe(outdated);
      }
      expect(await ask(open, template, { fulfillment_id: "ful_1" })).toBe(true);
    },
  );

  it.each(["order-shipped", "order-out-for-delivery", "order-delivery-failed", "order-delivered"])(
    "%s: never for a parcel booked in a courier's test mode",
    async (template) => {
      const parcel = (booking: object, courier?: string) =>
        ask(
          {
            ...open,
            fulfillments: [{ id: "ful_1", metadata: { courier, courier_booking: booking } }],
          },
          template,
          { fulfillment_id: "ful_1" },
        );
      expect(await parcel({ status: "packed", sandbox: true })).toBe(true);
      expect(await parcel({ status: "packed" })).toBe(false);
      // Test booking cancelled, then brought by our own people: a real parcel.
      // Our own people have it, and staff entered what the email says (issue 483).
      entered = template === "order-delivery-failed" ? "failed_attempt" : "out_for_delivery";
      if (template === "order-shipped") entered = null;
      expect(await parcel({ status: "cancelled", sandbox: true }, "own_delivery")).toBe(false);
    },
  );

  it("a parcel email is old news once a later one is true; never the other way round", async () => {
    const at = (status: string, template: string, raw_status = "Delivery_Failed", off = "") => {
      const metadata = { courier_booking: { status, raw_status } };
      const email = { enabled: false, subject: { en: "", bn: "" }, body: { en: "", bn: "" } };
      return ask(
        { ...open, fulfillments: [{ id: "ful_1", metadata }] },
        template,
        { fulfillment_id: "ful_1" },
        [],
        off ? { templates: { [off]: { email } } } : null,
      );
    };
    expect(await at("out_for_delivery", "order-shipped")).toBe(true);
    expect(await at("failed_attempt", "order-shipped")).toBe(true);
    expect(await at("failed_attempt", "order-out-for-delivery")).toBe(true);
    expect(await at("out_for_delivery", "order-delivery-failed")).toBe(true);
    expect(await at("out_for_delivery", "order-out-for-delivery")).toBe(false);
    expect(await at("failed_attempt", "order-delivery-failed")).toBe(false);

    // Our own people bring it: whatever a courier says about it replaces nothing.
    for (const status of ["out_for_delivery", "failed_attempt", "delivered"]) {
      const metadata = {
        courier: "own_delivery",
        courier_booking: { status, raw_status: "Delivery_Failed" },
      };
      const own = { ...open, fulfillments: [{ id: "ful_1", metadata }] };
      expect(await ask(own, "order-shipped", { fulfillment_id: "ful_1" })).toBe(false);
    }

    // A parcel on hold sends no email, so the late one is still news.
    for (const raw of ["On_Hold", "hold", ""]) {
      expect(await at("failed_attempt", "order-shipped", raw)).toBe(false);
      expect(await at("failed_attempt", "order-out-for-delivery", raw)).toBe(false);
    }

    // The newer email is switched off in the shop: the late one is all the customer gets.
    const [failed, out] = ["order_delivery_failed", "order_out_for_delivery"];
    expect(await at("failed_attempt", "order-shipped", undefined, failed)).toBe(false);
    expect(await at("failed_attempt", "order-shipped", undefined, out)).toBe(true);
    expect(await at("out_for_delivery", "order-shipped", undefined, out)).toBe(false);
    expect(await at("failed_attempt", "order-out-for-delivery", undefined, failed)).toBe(false);
    expect(await at("out_for_delivery", "order-delivery-failed", undefined, out)).toBe(false);
    // An email that would be wrong is skipped all the same.
    expect(await at("delivered", "order-shipped", undefined, "order_delivered")).toBe(true);
  });

  it("no API booking: only while it is what staff entered last (issue 483)", async () => {
    const sent = { ...open, fulfillments: [{ id: "ful_1", shipped_at: "2026-12-24" }] };
    const at = (status: string | null, template: string, off = "") => {
      entered = status;
      const email = { enabled: false, subject: { en: "", bn: "" }, body: { en: "", bn: "" } };
      const settings = off ? { templates: { [off]: { email } } } : null;
      return ask(sent, template, { fulfillment_id: "ful_1" }, [], settings);
    };
    expect(await at("out_for_delivery", "order-out-for-delivery")).toBe(false);
    expect(await at("failed_attempt", "order-delivery-failed")).toBe(false);
    // Overtaken, or withdrawn.
    for (const status of ["at_hub", "failed_attempt", null])
      expect(await at(status, "order-out-for-delivery")).toBe(true);
    for (const status of ["out_for_delivery", null])
      expect(await at(status, "order-delivery-failed")).toBe(true);
    expect(await at("at_hub", "order-shipped")).toBe(false);
    expect(await at(null, "order-shipped")).toBe(false);
    expect(await at("out_for_delivery", "order-shipped")).toBe(true);
    expect(await at("failed_attempt", "order-shipped")).toBe(true);
    // The newer email is switched off in the shop: the late one is all the customer gets.
    expect(await at("failed_attempt", "order-shipped", "order_delivery_failed")).toBe(false);
    expect(await at(null, "order-out-for-delivery", "order_delivery_failed")).toBe(true);
  });

  it("shipped: old news once staff ticked out for delivery, but not for a parcel sent later", async () => {
    const shipped = (shipped_at: string) =>
      ask(
        {
          ...open,
          metadata: { tracking: { out_for_delivery_at: "2026-12-24T10:00:00Z" } },
          fulfillments: [{ id: "ful_1", shipped_at }],
        },
        "order-shipped",
        { fulfillment_id: "ful_1" },
      );
    expect(await shipped("2026-12-24T09:00:00Z")).toBe(true);
    expect(await shipped("2026-12-24T11:00:00Z")).toBe(false);
  });

  it("ready for pickup: not once collected, cancelled or no longer ready", async () => {
    const ready = { ...open, metadata: { pickup_ready: true } };
    expect(await ask(ready, "order-ready-for-pickup")).toBe(false);
    expect(await ask(open, "order-ready-for-pickup")).toBe(true);
    expect(await ask({ ...ready, status: "canceled" }, "order-ready-for-pickup")).toBe(true);
    const collected = { ...ready, fulfillments: [{ id: "f", delivered_at: "2026-12-24" }] };
    expect(await ask(collected, "order-ready-for-pickup")).toBe(true);
  });

  it("customer cancel alert: a request is old news once the order is cancelled", async () => {
    const by = (outcome: string) => ({ customer_cancel: { at: "2026-12-24", outcome } });
    const t = "staff-customer-cancel";
    expect(await ask({ ...open, metadata: by("requested") }, t)).toBe(false);
    expect(await ask({ ...cancelled, metadata: by("requested") }, t)).toBe(true);
    expect(await ask({ ...cancelled, metadata: by("cancelled") }, t)).toBe(false);
  });

  it("customer return alert: only while that request waits for staff", async () => {
    const order = { ...open, customer_id: "cus_1" };
    const at = (...changes: object[]) => ask(order, "staff-return-request", {}, changes);
    expect(await at({ change_type: "return_request", created_by: "cus_1" })).toBe(false);
    expect(await at()).toBe(true); // confirmed or cancelled
    expect(await at({ change_type: "return_request", created_by: "user_1" })).toBe(true);
    expect(await at({ change_type: "edit", created_by: "user_1" })).toBe(true);
  });
});

describe("retryDue", () => {
  it("tries again at 10 min, 30 min, 1 h, 4 h and 12 h, then never", () => {
    const at = new Date("2026-12-24T00:00:00Z");
    const due = (attempts: number, min: number) =>
      retryDue(at, attempts, new Date(at.getTime() + min * 60_000));
    [10, 30, 60, 240, 720].forEach((min, i) => {
      expect(due(i + 1, min - 1)).toBe(false);
      expect(due(i + 1, min)).toBe(true);
    });
    expect(MAX_EMAIL_ATTEMPTS).toBe(6);
    expect(due(MAX_EMAIL_ATTEMPTS, 23 * 60)).toBe(false);
  });

  it("no email with a link that expires can be stored, so none is retried", () => {
    // They are sent straight to Brevo (docs/runbooks/order-emails.md). One that is added here
    // would be retried for 12 hours: give it a limit of its own first.
    for (const id of [
      ...TEMPLATES,
      BACK_IN_STOCK,
      PRICE_DROP,
      REVIEW_REQUEST,
      STAFF_BUILDER_LEAD,
      STAFF_CONTACT_MESSAGE,
      STAFF_PRODUCT_REQUESTS,
      STAFF_UNFINISHED_ORDERS,
      STAFF_ALERTS_STOPPED,
      STAFF_PAYMENT_CHECKS,
      STAFF_SETTINGS_CHANGED,
    ])
      expect(id).not.toMatch(/reset|password|confirm|invite|sign-?in|login|otp|code|link/);
  });
});
