import type { Courier } from "../orders";
import {
  codText,
  destinationSteps,
  labelRows,
  lookupCouriers,
  LOOKUPS,
  parcelName,
  pick,
  statusText,
  type Shipment,
} from "../shipments";

const courier = (code: string, more: Partial<Courier> = {}): Courier => ({
  code,
  name: code,
  tracking_url_template: null,
  api: true,
  actions: ["quote", "areas"],
  ...more,
});
const parcel = { cod: 5000, kg: 0 };

describe("shipments screen (#492)", () => {
  it("names a parcel, and which one when the order has more", () => {
    expect(parcelName({ display_id: 7, parcel: { n: 1, count: 1 } })).toBe("#7");
    expect(parcelName({ display_id: 7, parcel: { n: 2, count: 3 } })).toBe("#7 (2/3)");
  });

  it("a hold is not called a failed attempt", () => {
    expect(statusText({ group: "on_hold", status: "failed_attempt", own_delivery: false }).en).toBe(
      "On hold",
    );
    expect(statusText({ group: "failed", status: "failed_attempt", own_delivery: false }).en).toBe(
      "Failed attempt",
    );
    expect(statusText({ group: "on_the_way", status: "at_hub", own_delivery: false }).en).toBe(
      "At the courier hub",
    );
    expect(statusText({ group: "waiting", status: null, own_delivery: false }).en).toBe(
      "Waiting for a courier",
    );
    const returning = { group: "returning", status: "in_transit", own_delivery: false } as const;
    expect(statusText({ ...returning, not_arrived: "came_back" }).en).toBe("Came back");
    expect(statusText({ ...returning, not_arrived: "lost" }).en).toBe("Lost");
    const own = { group: "on_the_way", own_delivery: true } as const;
    expect(statusText({ ...own, status: "handed_to_courier" }).en).toBe("On the way");
    expect(statusText({ ...own, status: "out_for_delivery" }).en).toBe("Out for delivery");
  });

  it("never shows a number for cash that is not certain or not real", () => {
    expect(codText({ cod_amount: 5000, sandbox: false }).en).toBe("৳5,000");
    expect(codText({ cod_amount: 0, sandbox: false }).en).toBe("No cash");
    expect(codText({ cod_amount: null, sandbox: false }).en).toBe("Check with the office");
    expect(codText({ cod_amount: null, sandbox: true }).en).toBe("Test, no cash");
  });

  it("prints one label file entry per order; a delivered one cannot be printed", () => {
    const s = (order_id: string, group: Shipment["group"]) => ({ order_id, group }) as Shipment;
    expect(labelRows([s("a", "waiting"), s("a", "on_the_way"), s("b", "delivered")])).toEqual([
      { id: "a", status: "shipped" },
      { id: "b", status: "delivered" },
    ]);
  });

  it("offers lookups only for couriers that are on and have them", () => {
    expect(
      lookupCouriers([
        courier("pathao"),
        courier("redx", { api: false }),
        courier("steadfast", { actions: [] }),
        courier("ecourier", { actions: [] }),
      ]).map((c) => c.code),
    ).toEqual(["pathao"]);
  });

  it("asks each courier in its own names (lib/courier-api)", () => {
    const { pathao, redx, ecourier } = LOOKUPS;
    expect(pathao!.steps.map((s) => s.query({}))).toEqual([{}, null, null]);
    expect(pathao!.steps[1]!.query({ city: "1" })).toEqual({ city_id: "1" });
    expect(pathao!.quote({ city: "1" }, parcel)).toBeNull();
    expect(pathao!.quote({ city: "1", zone: "2" }, { cod: 5000, kg: 1.5 })).toEqual({
      recipient_city: "1",
      recipient_zone: "2",
      cod_amount: "5000",
      item_weight: "1.5",
    });
    expect(redx!.steps[0]!.query({ delivery_post: "12" })).toBeNull();
    expect(redx!.steps[0]!.query({ delivery_post: "1207" })).toEqual({ post_code: "1207" });
    expect(redx!.quote({ delivery: "1", pickup: "2" }, { cod: 0, kg: 1.5 })).toEqual({
      delivery_area_id: "1",
      pickup_area_id: "2",
      cash_collection_amount: "0",
      weight: "1500",
    });
    expect(ecourier!.steps[3]!.query({ zip: "1207" })).toEqual({ postcode: "1207" });
    expect(ecourier!.quote({}, parcel)).toEqual({});
  });

  it("a new choice drops the ones that depended on it", () => {
    const { steps } = LOOKUPS.pathao!;
    expect(pick(steps, { city: "1", zone: "2", area: "3" }, "zone", "9")).toEqual({
      city: "1",
      zone: "9",
    });
    const redx = LOOKUPS.redx!.steps;
    expect(pick(redx, { delivery: "1", pickup: "2" }, "delivery", "9")).toEqual({
      delivery: "9",
      pickup: "2",
    });
  });

  it("a destination is chosen from the courier's lists when it has them for every field", () => {
    const fields = ["city", "thana", "area", "zip"];
    const with_ = (more: Partial<Courier>) => destinationSteps(courier("ecourier", more));
    expect(with_({ destination: fields })).toHaveLength(4);
    expect(with_({ destination: fields, actions: [] })).toBeNull();
    expect(with_({ destination: ["city", "ward"] })).toBeNull();
    expect(destinationSteps(courier("pathao"))).toBeNull();
  });
});
