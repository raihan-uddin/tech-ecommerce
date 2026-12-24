import { getStoreStatus, STORE_STATUSES, type StatusSource } from "../order-status";

const pending = {
  status: "pending",
  payment_status: "awaiting",
  fulfillment_status: "not_fulfilled",
};

describe("getStoreStatus (#341)", () => {
  it.each<[string, StatusSource, string]>([
    ["placed, nothing paid (COD)", pending, "new"],
    ["payment not paid", { ...pending, payment_status: "not_paid" }, "new"],
    ["payment authorised only", { ...pending, payment_status: "authorized" }, "new"],
    ["payment captured", { ...pending, payment_status: "captured" }, "paid"],
    ["payment partly captured", { ...pending, payment_status: "partially_captured" }, "paid"],
    ["fulfilment created, unpaid COD", { ...pending, fulfillment_status: "fulfilled" }, "packed"],
    [
      "fulfilment created, paid",
      { ...pending, payment_status: "captured", fulfillment_status: "partially_fulfilled" },
      "packed",
    ],
    ["shipped, unpaid COD", { ...pending, fulfillment_status: "shipped" }, "shipped"],
    ["partly shipped", { ...pending, fulfillment_status: "partially_shipped" }, "shipped"],
    [
      "delivered",
      { status: "completed", payment_status: "captured", fulfillment_status: "delivered" },
      "delivered",
    ],
    [
      "delivered, cash not yet captured",
      { ...pending, fulfillment_status: "delivered" },
      "delivered",
    ],
    ["partly delivered", { ...pending, fulfillment_status: "partially_delivered" }, "delivered"],
    [
      "cancelled order",
      { ...pending, status: "canceled", fulfillment_status: "canceled" },
      "cancelled",
    ],
    [
      // Medusa's word when every parcel of a live order is closed: it is to pack again (#1965).
      "every parcel cancelled, the order itself not",
      { ...pending, fulfillment_status: "canceled" },
      "new",
    ],
    [
      "cancelled wins over a paid state",
      { status: "canceled", payment_status: "captured", fulfillment_status: "shipped" },
      "cancelled",
    ],
    [
      "open return on a delivered order",
      {
        status: "completed",
        payment_status: "captured",
        fulfillment_status: "delivered",
        returns: [{ status: "requested" }],
      },
      "returns",
    ],
    [
      "received return is closed",
      { ...pending, fulfillment_status: "delivered", returns: [{ status: "received" }] },
      "delivered",
    ],
    [
      "cancelled return is closed",
      {
        ...pending,
        fulfillment_status: "delivered",
        returns: [{ status: "requested", canceled_at: "2026-12-04T00:00:00Z" }],
      },
      "delivered",
    ],
    ["no data at all", {}, "new"],
    [
      "nulls",
      { status: null, payment_status: null, fulfillment_status: null, returns: null },
      "new",
    ],
  ])("%s", (_name, order, expected) => {
    expect(getStoreStatus(order)).toBe(expected);
  });

  it("only ever answers one of the seven admin statuses", () => {
    const out = new Set<string>();
    for (const status of ["pending", "completed", "canceled", "archived"]) {
      for (const payment_status of ["not_paid", "awaiting", "authorized", "captured", "refunded"]) {
        for (const fulfillment_status of [
          "not_fulfilled",
          "fulfilled",
          "shipped",
          "delivered",
          "canceled",
        ]) {
          out.add(getStoreStatus({ status, payment_status, fulfillment_status }));
        }
      }
    }
    expect([...out].sort()).toEqual(
      STORE_STATUSES.filter((s) => s !== "returns").sort(), // returns needs a return row
    );
  });
});
