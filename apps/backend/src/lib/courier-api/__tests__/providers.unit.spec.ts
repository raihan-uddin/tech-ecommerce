import { errorText } from "../../../admin/lib/sdk";
import {
  BOOKING_UNDER_WAY,
  bookingOf,
  CANCEL_UNKNOWN,
  COD_UNSURE,
  MODE_SWITCHED,
  OTHER_MODE,
  PARCEL_MAYBE_THERE,
  COURIER_PROVIDERS,
  COURIER_WEBHOOKS,
  parcelCod,
  parcelFor,
  parcelOf,
} from "../booking";
import { NOT_FINISHED } from "../../order-number";
import { labelsOf } from "../../parcel-label/data";
import { clearPathaoTokens, PATHAO_BASE, pathaoStatus } from "../pathao";
import { COURIER_STATUSES, CourierError, MAX_RAW_STATUS, retry, type Parcel } from "../provider";
import { STEADFAST_BASE, steadfastStatus } from "../steadfast";
import {
  fakeCouriers,
  PATHAO_CONSIGNMENT,
  PATHAO_TOKEN,
  PATHAO_VALUES,
  PATHAO_WEBHOOK_VALUES,
  ECOURIER_DESTINATION_VALUES,
  ECOURIER_ID,
  ECOURIER_VALUES,
  REDX_VALUES,
  STEADFAST_CONSIGNMENT,
  STEADFAST_TRACKING,
  STEADFAST_VALUES,
} from "./fixtures";

// Courier providers (#465, #468, #471) against a fake courier that answers in the shapes of the
// couriers' API documents. No real call, no real key.

const PARCEL: Parcel = {
  reference: "1042",
  recipient_name: "Test Shopper",
  recipient_phone: "01700000000",
  recipient_address: "House 1, Road 1, Dhaka",
  cod_amount: 5060,
  item_quantity: 2,
  item_description: "2 × Test camera",
  destination: ECOURIER_DESTINATION_VALUES, // only eCourier asks for it
};
const VALUES: Record<string, Record<string, string>> = {
  pathao: PATHAO_VALUES,
  steadfast: STEADFAST_VALUES,
  redx: REDX_VALUES,
  ecourier: ECOURIER_VALUES,
};
/** The parcel the contract tests ask about; eCourier answers with rows that name theirs. */
const PARCEL_ID = ECOURIER_ID;
const delays = retry.delaysMs;

let courier: ReturnType<typeof fakeCouriers>;
beforeEach(() => {
  clearPathaoTokens();
  retry.delaysMs = [0, 0];
  courier = fakeCouriers();
});
afterEach(() => {
  retry.delaysMs = delays;
  jest.restoreAllMocks();
});

