import { COURIER_PROVIDERS, COURIER_WEBHOOKS, declaredValue } from "../booking";
import { CourierError, retry, type Parcel } from "../provider";
import { REDX_BASE, redxStatus } from "../redx";
import { hideCallbackQuery } from "../webhook";
import { fakeCouriers, REDX_TRACKING, REDX_VALUES, REDX_WEBHOOK_VALUES } from "./fixtures";

// RedX (#474) against a fake that answers in the shapes of RedX's developer page
// (https://redx.com.bd/developer-api/). No real call, no real token.

const PARCEL: Parcel = {
  reference: "1042",
  recipient_name: "Test Shopper",
  recipient_phone: "01700000000",
  recipient_address: "House 1, Road 1, Dhaka",
  cod_amount: 5060,
  item_quantity: 2,
  item_description: "2 × Test camera",
  declared_value: 5000,
};
const delays = retry.delaysMs;
const path = (url: string) => url.slice(REDX_BASE.sandbox.length);

let courier: ReturnType<typeof fakeCouriers>;
beforeEach(() => {
  retry.delaysMs = [0, 0];
  courier = fakeCouriers();
});
afterEach(() => {
  retry.delaysMs = delays;
  jest.restoreAllMocks();
});

describe("RedX (OpenAPI v1.0.0-beta)", () => {
  const provider = (values: Record<string, string> = REDX_VALUES) =>
    COURIER_PROVIDERS.redx!(values);

  it("is off without a mode, and uses the host of its mode", async () => {
    expect(() => provider({ ...REDX_VALUES, mode: "off" })).toThrow("RedX is switched off.");
    courier.spy.mockImplementation(async () => courier.json(200, { pickup_stores: [{ id: 7 }] }));
    await provider({ ...REDX_VALUES, mode: "live" }).check!();
    expect(String(courier.spy.mock.calls[0]![0])).toBe(`${REDX_BASE.live}/pickup/stores`);
  });

  it("creates the parcel with the token header and returns RedX's tracking id", async () => {
    expect(await provider().book(PARCEL)).toEqual({
      consignment_id: REDX_TRACKING,
      tracking_number: REDX_TRACKING,
      raw_status: null,
    });
    const [call] = courier.calls;
    expect(`${call!.method} ${path(call!.url)}`).toBe("POST /parcel");
    expect(call!.headers).toMatchObject({
      "API-ACCESS-TOKEN": `Bearer ${REDX_VALUES.api_token}`,
      "content-type": "application/json",
    });
    expect(call!.body).toEqual({
      customer_name: "Test Shopper",
      customer_phone: "01700000000",
      customer_address: "House 1, Road 1, Dhaka",
      merchant_invoice_id: "1042",
      cash_collection_amount: "5060",
      parcel_weight: 500,
      value: 5000,
      instruction: "2 × Test camera",
      pickup_store_id: 7,
    });
    // Without a pickup store or a weight: RedX's default store, 500 g; saved values are used.
    await provider({ mode: "sandbox", api_token: REDX_VALUES.api_token }).book(PARCEL);
    expect(courier.calls[1]!.body).not.toHaveProperty("pickup_store_id");
    await provider({ ...REDX_VALUES, default_weight_g: "1200" }).book(PARCEL);
    expect(courier.calls[2]!.body).toMatchObject({ parcel_weight: 1200 });
  });

  it("an expired or wrong token is named as such, without the token", async () => {
    for (const call of [
      () => provider().book(PARCEL),
      () => provider().track(REDX_TRACKING),
      () => provider().check!(),
      () => provider().cancel!(REDX_TRACKING, "test"),
    ]) {
      courier.state.next = [courier.json(401, { message: "jwt expired" })];
      const err = await call().catch((e: CourierError) => e);
      expect(err).toBeInstanceOf(CourierError);
      expect(err).toMatchObject({ refused: true });
      expect((err as Error).message).toMatch(/did not accept the saved token \(wrong or expired\)/);
      expect((err as Error).message).not.toContain(REDX_VALUES.api_token);
    }
  });

  it("a refusal books nothing and is told in RedX's words", async () => {
    courier.state.next = [
      courier.json(400, { message: "delivery_area_id is not valid" }),
      courier.json(422, {}),
    ];
    for (const message of [
      "RedX did not book the parcel. delivery_area_id is not valid",
      "RedX did not book the parcel. (HTTP 422)",
    ]) {
      const err = await provider()
        .book(PARCEL)
        .catch((e: CourierError) => e);
      expect(err).toMatchObject({ message, refused: true });
    }
    expect(courier.calls).toHaveLength(2); // one try each: a booking is never retried
  });

  it("408 and 409 leave the outcome open: the parcel may be at RedX already", async () => {
    courier.state.next = [
      courier.json(408, {}),
      courier.json(409, { message: "Parcel with this merchant_invoice_id already exists" }),
    ];
    for (const message of [
      "RedX did not book the parcel. (HTTP 408)",
      "RedX did not book the parcel. Parcel with this merchant_invoice_id already exists",
    ]) {
      const err = await provider()
        .book(PARCEL)
        .catch((e: CourierError) => e);
      expect(err).toMatchObject({ message, refused: false });
    }
  });

  it("a timeout or a server error leaves the outcome open and is not retried when booking", async () => {
    courier.state.next = [new DOMException("The operation was aborted", "TimeoutError")];
    const timeout = await provider()
      .book(PARCEL)
      .catch((e: CourierError) => e);
    expect(timeout).toMatchObject({ message: "RedX did not answer.", refused: false });
    courier.state.next = [courier.json(502, {})];
    const down = await provider()
      .book(PARCEL)
      .catch((e: CourierError) => e);
    expect(down).toMatchObject({ refused: false });
    // A 2xx without a tracking id is not a booking we can use, and not a clear "no" either.
    courier.state.next = [courier.json(200, {})];
    expect(
      await provider()
        .book(PARCEL)
        .catch((e: CourierError) => e),
    ).toMatchObject({
      refused: false,
    });
    expect(courier.calls).toHaveLength(3);
    // A status check is safe to repeat: it is tried again after a timeout.
    courier.state.next = [new DOMException("The operation was aborted", "TimeoutError")];
    expect(await provider().track(REDX_TRACKING)).toMatchObject({ status: "packed" });
  });

  it("reads the status from parcel details; a status it does not know keeps the store's", async () => {
    courier.state.redxStatus = "delivery-in-progress";
    expect(await provider().track(REDX_TRACKING)).toEqual({
      status: "out_for_delivery",
      raw_status: "delivery-in-progress",
    });
    expect(path(courier.calls[0]!.url)).toBe(`/parcel/info/${REDX_TRACKING}`);
    courier.state.redxStatus = "some-new-status";
    expect(await provider().track(REDX_TRACKING)).toEqual({
      status: null,
      raw_status: "some-new-status",
    });
  });

  it("maps every status of RedX's document", () => {
    expect(
      [
        "pickup-pending",
        "ready-for-delivery",
        "delivery-in-progress",
        "delivered",
        "agent-hold",
        "agent-returning",
        "returned",
        "agent-area-change",
        "paid",
        "cancelled",
      ].map(redxStatus),
    ).toEqual([
      "packed",
      "handed_to_courier",
      "out_for_delivery",
      "delivered",
      "failed_attempt",
      "returning",
      "returned",
      null,
      "delivered",
      "cancelled",
    ]);
  });

  it("cancels with the update call; RedX's no is a refusal", async () => {
    await expect(
      provider().cancel!(REDX_TRACKING, "Customer changed mind"),
    ).resolves.toBeUndefined();
    const [call] = courier.calls;
    expect(`${call!.method} ${path(call!.url)}`).toBe("PATCH /parcels");
    expect(call!.body).toEqual({
      entity_type: "parcel-tracking-id",
      entity_id: REDX_TRACKING,
      update_details: {
        property_name: "status",
        new_value: "cancelled",
        reason: "Customer changed mind",
      },
    });
    courier.state.next = [courier.json(200, { success: false, message: "Parcel already picked" })];
    expect(
      await provider().cancel!(REDX_TRACKING, "x").catch((e: CourierError) => e),
    ).toMatchObject({
      message: "RedX did not cancel the parcel. Parcel already picked",
      refused: true,
    });
    // A server error says nothing about the parcel, even with "success: false".
    courier.state.next = [courier.json(502, { success: false })];
    expect(
      await provider().cancel!(REDX_TRACKING, "x").catch((e: CourierError) => e),
    ).toMatchObject({ refused: false });
  });

  it("areas: all, by post code or by district; an id that is not a number never reaches RedX", async () => {
    expect(await provider().areas!({})).toEqual([
      { id: "13", name: "Kochukhet" },
      { id: "20", name: "Ibrahimpur" },
    ]);
    await provider().areas!({ post_code: "1206" });
    await provider().areas!({ district_name: "cox's bazar" });
    expect(courier.calls.map((c) => path(c.url))).toEqual([
      "/areas",
      "/areas?post_code=1206",
      "/areas?district_name=cox's%20bazar",
    ]);
    await expect(provider().areas!({ post_code: "12&x=1" })).rejects.toThrow(/as a number/);
    expect(courier.calls).toHaveLength(3);
    // Whatever is typed stays one query value: never another parameter, a path or a host.
    await provider().areas!({ district_name: "a&b=c/../x#y@evil.example" });
    await provider().track("../../pickup/stores?x=1");
    expect(courier.calls.slice(3).map((c) => c.url)).toEqual([
      `${REDX_BASE.sandbox}/areas?district_name=a%26b%3Dc%2F..%2Fx%23y%40evil.example`,
      `${REDX_BASE.sandbox}/parcel/info/..%2F..%2Fpickup%2Fstores%3Fx%3D1`,
    ]);
  });

  it("quote: the charge calculator, with the connector's weight when none is given", async () => {
    expect(
      await provider().quote!({
        delivery_area_id: "13",
        pickup_area_id: "1",
        cash_collection_amount: "1000",
      }),
    ).toEqual({ delivery_fee: 60, cod_fee: 0 });
    expect(path(courier.calls[0]!.url)).toBe(
      "/charge/charge_calculator?delivery_area_id=13&pickup_area_id=1&cash_collection_amount=1000&weight=500",
    );
    await expect(provider().quote!({ delivery_area_id: "13" })).rejects.toThrow(/pickup_area_id/);
  });

  it("Test connection reads the pickup stores: nothing is booked, a wrong store ID is named", async () => {
    await expect(provider().check!()).resolves.toBeUndefined();
    expect(courier.calls.map((c) => `${c.method} ${path(c.url)}`)).toEqual(["GET /pickup/stores"]);
    await expect(provider({ ...REDX_VALUES, pickup_store_id: "99" }).check!()).rejects.toThrow(
      "pickup store ID 99 is not one of this account's stores",
    );
  });

  describe("webhook", () => {
    const hook = COURIER_WEBHOOKS.redx!;
    const values = { ...REDX_VALUES, ...REDX_WEBHOOK_VALUES };
    const req = (token?: unknown) => ({ headers: {}, query: token === undefined ? {} : { token } });

    it("is let in only by the token in the callback address", () => {
      expect(hook.secretField).toBe("webhook_token");
      expect(hook.authentic(req(REDX_WEBHOOK_VALUES.webhook_token), values)).toBe(true);
      expect(hook.authentic(req(), values)).toBe(false);
      expect(hook.authentic(req("test-wrong-value"), values)).toBe(false);
      expect(hook.authentic(req([REDX_WEBHOOK_VALUES.webhook_token]), values)).toBe(false);
      // RedX's API token is not the callback token.
      expect(hook.authentic(req(REDX_VALUES.api_token), values)).toBe(false);
      expect(hook.authentic(req(""), REDX_VALUES)).toBe(false);
    });

    it("the token in the address never reaches the request log", () => {
      const req = {
        originalUrl: `/hooks/couriers/redx?token=${REDX_WEBHOOK_VALUES.webhook_token}`,
        url: `/hooks/couriers/redx?token=${REDX_WEBHOOK_VALUES.webhook_token}`,
      };
      const next = jest.fn();
      hideCallbackQuery(req, null, next);
      expect(req.originalUrl).toBe("/hooks/couriers/redx"); // what the log line prints
      expect(req.url).toContain("?token="); // what the route reads
      expect(next).toHaveBeenCalledTimes(1);
    });

    it("names the parcel by tracking number and our invoice number", () => {
      // The document's sample.
      expect(
        hook.parcel({
          tracking_number: REDX_TRACKING,
          timestamp: "2026-12-24T09:11:40.000Z",
          status: "delivered",
          message_en: "Parcel is delivered",
          message_bn: "পার্সেল ডেলিভারি হয়েছে",
          invoice_number: "1042",
          delivery_type: "regular",
        }),
      ).toEqual({ consignment_id: REDX_TRACKING, reference: "1042" });
      expect(hook.parcel({ tracking_number: REDX_TRACKING })).toBeNull();
      expect(hook.parcel({})).toBeNull();
    });
  });
});

describe("declaredValue: what a parcel's items are worth", () => {
  it("adds up the parcel's own lines at the order's prices", () => {
    const order = {
      items: [
        { id: "li_1", unit_price: 2500 },
        { id: "li_2", unit_price: "1200.4" },
      ],
    };
    expect(declaredValue(order, { items: [{ line_item_id: "li_1", quantity: 2 }] })).toBe(5000);
    expect(
      declaredValue(order, {
        items: [
          { line_item_id: "li_1", quantity: 1 },
          { line_item_id: "li_2", quantity: 3 },
          { line_item_id: "li_gone", quantity: 1 },
        ],
      }),
    ).toBe(6101);
    expect(declaredValue({}, {})).toBe(0);
  });
});
