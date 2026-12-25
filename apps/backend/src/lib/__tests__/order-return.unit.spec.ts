import { returnStates, returnView, type ReturnOrderRow, type ReturnRow } from "../order-return";

// The return-request rule (issue 230): window from the last delivery, quantities left.

const DELIVERED = "2026-12-10T06:00:00.000Z";
const at = (iso: string) => new Date(iso);

const order = (over: Partial<ReturnOrderRow> = {}): ReturnOrderRow => ({
  id: "order_1",
  status: "pending",
  customer_id: "cus_1",
  is_draft_order: false,
  items: [
    {
      id: "a",
      title: "Camera",
      detail: { quantity: 2, fulfilled_quantity: 2, delivered_quantity: 2 },
    },
    // Never packed: it does not count as undelivered.
    {
      id: "fee",
      title: "Payment fee",
      metadata: { payment_fee: { code: "bkash", percent: 2 } },
      detail: { quantity: 1, fulfilled_quantity: 0, delivered_quantity: 0 },
    },
  ],
  fulfillments: [{ delivered_at: DELIVERED, canceled_at: null, location_id: "loc_1" }],
  ...over,
});

describe("returnView", () => {
  it("is open until exactly `days` after the delivery, then closed", () => {
    const open = returnView(order(), 7, at("2026-12-17T06:00:00.000Z"));
    expect(open).toMatchObject({
      block: null,
      window_days: 7,
      deadline: "2026-12-17T06:00:00.000Z",
      requested: false,
      location_id: "loc_1",
      items: [{ id: "a", title: "Camera", thumbnail: null, returnable_quantity: 2 }],
    });
    expect(returnView(order(), 7, at("2026-12-17T06:00:00.001Z")).block).toBe("window_closed");
  });

  it("counts from the last delivery, and ignores cancelled fulfilments", () => {
    const two = order({
      fulfillments: [
        { delivered_at: DELIVERED, location_id: "loc_1" },
        { delivered_at: "2026-12-12T06:00:00.000Z", location_id: "loc_2" },
        { delivered_at: "2026-12-20T06:00:00.000Z", canceled_at: "2026-12-20T07:00:00.000Z" },
      ],
    });
    expect(returnView(two, 1, at("2026-12-13T05:00:00.000Z"))).toMatchObject({
      block: null,
      deadline: "2026-12-13T06:00:00.000Z",
    });
  });

  it("no window, nothing delivered, a cancelled order", () => {
    const now = at("2026-12-11T00:00:00.000Z");
    expect(returnView(order(), null, now)).toMatchObject({
      block: "not_offered",
      deadline: null,
      items: [],
    });
    expect(returnView(order({ fulfillments: [{ delivered_at: null }] }), 7, now).block).toBe(
      "not_delivered",
    );
    expect(returnView(order({ fulfillments: [] }), 7, now).block).toBe("not_delivered");
    expect(returnView(order({ status: "canceled" }), 7, now).block).toBe("not_delivered");
  });

  it("leaves out what is already in a return: requested, received or dismissed", () => {
    const now = at("2026-12-11T00:00:00.000Z");
    const item = (detail: object) =>
      order({ items: [{ id: "a", detail: { delivered_quantity: 3, ...detail } }] });
    const one = returnView(
      item({ return_requested_quantity: 1, return_received_quantity: "1" }),
      7,
      now,
    );
    expect(one).toMatchObject({ block: null, requested: true });
    expect(one.items).toEqual([{ id: "a", title: "", thumbnail: null, returnable_quantity: 1 }]);
    expect(
      returnView(item({ return_requested_quantity: 2, return_dismissed_quantity: 1 }), 7, now),
    ).toMatchObject({ block: "nothing_left", requested: true, items: [] });
  });

  it("an open change: the customer's own request is pending, anyone else's blocks it", () => {
    const now = at("2026-12-11T00:00:00.000Z");
    const own = order({ open_change: { change_type: "return_request", created_by: "cus_1" } });
    expect(returnView(own, 7, now)).toMatchObject({
      block: "request_pending",
      requested: true,
      items: [],
    });
    // Still "pending" after the window closed; never when returns are not offered.
    expect(returnView(own, 7, at("2026-12-30T00:00:00.000Z")).block).toBe("request_pending");
    expect(returnView(own, null, now).block).toBe("not_offered");
    for (const change of [
      { change_type: "return_request", created_by: "user_staff" },
      { change_type: "edit", created_by: "cus_1" },
      { change_type: "exchange", created_by: null },
    ]) {
      expect(returnView(order({ open_change: change }), 7, now)).toMatchObject({
        block: "change_open",
        requested: false,
        items: [],
      });
    }
    expect(
      returnView(order({ open_change: { change_type: "edit" } }), 7, at("2026-12-30T00:00:00Z"))
        .block,
    ).toBe("window_closed");
  });

  it("a partly delivered order: not until every parcel is delivered and every unit is packed", () => {
    const now = at("2026-12-11T00:00:00.000Z");
    const first = { delivered_at: DELIVERED };
    const line = (fulfilled: number, delivered: number) => [
      {
        id: "a",
        detail: { quantity: 2, fulfilled_quantity: fulfilled, delivered_quantity: delivered },
      },
    ];
    const block = (over: Partial<ReturnOrderRow>) => returnView(order(over), 7, now).block;
    expect(block({ items: line(1, 1), fulfillments: [first] })).toBe("not_delivered");
    expect(block({ items: line(2, 1), fulfillments: [first, { delivered_at: null }] })).toBe(
      "not_delivered",
    );
    expect(block({ items: line(2, 2), fulfillments: [first, first] })).toBeNull();
    // A cancelled second parcel gives its unit back to be packed.
    const cancelled = { delivered_at: null, canceled_at: DELIVERED };
    expect(block({ items: line(1, 1), fulfillments: [first, cancelled] })).toBe("not_delivered");
    expect(block({ items: line(2, 2), fulfillments: [first, cancelled] })).toBeNull();
  });

  it("two requests cancelled by staff: the next one is by phone", () => {
    const now = at("2026-12-11T00:00:00.000Z");
    expect(returnView(order({ cancelled_requests: 1 }), 7, now).block).toBeNull();
    expect(returnView(order({ cancelled_requests: 2 }), 7, now)).toMatchObject({
      block: "request_limit",
      items: [],
    });
  });
});