describe.each(Object.keys(COURIER_PROVIDERS))("courier provider contract: %s", (code) => {
  const provider = () => COURIER_PROVIDERS[code]!(VALUES[code]!);
  const orderCalls = () =>
    courier.calls.filter((c) => /\/orders$|\/create_order$|\/parcel$|\/order-place$/.test(c.url));

  it("books a parcel and returns the courier's ids", async () => {
    const booking = await provider().book(PARCEL);
    expect(booking.consignment_id).toEqual(expect.any(String));
    expect(booking.consignment_id).not.toBe("");
    expect(booking.tracking_number).toEqual(expect.any(String));
    expect(booking.tracking_number).not.toBe("");
    expect(orderCalls()).toHaveLength(1);
    expect(orderCalls()[0]!.method).toBe("POST");
  });

  it("tracks a parcel: a store status, and the courier's own wording kept", async () => {
    const t = await provider().track(PARCEL_ID);
    expect(COURIER_STATUSES).toContain(t.status);
    expect(t.raw_status).toEqual(expect.any(String));
  });

  it("a status the store does not know maps to null, never to a guess", async () => {
    courier.state.pathaoStatus = "Something_New";
    courier.state.steadfastStatus = "something_new";
    courier.state.redxStatus = "something_new";
    courier.state.ecourierStatus = "something_new";
    expect(await provider().track(PARCEL_ID)).toEqual({
      status: null,
      raw_status: expect.stringMatching(/something_new/i),
    });
  });

  it("never books twice by itself: a failed booking is not retried", async () => {
    const p = provider();
    await p.track(PARCEL_ID); // Pathao: the token is issued here, so only the booking is counted below
    courier.calls.length = 0;
    courier.state.next = [courier.json(503, {})];
    await expect(p.book(PARCEL)).rejects.toBeInstanceOf(CourierError);
    expect(orderCalls()).toHaveLength(1);
  });

  it("a courier that does not answer is a CourierError staff can read, without keys", async () => {
    const p = provider();
    await p.track(PARCEL_ID);
    courier.state.next = [new Error("connect ECONNREFUSED")];
    const err = await p.book(PARCEL).catch((e: Error) => e);
    expect(err).toBeInstanceOf(CourierError);
    for (const secret of Object.values(VALUES[code]!).filter((v) => v.startsWith("test-"))) {
      expect((err as Error).message).not.toContain(secret);
    }
  });

  it("retries a status check after an outage", async () => {
    const p = provider();
    await p.track(PARCEL_ID);
    courier.state.next = [courier.json(502, {}), new Error("timeout")];
    expect((await p.track(PARCEL_ID)).raw_status).toEqual(expect.any(String));
  });

  it("says whether the courier clearly refused (nothing booked) or the outcome is unknown", async () => {
    const p = provider();
    await p.track(PARCEL_ID);
    courier.state.next = [
      courier.json(422, { message: "Please fix the given errors" }),
      courier.json(500, {}),
      new Error("socket hang up"),
      courier.json(200, { message: "ok" }), // an answer without the ids
    ];
    const refused: boolean[] = [];
    for (let i = 0; i < 4; i++) {
      refused.push(((await p.book(PARCEL).catch((e) => e)) as CourierError).refused);
    }
    expect(refused).toEqual([true, false, false, false]);
  });

  it("caps what the courier sends: long status text is cut, an over-long id is not accepted", async () => {
    const long = "x".repeat(300);
    courier.state.pathaoStatus = long;
    courier.state.steadfastStatus = long;
    courier.state.redxStatus = long;
    courier.state.ecourierStatus = long;
    expect((await provider().track(PARCEL_ID)).raw_status).toHaveLength(MAX_RAW_STATUS);
    courier.state.next = [
      courier.json(200, {
        status: 200,
        data: { consignment_id: long, order_status: "Pending" },
        consignment: { consignment_id: long, tracking_code: long, status: "in_review" },
        tracking_id: long,
        response_code: 200,
        ID: long,
      }),
    ];
    await expect(provider().book(PARCEL)).rejects.toBeInstanceOf(CourierError);
  });

  it("refuses to work when switched off", () => {
    expect(() => COURIER_PROVIDERS[code]!({ ...VALUES[code]!, mode: "off" })).toThrow(CourierError);
  });
});

