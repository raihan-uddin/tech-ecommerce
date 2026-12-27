import { orderDeliveredAt, reviewRequestHour, type ReviewOrder } from "../review-request";

// When an order counts as delivered for the review request (issue 559).
const order = (o: Partial<ReviewOrder>): ReviewOrder => ({
  id: "order_1",
  display_id: 1042,
  status: "pending",
  ...o,
});
const parcel = (delivered_at: string | null, extra: object = {}) => ({ delivered_at, ...extra });

describe("reviewRequestHour (issue 559)", () => {
  it("is 09:00 to 21:00 in Dhaka (UTC+6)", () => {
    const at = (utc: string) => reviewRequestHour(new Date(`2026-12-24T${utc}:00Z`));
    expect(at("02:59")).toBe(false); // 08:59
    expect(at("03:00")).toBe(true); // 09:00
    expect(at("14:59")).toBe(true); // 20:59
    expect(at("15:00")).toBe(false); // 21:00
    expect(at("20:00")).toBe(false); // 02:00 the next day
  });
});

describe("orderDeliveredAt (issue 559)", () => {
  it("is the latest parcel's time once every parcel is delivered", () => {
    expect(orderDeliveredAt(order({ fulfillments: [parcel("2026-12-01T10:00:00Z")] }))).toEqual(
      new Date("2026-12-01T10:00:00Z"),
    );
    expect(
      orderDeliveredAt(
        order({
          fulfillments: [
            parcel("2026-12-01T10:00:00Z"),
            parcel("2026-12-03T10:00:00Z"),
            // A cancelled parcel is not waited for.
            parcel(null, { canceled_at: "2026-12-01T09:00:00Z" }),
          ],
        }),
      ),
    ).toEqual(new Date("2026-12-03T10:00:00Z"));
  });

  it("is null while a parcel is on its way, and for an order without a parcel", () => {
    expect(orderDeliveredAt(order({}))).toBeNull();
    expect(
      orderDeliveredAt(order({ fulfillments: [parcel("2026-12-01T10:00:00Z"), parcel(null)] })),
    ).toBeNull();
  });

  it("is null for a cancelled order, a return, and a parcel the courier is bringing back", () => {
    const delivered = [parcel("2026-12-01T10:00:00Z")];
    expect(orderDeliveredAt(order({ status: "canceled", fulfillments: delivered }))).toBeNull();
    expect(orderDeliveredAt(order({ fulfillments: delivered, returns: [{}] }))).toBeNull();
    // Closed because the old product of an exchange or claim never came (issue 2003).
    for (const kind of ["exchange", "claim"]) {
      const closed = (x: object) =>
        order({ fulfillments: delivered, returns: [{ canceled_at: "2026-12-02", [kind]: x }] });
      expect(orderDeliveredAt(closed({ canceled_at: null }))).toBeNull();
      expect(orderDeliveredAt(closed({ canceled_at: "2026-12-02" }))).not.toBeNull();
    }
    // Refunded, in full or in part, without a return.
    const refunded = [{ payments: [{ refunds: [{ id: "ref_1" }] }] }];
    expect(
      orderDeliveredAt(order({ fulfillments: delivered, payment_collections: refunded })),
    ).toBeNull();
    // A cancelled return request does not count.
    expect(
      orderDeliveredAt(
        order({ fulfillments: delivered, returns: [{ canceled_at: "2026-12-02" }] }),
      ),
    ).not.toBeNull();
    for (const status of ["returning", "returned"]) {
      expect(
        orderDeliveredAt(
          order({
            fulfillments: [
              parcel("2026-12-01T10:00:00Z", { metadata: { courier_booking: { status } } }),
            ],
          }),
        ),
      ).toBeNull();
    }
    // Booked in the courier's test mode: no parcel reached the customer.
    const test = { courier_booking: { status: "delivered", sandbox: true } };
    expect(
      orderDeliveredAt(
        order({ fulfillments: [parcel("2026-12-01T10:00:00Z", { metadata: test })] }),
      ),
    ).toBeNull();
    // That booking was cancelled before the parcel was sent by hand (issue 1882).
    const sent = (status_at: string) =>
      orderDeliveredAt(
        order({
          fulfillments: [
            parcel("2026-12-01T10:00:00Z", {
              shipped_at: "2026-12-01T06:00:00Z",
              metadata: { courier_booking: { status: "cancelled", sandbox: true, status_at } },
            }),
          ],
        }),
      );
    expect(sent("2026-12-01T05:00:00Z")).toEqual(new Date("2026-12-01T10:00:00Z"));
    expect(sent("2026-12-01T07:00:00Z")).toBeNull();
  });
});