describe("returnStates", () => {
  const row = (over: Partial<ReturnRow> = {}): ReturnRow => ({
    id: "return_1",
    status: "open",
    created_by: "cus_1",
    created_at: DELIVERED,
    canceled_at: null,
    deleted_at: null,
    ...over,
  });
  const state = (over: Partial<ReturnRow>, customer: string | null = "cus_1") =>
    returnStates([row(over)], customer).map((r) => r.state);

  it("each of Medusa's states has its own, and only an accepted return says accepted", () => {
    expect(state({})).toEqual(["asked"]);
    expect(state({ status: "requested" })).toEqual(["accepted"]);
    expect(state({ status: "partially_received" })).toEqual(["received"]);
    expect(state({ status: "received" })).toEqual(["received"]);
    expect(state({ deleted_at: DELIVERED })).toEqual(["declined"]);
    expect(state({ status: "canceled", canceled_at: DELIVERED })).toEqual(["closed"]);
    expect(state({ status: "something new" })).toEqual([]);
  });

  it("a return staff began: only once they confirmed it, never their drafts or cancelled ones", () => {
    const staff = { created_by: "user_1" };
    expect(state(staff)).toEqual([]);
    expect(state({ ...staff, deleted_at: DELIVERED })).toEqual([]);
    expect(state({ ...staff, status: "canceled", canceled_at: DELIVERED })).toEqual([]);
    expect(state({ ...staff, status: "requested" })).toEqual(["accepted"]);
    // An order without a customer: nobody's own request.
    expect(state({ created_by: null }, null)).toEqual([]);
  });

  it("the goods coming back in an exchange or a claim are not shown as a return", () => {
    for (const status of ["requested", "partially_received", "received"]) {
      const staff = { created_by: "user_1", status };
      expect(state({ ...staff, exchange_id: "oexc_1" })).toEqual([]);
      expect(state({ ...staff, claim_id: "claim_1" })).toEqual([]);
      expect(state({ ...staff, exchange_id: null, claim_id: null })).toHaveLength(1);
    }
  });

  it("newest first with its day, nothing else; an old refusal goes once there is a newer return", () => {
    const day = (n: number) => new Date(`2026-12-1${n}T06:00:00.000Z`);
    const old = row({ created_at: day(1), deleted_at: day(1) });
    const accepted = row({ created_at: day(2), status: "requested" });
    const asked = row({ created_at: day(3) });
    expect(returnStates([old, accepted, asked], "cus_1")).toEqual([
      { state: "asked", begun_at: "2026-12-13T06:00:00.000Z" },
      { state: "accepted", begun_at: "2026-12-12T06:00:00.000Z" },
    ]);
    expect(returnStates([old], "cus_1")).toHaveLength(1);
  });

  it("a refund recorded after the products came (issue 2098): its own state, never 'sent'", () => {
    const came = "2026-12-12T06:00:00.000Z";
    const read = (over: Partial<ReturnRow>, refund: string, done = false) =>
      returnStates(
        [row({ status: "received", received_at: came, ...over })],
        "cus_1",
        done ? [{ return_id: "return_1", finished_at: came }] : [],
        at(refund),
      )[0]!.state;
    expect(read({}, "2026-12-12T07:00:00.000Z")).toBe("refund_noted");
    // Given back before the products came: that refund says nothing about them.
    expect(read({}, "2026-12-11T07:00:00.000Z")).toBe("received");
    // Not all of them came: counted from the last time some did.
    const part = { status: "partially_received", received_at: null, updated_at: came };
    expect(read(part, "2026-12-12T07:00:00.000Z")).toBe("refund_noted");
    expect(read(part, "2026-12-11T07:00:00.000Z")).toBe("received");
    expect(read({}, "2026-12-12T07:00:00.000Z", true)).toBe("finished");
    expect(read({ status: "requested" }, "2026-12-12T07:00:00.000Z")).toBe("accepted");
  });

  it("what staff said (issue 1835): a message only with a refusal, finished only when received", () => {
    const said = [{ return_id: "return_1", message: "Why", finished_at: DELIVERED }];
    const read = (over: Partial<ReturnRow>) => returnStates([row(over)], "cus_1", said)[0];
    expect(read({ deleted_at: DELIVERED })).toMatchObject({ state: "declined", message: "Why" });
    expect(read({ canceled_at: DELIVERED })).toMatchObject({ state: "closed", message: "Why" });
    for (const status of ["received", "partially_received"]) {
      const r = read({ status });
      expect(r).toMatchObject({ state: "finished" });
      expect(r).not.toHaveProperty("message");
    }
    expect(read({ status: "requested" })).toMatchObject({ state: "accepted" });
    expect(read({})).toMatchObject({ state: "asked" });
  });
});
