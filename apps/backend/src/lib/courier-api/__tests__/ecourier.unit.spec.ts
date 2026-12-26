import { bookingDestination } from "../../../admin/lib/orders";
import { COURIER_PROVIDERS, COURIER_WEBHOOKS } from "../booking";
import { ECOURIER_BASE, ecourierStatus } from "../ecourier";
import { CourierError, retry, type Parcel } from "../provider";
import {
  ECOURIER_DESTINATION_VALUES,
  ECOURIER_ID,
  ECOURIER_VALUES,
  fakeCouriers,
} from "./fixtures";

// eCourier (#480) against a fake that answers in the shapes of eCourier's Merchant API document
// v5.1. No real call, no real keys.

const PARCEL: Parcel = {
  reference: "1042",
  recipient_name: "Test Shopper",
  recipient_phone: "01700000000",
  recipient_address: "House 1, Road 1, Dhaka",
  cod_amount: 5060,
  item_quantity: 2,
  item_description: "2 × Test camera",
  declared_value: 5000,
  destination: ECOURIER_DESTINATION_VALUES,
};
const delays = retry.delaysMs;
const path = (url: string) => url.slice(ECOURIER_BASE.sandbox.length);
const errors = (code: number, ...list: string[]) =>
  ({ errors: list, response_code: code }) as const;

let courier: ReturnType<typeof fakeCouriers>;
beforeEach(() => {
  retry.delaysMs = [0, 0];
  courier = fakeCouriers();
});
afterEach(() => {
  retry.delaysMs = delays;
  jest.restoreAllMocks();
});