describe("Pathao (merchant API document)", () => {
  const provider = () => COURIER_PROVIDERS.pathao!(PATHAO_VALUES);

  it("issues a token with the password grant, then creates the order with it", async () => {
    expect(await provider().book(PARCEL)).toEqual({
      consignment_id: PATHAO_CONSIGNMENT,
      tracking_number: PATHAO_CONSIGNMENT,
      raw_status: "Pending",
    });
    const [token, order] = courier.calls;
    expect(token).toMatchObject({
      url: `${PATHAO_BASE.sandbox}/aladdin/api/v1/issue-token`,
      method: "POST",
      body: {
        client_id: PATHAO_VALUES.client_id,
        client_secret: PATHAO_VALUES.client_secret,
        grant_type: "password",
        username: PATHAO_VALUES.username,
        password: PATHAO_VALUES.password,
      },
    });
    expect(order!.url).toBe(`${PATHAO_BASE.sandbox}/aladdin/api/v1/orders`);
    expect(order!.headers.authorization).toBe(`Bearer ${PATHAO_TOKEN}`);
    // No city, zone or area: Pathao fills them from the address and rejects null values.
    expect(order!.body).toEqual({
      store_id: 4321,
      merchant_order_id: "1042",
      recipient_name: "Test Shopper",
      recipient_phone: "01700000000",
      recipient_address: "House 1, Road 1, Dhaka",
      delivery_type: 48,
      item_type: 2,
      item_quantity: 2,
      item_weight: 0.5,
      item_description: "2 × Test camera",
      amount_to_collect: 5060,
    });
  });

  it("live mode uses the production host; wrong keys are named as such", async () => {
    const calls: string[] = [];
    courier.spy.mockImplementation(async (url) => {
      calls.push(String(url));
      return courier.json(400, { message: "The user credentials were incorrect.", code: 400 });
    });
    const live = COURIER_PROVIDERS.pathao!({ ...PATHAO_VALUES, mode: "live" });
    await expect(live.book(PARCEL)).rejects.toThrow(/did not accept the saved keys/);
    expect(calls).toEqual([`${PATHAO_BASE.live}/aladdin/api/v1/issue-token`]);
  });

  it("the parcel weight comes from the connector when set", async () => {
    await COURIER_PROVIDERS.pathao!({ ...PATHAO_VALUES, default_weight_kg: "2" }).book(PARCEL);
    expect(courier.calls.at(-1)!.body).toMatchObject({ item_weight: 2 });
  });

  it("reuses the token, and asks for a new one when Pathao rejects it", async () => {
    const p = provider();
    await p.track(PATHAO_CONSIGNMENT);
    await p.track(PATHAO_CONSIGNMENT);
    const tokens = () => courier.calls.filter((c) => c.url.endsWith("/issue-token")).length;
    expect(tokens()).toBe(1);
    courier.state.next = [courier.json(401, { message: "Unauthenticated." })];
    expect((await p.track(PATHAO_CONSIGNMENT)).raw_status).toBe("Pending");
    expect(tokens()).toBe(2);
  });

  it("shows Pathao's validation reasons (422)", async () => {
    const p = provider();
    await p.track(PATHAO_CONSIGNMENT);
    courier.state.next = [
      courier.json(422, {
        message: "Please fix the given errors",
        type: "error",
        code: 422,
        errors: { recipient_address: ["The recipient address field is required."] },
      }),
    ];
    await expect(p.book(PARCEL)).rejects.toThrow(
      "Pathao did not book the parcel. The recipient address field is required.",
    );
  });

  it("reads the status from order info", async () => {
    courier.state.pathaoStatus = "Received_at_Last_Mile_HUB";
    expect(await provider().track(PATHAO_CONSIGNMENT)).toEqual({
      status: "at_hub",
      raw_status: "Received_at_Last_Mile_HUB",
    });
    expect(courier.calls.at(-1)!.url).toBe(
      `${PATHAO_BASE.sandbox}/aladdin/api/v1/orders/${PATHAO_CONSIGNMENT}/info`,
    );
  });

  it("Test connection: a new token and the store list, nothing booked", async () => {
    await provider().track(PATHAO_CONSIGNMENT); // a token is cached
    courier.calls.length = 0;
    await expect(provider().check!()).resolves.toBeUndefined();
    expect(
      courier.calls.map((c) => `${c.method} ${c.url.replace(PATHAO_BASE.sandbox, "")}`),
    ).toEqual(["POST /aladdin/api/v1/issue-token", "GET /aladdin/api/v1/stores"]);
    // Keys Pathao accepts, but a store that is not the account's.
    await expect(
      COURIER_PROVIDERS.pathao!({ ...PATHAO_VALUES, store_id: "999" }).check!(),
    ).rejects.toThrow("store ID 999 is not one of this account's stores");
    // Wrong keys or login: Pathao's documented 400.
    courier.state.next = [
      courier.json(400, {
        message: "The user credentials were incorrect.",
        type: "error",
        code: 400,
      }),
    ];
    const wrong = await provider().check!().catch((e: Error) => e);
    expect((wrong as Error).message).toMatch(/did not accept the saved keys/);
    for (const hidden of [PATHAO_VALUES.client_secret, PATHAO_VALUES.password]) {
      expect((wrong as Error).message).not.toContain(hidden);
    }
  });

  it("an expired token is replaced once and the call made again", async () => {
    await provider().check!();
    courier.calls.length = 0;
    courier.state.next = [courier.json(401, { message: "Unauthenticated." })];
    expect(await provider().areas!({})).toEqual([{ id: "1", name: "Dhaka" }]);
    expect(courier.calls.map((c) => c.url.replace(PATHAO_BASE.sandbox, ""))).toEqual([
      "/aladdin/api/v1/city-list",
      "/aladdin/api/v1/issue-token",
      "/aladdin/api/v1/city-list",
    ]);
  });

  it("areas: cities, then the zones of a city, then the areas of a zone", async () => {
    expect(await provider().areas!({})).toEqual([{ id: "1", name: "Dhaka" }]);
    expect(await provider().areas!({ city_id: "1" })).toEqual([{ id: "1", name: "Adabor" }]);
    expect(await provider().areas!({ zone_id: "1" })).toEqual([
      { id: "1", name: "Adabor Road - 01" },
    ]);
    expect(courier.calls.filter((c) => !c.url.endsWith("issue-token")).map((c) => c.url)).toEqual([
      `${PATHAO_BASE.sandbox}/aladdin/api/v1/city-list`,
      `${PATHAO_BASE.sandbox}/aladdin/api/v1/cities/1/zone-list`,
      `${PATHAO_BASE.sandbox}/aladdin/api/v1/zones/1/area-list`,
    ]);
    // An id that is not a number never reaches Pathao's URL.
    await expect(provider().areas!({ city_id: "1/../../orders" })).rejects.toThrow(/as a number/);
    // An area Pathao does not know: its own wording, a clear refusal.
    courier.state.next = [
      courier.json(404, { message: "Zone not found", type: "error", code: 404 }),
    ];
    const unknown = await provider().areas!({ zone_id: "99999" }).catch((e: CourierError) => e);
    expect(unknown).toMatchObject({
      message: "Pathao gave no list. Zone not found",
      refused: true,
    });
  });

  it("quote: the price plan for a city and zone, and the collection fee for the amount", async () => {
    expect(
      await provider().quote!({ recipient_city: "1", recipient_zone: "2", cod_amount: "5000" }),
    ).toEqual({ delivery_fee: 90, cod_fee: 50 });
    expect(courier.calls.at(-1)!.body).toEqual({
      store_id: 4321,
      item_type: 2,
      delivery_type: 48,
      item_weight: 0.5,
      recipient_city: 1,
      recipient_zone: 2,
    });
    await expect(provider().quote!({ recipient_city: "1" })).rejects.toThrow(/recipient_zone/);
    courier.state.next = [
      courier.json(422, {
        message: "Please fix the given errors",
        type: "error",
        code: 422,
        errors: { recipient_zone: ["The recipient zone field is required."] },
      }),
    ];
    await expect(provider().quote!({ recipient_city: "1", recipient_zone: "2" })).rejects.toThrow(
      "Pathao gave no price. The recipient zone field is required.",
    );
  });

  it("has no cancel: Pathao's document has none", () => {
    expect(provider().cancel).toBeUndefined();
  });

  describe("webhook (Webhook Integration)", () => {
    const hook = COURIER_WEBHOOKS.pathao!;
    const values = { ...PATHAO_VALUES, ...PATHAO_WEBHOOK_VALUES };
    const req = (signature?: unknown) => ({
      headers: signature === undefined ? {} : { "x-pathao-signature": signature },
      query: {},
    });

    it("is let in only by the secret in X-PATHAO-Signature", () => {
      expect(hook.secretField).toBe("webhook_secret");
      // What is stored of a callback: ids, the event, times. No free text, no customer fields.
      expect(hook.keep).toEqual([
        "consignment_id",
        "merchant_order_id",
        "event",
        "updated_at",
        "timestamp",
        "store_id",
      ]);
      expect(hook.authentic(req(PATHAO_WEBHOOK_VALUES.webhook_secret), values)).toBe(true);
      expect(hook.authentic(req(), values)).toBe(false);
      expect(hook.authentic(req(""), values)).toBe(false);
      expect(hook.authentic(req("test-wrong-value"), values)).toBe(false);
      expect(hook.authentic(req([PATHAO_WEBHOOK_VALUES.webhook_secret]), values)).toBe(false);
      // No secret saved: nothing is authentic, not even an empty header.
      expect(hook.authentic(req(""), PATHAO_VALUES)).toBe(false);
    });

    it("answers 202 with the header Pathao's panel asks for", () => {
      expect(hook.answer!(values)).toEqual({
        status: 202,
        headers: { "X-Test-Webhook-Answer": PATHAO_WEBHOOK_VALUES.webhook_header_value },
      });
      expect(hook.answer!(PATHAO_VALUES)).toEqual({ status: 202, headers: undefined });
    });

    it("names the parcel of an order event; test and store events name none", () => {
      // The document's samples.
      expect(
        hook.parcel({
          consignment_id: "DL121224VS8TTJ",
          merchant_order_id: "1042-2",
          updated_at: "2024-12-27 23:53:23",
          timestamp: "2024-12-27T17:53:23+00:00",
          store_id: 130820,
          event: "order.delivered",
          collected_amount: 60,
        }),
      ).toEqual({ consignment_id: "DL121224VS8TTJ", reference: "1042-2" });
      expect(hook.parcel({ event: "webhook_integration" })).toBeNull();
      expect(
        hook.parcel({
          store_id: 1,
          store_name: "Test Store",
          is_active: 1,
          event: "store.created",
        }),
      ).toBeNull();
      expect(hook.parcel({ consignment_id: "DL121224VS8TTJ" })).toBeNull();
    });
  });

  it("maps Pathao's statuses to store statuses", () => {
    expect(
      [
        "Pickup_Requested",
        "Picked",
        "At_the_Sorting_HUB",
        "Assigned_for_Delivery",
        "Delivered",
        "Delivery_Failed",
        "Return",
        "Returned_to_Merchant",
        "Pickup_Cancelled",
        "Partial_Delivery",
      ].map(pathaoStatus),
    ).toEqual([
      "packed",
      "handed_to_courier",
      "in_transit",
      "out_for_delivery",
      "delivered",
      "failed_attempt",
      "returning",
      "returned",
      "cancelled",
      null,
    ]);
    expect(pathaoStatus("Received at Last Mile HUB")).toBe("at_hub");
  });
});

