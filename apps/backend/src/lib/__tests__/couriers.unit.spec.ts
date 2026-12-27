import { courierName, isOwnDelivery, parcelBooking, trackingLink } from "../couriers";
import { shipmentView } from "../shipments";

const templates = { pathao: "https://track.example.test/pathao?id={tracking_number}" };

const OWN = "own_delivery";

describe("parcelBooking (issue 1882)", () => {
  const LEFT = "2026-12-10T06:00:00Z";
  const [BEFORE, AFTER] = ["2026-12-10T05:00:00Z", "2026-12-10T07:00:00Z"];
  const at = (booking: unknown, f: object = { shipped_at: LEFT }, courier?: string) =>
    parcelBooking({ ...f, metadata: { courier, courier_booking: booking } });

  it("a booking cancelled before the parcel left does not count; cancelled later it does", () => {
    const cancelled = (status_at?: string) => ({ status: "cancelled", status_at });
    expect(at(cancelled(BEFORE))).toBeNull();
    expect(at(cancelled(BEFORE), { shipped_at: new Date(LEFT) })).toBeNull();
    expect(at(cancelled(AFTER))).toEqual(cancelled(AFTER));
    // Not marked shipped: the time it was delivered, and until then it counts.
    expect(at(cancelled(BEFORE), { shipped_at: null, delivered_at: LEFT })).toBeNull();
    expect(at(cancelled(BEFORE), {})).toEqual(cancelled(BEFORE));
    // Cancelled between the two.
    expect(at(cancelled(AFTER), { shipped_at: LEFT, delivered_at: "2026-12-11" })).not.toBeNull();
    // Without a time nobody knows, so it counts.
    expect(at(cancelled())).toEqual(cancelled());
  });

  it("every other booking counts, except on an own delivery", () => {
    for (const status of ["packed", "in_transit", "delivered", "returning", "returned"]) {
      expect(at({ status, status_at: BEFORE })).toEqual({ status, status_at: BEFORE });
      expect(at({ status, status_at: AFTER }, undefined, OWN)).toBeNull();
    }
    expect(at(null)).toBeNull();
    expect(parcelBooking(null)).toBeNull();
    expect(parcelBooking({})).toBeNull();
  });
});

describe("manual courier (#624)", () => {
  it("shows the courier's name from a code or name; other text as typed", () => {
    expect(courierName("pathao")).toBe("Pathao");
    expect(courierName("REDX")).toBe("RedX");
    expect(courierName(" Sundarban Courier ")).toBe("Sundarban Courier");
    expect(courierName("Local van")).toBe("Local van");
    expect(courierName("")).toBeNull();
    expect(courierName(undefined)).toBeNull();
  });

  it("uses the URL staff entered, else the courier template, else nothing", () => {
    expect(trackingLink("pathao", "PA 1/2", "https://staff.example.test/t/1", templates)).toBe(
      "https://staff.example.test/t/1",
    );
    expect(trackingLink("Pathao", "PA 1/2", null, templates)).toBe(
      "https://track.example.test/pathao?id=PA%201%2F2",
    );
    expect(trackingLink("steadfast", "S1", null, templates)).toBeNull(); // no template set
    expect(trackingLink("pathao", "X", "javascript:alert(1)", {})).toBeNull();
  });

  it("builds the shipment view from fulfilment labels and metadata", () => {
    expect(
      shipmentView(
        {
          id: "ful_1",
          metadata: { courier: "pathao" },
          shipped_at: "2026-12-10T06:00:00Z",
          delivered_at: null,
          labels: [{ tracking_number: "PA123", tracking_url: null }],
        },
        templates,
      ),
    ).toEqual({
      courier: "Pathao",
      tracking_number: "PA123",
      tracking_url: "https://track.example.test/pathao?id=PA123",
      own_delivery: false,
      shipped_at: "2026-12-10T06:00:00.000Z",
      delivered_at: null,
      // Booked by hand: the courier reports nothing (issue 505).
      courier_status: null,
      courier_status_at: null,
    });
    // Before backend's hook stores the courier: no name, link only if staff entered one.
    expect(
      shipmentView({ id: "ful_2", labels: [{ tracking_number: "X" }] }, templates),
    ).toMatchObject({ courier: null, tracking_number: "X", tracking_url: null });
  });

  it("own delivery (issue 483): by code or name; no number, no link, never who carries it", () => {
    expect([OWN, "Own delivery", "pathao", "", null].map(isOwnDelivery)).toEqual([
      true,
      true,
      false,
      false,
      false,
    ]);
    const view = shipmentView(
      {
        id: "ful_3",
        metadata: {
          courier: OWN,
          carried_by: "Test Carrier",
          // Cancelled at the courier before our own people took the parcel.
          courier_booking: { status: "cancelled", status_at: "2026-12-10T05:00:00Z" },
        },
        shipped_at: "2026-12-10T06:00:00Z",
        labels: [],
      },
      templates,
    );
    expect(view).toMatchObject({
      courier: "Own delivery",
      own_delivery: true,
      tracking_number: null,
      tracking_url: null,
      courier_status: null,
    });
    expect(JSON.stringify(view)).not.toContain("Test Carrier");

    // Sent by hand with another courier after that cancel: no "cancelled" on the tracking page.
    const byHand = (status_at: string) =>
      shipmentView(
        {
          id: "ful_4",
          metadata: { courier: "redx", courier_booking: { status: "cancelled", status_at } },
          shipped_at: "2026-12-10T06:00:00Z",
        },
        templates,
      );
    expect(byHand("2026-12-10T05:00:00Z")).toMatchObject({
      courier: "RedX",
      courier_status: null,
      courier_status_at: null,
    });
    expect(byHand("2026-12-10T07:00:00Z")).toMatchObject({ courier_status: "cancelled" });
  });
});