describe("eCourier (Merchant API v5.1)", () => {
  const provider = (values: Record<string, string> = ECOURIER_VALUES) =>
    COURIER_PROVIDERS.ecourier!(values);

  it("places the order with the three key headers and returns eCourier's ID", async () => {
    expect(await provider().book(PARCEL)).toEqual({
      consignment_id: ECOURIER_ID,
      tracking_number: ECOURIER_ID,
      raw_status: null,
    });
    const [call] = courier.calls;
    expect(`${call!.method} ${path(call!.url)}`).toBe("POST /order-place");
    expect(call!.headers).toMatchObject({
      "API-KEY": ECOURIER_VALUES.api_key,
      "API-SECRET": ECOURIER_VALUES.api_secret,
      "USER-ID": ECOURIER_VALUES.user_id,
      "content-type": "application/json",
    });
    expect(call!.body).toEqual({
      recipient_name: "Test Shopper",
      recipient_mobile: "01700000000",
      recipient_city: "Dhaka",
      recipient_thana: "Badda",
      recipient_area: "Badda",
      recipient_zip: "1212",
      recipient_address: "House 1, Road 1, Dhaka",
      package_code: "#2505",
      product_price: 5060,
      payment_method: "COD",
      product_id: "1042",
      number_of_item: 2,
      comments: "2 × Test camera",
      actual_product_price: 5000,
    });
  });

  it("asks staff for the destination, and books nothing without it or without an amount to collect", async () => {
    expect(provider().destination).toEqual(["city", "thana", "area", "zip"]);
    const noThana = { ...PARCEL, destination: { ...ECOURIER_DESTINATION_VALUES, thana: " " } };
    for (const parcel of [{ ...PARCEL, destination: undefined }, noThana]) {
      const err = await provider()
        .book(parcel)
        .catch((e: CourierError) => e);
      expect(err).toMatchObject({ refused: true });
    }
    const prepaid = await provider()
      .book({ ...PARCEL, cod_amount: 0 })
      .catch((e: CourierError) => e);
    expect(prepaid).toMatchObject({ refused: true });
    expect((prepaid as Error).message).toMatch(/only parcels with an amount to collect/);
    expect(courier.calls).toHaveLength(0);
  });

  it("wrong keys are named as such, without the keys", async () => {
    for (const call of [
      () => provider().book(PARCEL),
      () => provider().track(ECOURIER_ID),
      () => provider().check!(),
      () => provider().cancel!(ECOURIER_ID, "test"),
    ]) {
      courier.state.next = [courier.json(401, errors(401, "Unauthorized Access"))];
      const err = await call().catch((e: CourierError) => e);
      expect(err).toMatchObject({ refused: true });
      expect((err as Error).message).toMatch(/did not accept the saved keys/);
      for (const hidden of [ECOURIER_VALUES.api_key, ECOURIER_VALUES.api_secret]) {
        expect((err as Error).message).not.toContain(hidden);
      }
    }
  });

  it("the document's refusals book nothing and are told in eCourier's words", async () => {
    courier.state.next = [
      courier.json(400, errors(400, "Invalid Request", "Duplicate product id and mobile supplied")),
      courier.json(
        400,
        errors(400, "Invalid Package", "The Package code does not exist or assigned to you"),
      ),
      courier.json(
        400,
        errors(
          400,
          "Invalid Request",
          "recipient_area Parameter either missing or not set correctly. ",
        ),
      ),
      // The same refusal sent with HTTP 200: the body's response_code decides.
      courier.json(200, errors(400, "Invalid Request", "Duplicate product id and mobile supplied")),
    ];
    for (const message of [
      "eCourier did not book the parcel. Invalid Request Duplicate product id and mobile supplied",
      "eCourier did not book the parcel. Invalid Package The Package code does not exist or assigned to you",
      "eCourier did not book the parcel. Invalid Request recipient_area Parameter either missing or not set correctly. ",
      "eCourier did not book the parcel. Invalid Request Duplicate product id and mobile supplied",
    ]) {
      const err = await provider()
        .book(PARCEL)
        .catch((e: CourierError) => e);
      expect(err).toMatchObject({ message, refused: true });
    }
    expect(courier.calls).toHaveLength(4); // one try each
  });

  it("an HTTP 5xx is never a clear no, whatever response_code its body says", async () => {
    for (const [status, inBody] of [
      [500, 422],
      [502, 400],
      [503, 401],
    ] as const) {
      courier.state.next = [courier.json(status, errors(inBody, "Bad gateway"))];
      const err = await provider()
        .book(PARCEL)
        .catch((e: CourierError) => e);
      expect(err).toMatchObject({ refused: false });
    }
  });

  it("a timeout or eCourier's 500 leaves the outcome open and is not retried when booking", async () => {
    courier.state.next = [new DOMException("The operation was aborted", "TimeoutError")];
    expect(
      await provider()
        .book(PARCEL)
        .catch((e: CourierError) => e),
    ).toMatchObject({
      message: "eCourier did not answer.",
      refused: false,
    });
    courier.state.next = [courier.json(500, errors(500, "Unable to insert orders"))];
    expect(
      await provider()
        .book(PARCEL)
        .catch((e: CourierError) => e),
    ).toMatchObject({
      message: "eCourier did not book the parcel. Unable to insert orders",
      refused: false,
    });
    expect(courier.calls).toHaveLength(2);
    // Tracking changes nothing at eCourier: it is tried again.
    courier.state.next = [new DOMException("The operation was aborted", "TimeoutError")];
    expect(await provider().track(ECOURIER_ID)).toMatchObject({ status: "packed" });
  });

  it("tracks by eCourier ID and takes the newest status, whatever the order of the list", async () => {
    courier.state.ecourierStatus = "On the way to Delivery";
    expect(await provider().track(ECOURIER_ID)).toEqual({
      status: "out_for_delivery",
      raw_status: "On the way to Delivery",
    });
    expect(courier.calls[0]!.body).toEqual({ ecr: ECOURIER_ID });
    courier.state.next = [
      courier.json(200, {
        response_code: 200,
        message: "Success",
        query_data: [
          { REFID: "ECR0000000000001", status: [["Delivered", "", "2026-12-24 12:04:55"]] },
          {
            REFID: ECOURIER_ID,
            status: [
              ["Initiated", "An order has been made by ecommerce", "2026-12-24 12:00:09"],
              ["Picked Up", "Status has been changed", "2026-12-24 12:01:37"],
            ],
          },
        ],
      }),
    ];
    expect(await provider().track(ECOURIER_ID)).toEqual({
      status: "handed_to_courier",
      raw_status: "Picked Up",
    });
    // Another parcel's row, even alone, is not this parcel's status.
    courier.state.next = [
      courier.json(200, {
        response_code: 200,
        message: "Success",
        query_data: [
          { REFID: "ECR0000000000001", status: [["Delivered", "", "2026-12-24 12:04:55"]] },
        ],
      }),
    ];
    await expect(provider().track(ECOURIER_ID)).rejects.toThrow(
      "eCourier gave no status. This parcel is not in its answer.",
    );
    // A wording the document does not list keeps the store's status.
    courier.state.ecourierStatus = "Returned to Merchant";
    expect(await provider().track(ECOURIER_ID)).toEqual({
      status: null,
      raw_status: "Returned to Merchant",
    });
    // The document's answer for an ID eCourier does not know.
    courier.state.next = [
      courier.json(200, { response_code: 200, message: "Success", query_data: "No Data Found" }),
    ];
    await expect(provider().track(ECOURIER_ID)).rejects.toThrow(
      "eCourier gave no status. No Data Found",
    );
  });

  it("maps the statuses of the document's sample", () => {
    expect(
      [
        "Initiated API",
        "Initiated",
        "Picked Up",
        "In Source Branch",
        "In Transit",
        "In Destination Branch",
        "On the way to Delivery",
        "Delivered",
        "Hold",
      ].map(ecourierStatus),
    ).toEqual([
      "packed",
      "packed",
      "handed_to_courier",
      "in_transit",
      "in_transit",
      "in_transit",
      "out_for_delivery",
      "delivered",
      null,
    ]);
  });

  it("cancels while eCourier still can; its no is a refusal", async () => {
    await expect(
      provider().cancel!(ECOURIER_ID, "Customer does not like"),
    ).resolves.toBeUndefined();
    expect(path(courier.calls[0]!.url)).toBe("/cancel-order");
    expect(courier.calls[0]!.body).toEqual({
      tracking: ECOURIER_ID,
      comment: "Customer does not like",
    });
    courier.state.next = [courier.json(200, { success: "false", message: "Order not canceled" })];
    expect(await provider().cancel!(ECOURIER_ID, "x").catch((e: CourierError) => e)).toMatchObject({
      message: "eCourier did not cancel the parcel. Order not canceled",
      refused: true,
    });
    // A server error says nothing about the parcel, even with "success: false".
    courier.state.next = [courier.json(500, { success: "false" })];
    expect(await provider().cancel!(ECOURIER_ID, "x").catch((e: CourierError) => e)).toMatchObject({
      refused: false,
    });
  });

  it("areas: cities, a city's thanas, a thana's post codes, a post code's areas", async () => {
    expect(await provider().areas!({})).toEqual([
      { id: "Dhaka", name: "Dhaka" },
      { id: "Barishal", name: "Barishal" },
    ]);
    expect(await provider().areas!({ city: "Barishal" })).toHaveLength(2);
    expect(await provider().areas!({ city: "Barishal", thana: "Babuganj" })).toEqual([
      { id: "8210", name: "8210(Babuganj)" },
      { id: "8217", name: "8217(Babuganj Bondor)" },
    ]);
    expect(await provider().areas!({ postcode: "1212" })).toHaveLength(2);
    expect(courier.calls.map((c) => [path(c.url), c.body])).toEqual([
      ["/city-list", {}],
      ["/thana-list", { city: "Barishal" }],
      ["/postcode-list", { city: "Barishal", thana: "Babuganj" }],
      ["/area-list", { postcode: "1212" }],
    ]);
    // An area eCourier does not know.
    courier.state.next = [
      courier.json(400, errors(400, "Invalid Request", "Area not found by your search. ")),
    ];
    expect(
      await provider().areas!({ postcode: "9999" }).catch((e: CourierError) => e),
    ).toMatchObject({
      message: "eCourier gave no list. Invalid Request Area not found by your search. ",
      refused: true,
    });
  });

  it("quote and Test connection read the package list", async () => {
    expect(await provider().quote!({})).toEqual({ delivery_fee: 120, cod_fee: null });
    await expect(provider().quote!({ package_code: "#9999" })).rejects.toThrow(
      "eCourier has no package #9999 for this account.",
    );
    courier.calls.length = 0;
    await expect(provider().check!()).resolves.toBeUndefined();
    expect(courier.calls.map((c) => `${c.method} ${path(c.url)}`)).toEqual(["POST /packages"]);
    await expect(provider({ ...ECOURIER_VALUES, package_code: "#1" }).check!()).rejects.toThrow(
      "package #1 is not one of this account's packages",
    );
  });

  it("has no webhook: the document has none", () => {
    expect(COURIER_WEBHOOKS.ecourier).toBeUndefined();
  });
});

describe("bookingDestination (order page)", () => {
  const courier = { code: "x", name: "X", tracking_url_template: null };
  it("is not sent for a courier that does not ask, and holds the button until every field is filled", () => {
    expect(bookingDestination(courier, { city: "Dhaka" })).toBeUndefined();
    const asks = { ...courier, destination: ["city", "zip"] };
    expect(bookingDestination(asks, { city: "Dhaka", zip: " " })).toBeNull();
    expect(bookingDestination(asks, { city: " Dhaka ", zip: "1212", other: "x" })).toEqual({
      city: "Dhaka",
      zip: "1212",
    });
  });
});