describe("Steadfast (API document v1)", () => {
  const provider = () => COURIER_PROVIDERS.steadfast!(STEADFAST_VALUES);

  it("creates the order with the Api-Key and Secret-Key headers", async () => {
    expect(await provider().book(PARCEL)).toEqual({
      consignment_id: String(STEADFAST_CONSIGNMENT),
      tracking_number: STEADFAST_TRACKING,
      raw_status: "in_review",
    });
    const [order] = courier.calls;
    expect(order!.url).toBe(`${STEADFAST_BASE}/create_order`);
    expect(order!.headers).toMatchObject({
      "Api-Key": STEADFAST_VALUES.api_key,
      "Secret-Key": STEADFAST_VALUES.secret_key,
      "content-type": "application/json",
    });
    expect(order!.body).toEqual({
      invoice: "1042",
      recipient_name: "Test Shopper",
      recipient_phone: "01700000000",
      recipient_address: "House 1, Road 1, Dhaka",
      cod_amount: 5060,
      item_description: "2 × Test camera",
    });
  });

  it("reads the status by consignment id", async () => {
    courier.state.steadfastStatus = "delivered";
    expect(await provider().track(String(STEADFAST_CONSIGNMENT))).toEqual({
      status: "delivered",
      raw_status: "delivered",
    });
    expect(courier.calls[0]!.url).toBe(`${STEADFAST_BASE}/status_by_cid/${STEADFAST_CONSIGNMENT}`);
  });

  it("wrong keys and refused parcels are told apart", async () => {
    courier.state.next = [
      courier.json(401, { message: "Unauthorized" }),
      courier.json(400, {
        status: 400,
        errors: { invoice: ["The invoice has already been taken."] },
      }),
    ];
    await expect(provider().book(PARCEL)).rejects.toThrow(/did not accept the saved keys/);
    await expect(provider().book(PARCEL)).rejects.toThrow(
      "Steadfast did not book the parcel. The invoice has already been taken.",
    );
  });

  it("Test connection asks for the balance: nothing is booked, wrong keys are named", async () => {
    await expect(provider().check!()).resolves.toBeUndefined();
    expect(courier.calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `GET ${STEADFAST_BASE}/get_balance`,
    ]);
    expect(courier.calls[0]!.headers).toMatchObject({ "Api-Key": STEADFAST_VALUES.api_key });

    courier.state.next = [courier.json(401, { message: "Unauthorized" })];
    const wrong = await provider().check!().catch((e: Error) => e);
    expect(wrong).toBeInstanceOf(CourierError);
    expect((wrong as Error).message).toMatch(/did not accept the saved keys/);
    expect((wrong as Error).message).not.toContain(STEADFAST_VALUES.api_key);
    expect((wrong as Error).message).not.toContain(STEADFAST_VALUES.secret_key);

    // An outage is tried again, then told as it is.
    courier.state.next = [courier.json(503, {}), courier.json(503, {}), courier.json(503, {})];
    await expect(provider().check!()).rejects.toThrow(
      "Steadfast did not answer the test. (HTTP 503)",
    );
  });

  it("has only what Steadfast's document has: no cancel, price, area lookup or callback", () => {
    const p = provider();
    expect([p.cancel, p.quote, p.areas]).toEqual([undefined, undefined, undefined]);
    expect(COURIER_WEBHOOKS.steadfast).toBeUndefined();
  });

  it("maps Steadfast's statuses; waiting-for-approval ones are left to staff", () => {
    expect(
      ["in_review", "pending", "hold", "delivered", "cancelled", "delivered_approval_pending"].map(
        steadfastStatus,
      ),
    ).toEqual(["packed", "in_transit", "failed_attempt", "delivered", "cancelled", null]);
  });
});

