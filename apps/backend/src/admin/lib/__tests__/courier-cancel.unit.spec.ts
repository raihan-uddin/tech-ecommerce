import { cancellableWith, type Courier } from "../orders";

// "Cancel with <courier>" on the order page: only for a parcel booked by API, with a courier
// whose API can cancel, and only until the parcel is delivered, returned or cancelled.
const couriers: Courier[] = [
  { code: "redx", name: "RedX", tracking_url_template: null, api: true, actions: ["cancel"] },
  { code: "pathao", name: "Pathao", tracking_url_template: null, api: true, actions: ["quote"] },
  { code: "steadfast", name: "Steadfast", tracking_url_template: null, api: false },
];
const parcel = (courier_booking?: object) =>
  ({ id: "ful_1", metadata: courier_booking ? { courier_booking } : {} }) as Parameters<
    typeof cancellableWith
  >[0];

describe("cancellableWith", () => {
  it("offers the courier when its API can cancel and the parcel is still moving", () => {
    expect(cancellableWith(parcel({ courier: "redx", status: "in_transit" }), couriers)?.name).toBe(
      "RedX",
    );
  });
  it("offers nothing for a parcel booked by hand, a courier that cannot cancel or is off", () => {
    expect(cancellableWith(parcel(), couriers)).toBeNull();
    expect(cancellableWith(parcel({ courier: "pathao", status: "packed" }), couriers)).toBeNull();
    expect(
      cancellableWith(parcel({ courier: "steadfast", status: "packed" }), couriers),
    ).toBeNull();
    expect(cancellableWith(parcel({ courier: "redx", status: "packed" }), [])).toBeNull();
  });
  it.each(["delivered", "returned", "cancelled"])("offers nothing once the parcel is %s", (s) => {
    expect(cancellableWith(parcel({ courier: "redx", status: s }), couriers)).toBeNull();
  });
});
