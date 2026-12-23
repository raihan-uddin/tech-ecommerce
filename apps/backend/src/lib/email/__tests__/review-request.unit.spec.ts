import { orderDeliveredAt, type ReviewOrder } from "../review-request";

// When an order counts as delivered for the review request (issue 559).
const order = (o: Partial<ReviewOrder>): ReviewOrder => ({
  id: "order_1",
  display_id: 1042,
  status: "pending",
  ...o,
});
const parcel = (delivered_at: string | null, extra: object = {}) => ({ delivered_at, ...extra });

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
  });
});