describe("parcelFor: the parcel sent to a courier", () => {
  const cod = { amount: 5060, provider_id: "pp_system_default", captured_at: null };
  const f = (
    id: string,
    extra: { metadata?: Record<string, unknown>; canceled_at?: string; shipped_at?: string } = {},
  ) => ({
    id,
    created_at: `2026-12-0${id.slice(-1)}T00:00:00Z`,
    items: [{ line_item_id: "li_1", quantity: 2, title: "Test camera" }],
    ...extra,
  });
  const order = (
    fulfillments: ReturnType<typeof f>[],
    payments: (Omit<typeof cod, "captured_at"> & { captured_at: string | null })[] = [cod],
  ) => ({
    id: "order_1",
    display_id: 1042,
    shipping_address: {
      first_name: "Test",
      last_name: "Shopper",
      phone: "+880 1700-000000",
      address_1: "House 1",
      address_2: null,
      city: "Dhaka",
    },
    fulfillments,
    payment_collections: [{ payments }],
    summary: {
      pending_difference: payments.reduce((s, p) => s + (p.captured_at ? 0 : p.amount), 0),
    },
  });

  it("an order without a number is never booked or labelled (issue 2271)", () => {
    const one = f("ful_1");
    const unnumbered = { ...order([one]), display_id: -12 };
    expect(() => parcelFor(unnumbered, one)).toThrow(NOT_FINISHED);
    expect(() => labelsOf(unnumbered as never, null, "en")).toThrow(NOT_FINISHED);
    // The lists of staff do not break over it.
    expect(parcelOf(unnumbered, one)).toEqual({ n: 1, count: 1 });
  });

  it("takes the address, a normalised mobile number and the unpaid COD amount", () => {
    const one = f("ful_1");
    expect(parcelFor(order([one]), one)).toEqual({
      reference: "1042",
      recipient_name: "Test Shopper",
      recipient_phone: "01700000000",
      recipient_address: "House 1, Dhaka",
      cod_amount: 5060,
      item_quantity: 2,
      item_description: "2 × Test camera",
    });
  });

  it("collects nothing when the cash is already recorded or the order was not COD", () => {
    const one = f("ful_1");
    expect(
      parcelFor(order([one], [{ ...cod, captured_at: "2026-12-04" as never }]), one).cod_amount,
    ).toBe(0);
    expect(
      parcelFor(order([one], [{ ...cod, provider_id: "pp_showroom_default" }]), one).cod_amount,
    ).toBe(0);
  });

  it("a second parcel gets its own reference and no second COD collection", () => {
    const first = f("ful_1", {
      metadata: { courier_booking: { courier: "pathao", consignment_id: "C1" }, cod_amount: 5060 },
    });
    const second = f("ful_2");
    expect(parcelFor(order([second, first]), second)).toMatchObject({
      reference: "1042-2",
      cod_amount: 0,
    });
    expect(bookingOf(first)).toMatchObject({ consignment_id: "C1" });
    expect(bookingOf(second)).toBeNull();
  });

  it("booked before the first parcel: the first one still collects, this one nothing", () => {
    const second = f("ful_2");
    expect(parcelFor(order([f("ful_1"), second]), second).cod_amount).toBe(0);
  });

  describe("when it is not certain which parcel collects the cash", () => {
    const booking = (extra: object = {}) => ({
      courier_booking: { courier: "redx", consignment_id: "C1", status: "in_transit", ...extra },
      cod_amount: 5060,
    });
    const pending = { courier_booking_pending: { courier: "redx", reference: "1042", at: "" } };
    const second = f("ful_2");
    const book = (first: ReturnType<typeof f>, payments = [cod], sandbox = false) =>
      parcelFor(order([first, second], payments), second, sandbox).cod_amount;

    it.each([
      [
        "cancelled at the courier after it left",
        { metadata: booking({ status: "cancelled" }), shipped_at: "2026-12-02" },
      ],
      ["returning", { metadata: booking({ status: "returning" }) }],
      ["returned", { metadata: booking({ status: "returned" }) }],
      ["without a clear answer", { metadata: pending }],
      ["booked in test mode", { metadata: booking({ sandbox: true }) }],
      ["whose cancel got no clear answer", { metadata: booking({ cancel_unclear: true }) }],
      ["shipped by hand before the amount was saved", { shipped_at: "2026-12-02" }],
      [
        "still at the courier for a cancelled fulfilment",
        { metadata: booking(), canceled_at: "2026-12-02" },
      ],
    ])("another parcel %s: refused while cash is due, booked with 0 when none is", (_n, extra) => {
      const first = f("ful_1", extra);
      expect(() => book(first)).toThrow(COD_UNSURE);
      expect(book(first, [{ ...cod, captured_at: "2026-12-04" as never }])).toBe(0);
    });

    it("a booking cancelled while its parcel is in the shop: that parcel collects, or this one once that is cancelled here too", () => {
      const metadata = booking({ status: "cancelled" });
      expect(book(f("ful_1", { metadata }))).toBe(0);
      expect(book(f("ful_1", { metadata, canceled_at: "2026-12-02" }))).toBe(5060);
    });

    it("the booking sends exactly what the label prints", () => {
      const first = f("ful_1", { metadata: booking() });
      const o = order([first, second]);
      expect(parcelCod(o, second)).toBe(0);
      expect(parcelFor(o, second).cod_amount).toBe(0);
      expect(parcelCod(o, first)).toBe(5060);
      expect(() => parcelFor({ ...o, summary: { pending_difference: 4000 } }, second)).toThrow(
        COD_UNSURE,
      );
    });

    it("two normal parcels, or two test parcels, are booked as before", () => {
      expect(book(f("ful_1", { metadata: booking() }))).toBe(0);
      expect(book(f("ful_1", { metadata: booking({ status: "delivered" }) }))).toBe(0);
      expect(book(f("ful_1", { metadata: booking({ sandbox: true }) }), [cod], true)).toBe(0);
      expect(book(f("ful_1", { shipped_at: "x", metadata: { cod_amount: 5060 } }))).toBe(0); // by hand
      expect(book(f("ful_1", { canceled_at: "2026-12-02" }))).toBe(5060); // never sent anywhere
    });
  });

  it("refuses an address without a valid mobile number", () => {
    const one = f("ful_1");
    const o = order([one]);
    o.shipping_address.phone = "12345";
    expect(() => parcelFor(o, one)).toThrow(/no valid mobile number/);
  });
});

describe("the shared messages on the order page", () => {
  it.each([
    COD_UNSURE,
    CANCEL_UNKNOWN,
    PARCEL_MAYBE_THERE,
    OTHER_MODE,
    BOOKING_UNDER_WAY,
    MODE_SWITCHED,
  ])("has a Bangla text: %s", (message) => {
    const text = errorText(new Error(message));
    expect(text.en).toBe(message);
    expect(text.bn).toMatch(/[\u0980-\u09ff]/);
  });
});
