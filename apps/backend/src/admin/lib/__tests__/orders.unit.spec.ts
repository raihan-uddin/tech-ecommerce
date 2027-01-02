import { QueryClient } from "@tanstack/react-query";
import {
  dhakaToday,
  etaText,
  milestones,
  orderCardKey,
  timelineClosed,
  callBy,
  cashChange,
  cashToRecord,
  codCallBody,
  codCalls,
  codStatus,
  COURIER_STATUS,
  courierName,
  courierStatus,
  sandboxNumber,
  courierToSave,
  defaultCourier,
  earlierParcel,
  type Fulfillment,
  customerCancel,
  customerNote,
  hiddenCoreLabels,
  isCodOrder,
  isPickupOrder,
  isShowroomOrder,
  pickupReady,
  safeTrackingHref,
  ownCarrier,
  ownDeliveryBody,
  shipmentBody,
  staffNotes,
  stockShort,
  trackingNumberError,
  trackingUrlError,
  waitingForCourier,
  withPickupReady,
} from "../orders";

const call = (outcome: "confirmed" | "no_answer") => ({
  at: "2026-12-10T05:00:00Z",
  outcome,
  note: "",
  staff_id: "user_1",
  staff_email: "rafi@shop.test",
});

describe("staff notes (#755)", () => {
  it("reads the server's note list in order; anything else is no notes", () => {
    const n = { text: "VIP", staff_id: "user_1", staff_name: "Rafi", at: "2026-12-10T05:00:00Z" };
    expect(staffNotes({ staff_notes: [n, { ...n, text: "second" }] }).map((x) => x.text)).toEqual([
      "VIP",
      "second",
    ]);
    expect(staffNotes({ staff_notes: "junk" })).toEqual([]);
    expect(staffNotes(null)).toEqual([]);
  });

  it("what was missing when a paid order was placed (issue 1820)", () => {
    const missing = [{ title: "Camera", short: 2 }];
    expect(stockShort({ stock_short: missing })).toEqual(missing);
    expect(stockShort({ stock_short: "junk" })).toEqual([]);
    expect(stockShort(null)).toEqual([]);
  });
});

describe("COD confirmation calls", () => {
  it("reads the server's call list in order", () => {
    const m = { source: "web", cod_call: [call("no_answer"), call("confirmed")] };
    expect(codCalls(m).map((c) => c.outcome)).toEqual(["no_answer", "confirmed"]);
  });
  it("the latest call is the state; no call yet = null", () => {
    expect(codStatus({ cod_call: [call("confirmed"), call("no_answer")] })).toBe("no_answer");
    expect(codStatus({})).toBeNull();
    expect(codStatus({ cod_call: "junk" })).toBeNull();
  });
  it("shows who called: staff email, else the older `by`, else the staff id", () => {
    expect(callBy(call("confirmed"))).toBe("rafi@shop.test");
    expect(callBy({ ...call("confirmed"), staff_email: null })).toBe("user_1");
    expect(callBy({ at: "t", outcome: "confirmed", note: "", by: "old@shop.test" })).toBe(
      "old@shop.test",
    );
  });
});

describe("pickup ready", () => {
  it("sets and clears", () => {
    expect(pickupReady(withPickupReady({ at: "t", by: "b" }))).toEqual({ at: "t", by: "b" });
    expect(pickupReady(withPickupReady(null))).toBeNull();
  });
  it("sends only its own key, never a stale copy of cod_call or other keys", () => {
    const loaded = { cod_call: [call("confirmed")], source: "web", pickup_ready: null };
    const sent = withPickupReady({ at: "t", by: "b" });
    expect(Object.keys(sent)).toEqual(["pickup_ready"]);
    expect(sent).not.toHaveProperty("cod_call");
    expect(loaded.cod_call).toHaveLength(1);
  });
});

describe("order kind", () => {
  it("COD = Medusa system provider; pickup = store-pickup option type", () => {
    expect(isCodOrder(["pp_system_default"])).toBe(true);
    expect(isCodOrder(["pp_showroom_default"])).toBe(false);
    expect(isShowroomOrder(["pp_showroom_default"])).toBe(true);
    expect(isShowroomOrder(["pp_system_default", null])).toBe(false);
    expect(isPickupOrder(["store-pickup"])).toBe(true);
    expect(isPickupOrder(["delivery-dhaka", undefined])).toBe(false);
  });
});

describe("manual courier", () => {
  it("only packed, unshipped, not cancelled fulfilments wait for a courier", () => {
    expect(
      waitingForCourier([
        { id: "a" },
        { id: "b", shipped_at: "t" },
        { id: "c", canceled_at: "t" },
      ]).map((f) => f.id),
    ).toEqual(["a"]);
  });
  it("tracking link must be a full https link when given", () => {
    expect(trackingUrlError("")).toBeNull();
    expect(trackingUrlError("https://steadfast.com.bd/t/123")).toBeNull();
    expect(trackingUrlError("steadfast.com.bd/t/123")?.en).toMatch(/https/);
    expect(trackingUrlError("http://steadfast.com.bd/t/123")?.en).toMatch(/https/);
  });
  it("tracking number: at least 6 characters once typed (issue 1619)", () => {
    expect(trackingNumberError("")).toBeNull();
    expect(trackingNumberError(" PA1234 ")).toBeNull();
    expect(trackingNumberError("NA")?.en).toMatch(/at least 6/);
    expect(trackingNumberError(" PA123 ")?.bn).toMatch(/6/);
  });
  it("tracking number: no spaces or other characters inside (issue 1710)", () => {
    for (const typed of ["PA 1234", "PA12\u200b34", "পিএ১২৩৪", "x".repeat(65)]) {
      expect(trackingNumberError(typed)?.en).toMatch(/no spaces/);
      expect(trackingNumberError(typed)?.bn).toMatch(/ফাঁকা/);
    }
    expect(trackingNumberError("DH-12/34_a")).toBeNull();
  });
  it("makes a link only of an http(s) tracking URL (security review L1)", () => {
    expect(safeTrackingHref(" https://steadfast.com.bd/t/123 ")).toBe(
      "https://steadfast.com.bd/t/123",
    );
    expect(safeTrackingHref("http://x.test/a")).toBe("http://x.test/a");
    for (const bad of [
      "javascript:alert(1)",
      " JavaScript:alert(1)",
      "data:text/html,x",
      "",
      null,
    ]) {
      expect(safeTrackingHref(bad)).toBeNull();
    }
  });
  it("builds Medusa's shipment body: tracking label + courier in additional_data", () => {
    expect(
      shipmentBody(
        {
          id: "ful_1",
          items: [
            { line_item_id: "li_1", quantity: 2 },
            { line_item_id: null, quantity: 1 },
          ],
        },
        " Steadfast ",
        " SF123 ",
        "https://x.test/SF123",
      ),
    ).toEqual({
      items: [{ id: "li_1", quantity: 2 }],
      labels: [{ tracking_number: "SF123", tracking_url: "https://x.test/SF123", label_url: "" }],
      additional_data: { courier: "Steadfast" },
    });
  });
  it("own delivery: no label, and who carries it only when typed", () => {
    const f = { id: "ful_1", items: [{ line_item_id: "li_1", quantity: 2 }] };
    expect(ownDeliveryBody(f, "  ")).toEqual({
      items: [{ id: "li_1", quantity: 2 }],
      labels: [],
      additional_data: { courier: "own_delivery" },
    });
    expect(ownDeliveryBody(f, " Test Carrier ").additional_data).toEqual({
      courier: "own_delivery",
      carried_by: "Test Carrier",
    });
    expect(ownDeliveryBody(f, "", true).additional_data).toEqual({
      courier: "own_delivery",
      checked: true,
    });
    const saved = (metadata: Record<string, unknown>) => ownCarrier({ ...f, metadata });
    expect(saved({ courier: "own_delivery", carried_by: "Test Carrier" })).toBe("Test Carrier");
    expect(saved({ courier: "own_delivery" })).toBe("");
    expect(saved({ courier: "Pathao" })).toBeNull();
  });
  it("saves the listed courier name, or the typed name for Other", () => {
    const listed = { code: "redx", name: "RedX", tracking_url_template: null };
    const other = { code: "other", name: "Other", tracking_url_template: null };
    expect(courierToSave(listed, "ignored")).toBe("RedX");
    expect(courierToSave(other, " SA Paribahan ")).toBe("SA Paribahan");
    expect(courierToSave(undefined, "x")).toBe("");
  });
  it("reads the courier name from the fulfilment", () => {
    expect(courierName({ id: "f", metadata: { courier: "RedX" } })).toBe("RedX");
    expect(courierName({ id: "f" })).toBeNull();
  });
});

describe("cashToRecord", () => {
  const pay = { id: "pay_1", amount: 1500 };
  const delivered = [{ id: "ful_1", delivered_at: "2026-12-10T05:00:00Z" }];
  it("asks for nothing before a delivery, or when only a cancelled fulfilment was delivered", () => {
    expect(cashToRecord([{ id: "ful_1", shipped_at: "2026-12-10T05:00:00Z" }], [pay])).toEqual([]);
    expect(
      cashToRecord([{ ...delivered[0]!, canceled_at: "2026-12-11T05:00:00Z" }], [pay]),
    ).toEqual([]);
    expect(cashToRecord(undefined, undefined)).toEqual([]);
  });
  it("after delivery lists the payments not captured or cancelled", () => {
    expect(
      cashToRecord(delivered, [
        pay,
        { id: "pay_2", amount: 10, captured_at: "2026-12-10T06:00:00Z" },
        { id: "pay_3", amount: 10, canceled_at: "2026-12-10T06:00:00Z" },
      ]),
    ).toEqual([pay]);
  });
});

describe("cashChange (issue 1845)", () => {
  const pay = { id: "pay_1", amount: 15080, captures: [{ amount: 10080 }] };
  const cash = (open: number, owed: number, kind: "first" | "rest" | "all", amount: number) => ({
    open,
    owed,
    record: { kind, amount },
    waiting: false,
    on_its_way: false,
    give_up: null,
  });
  it("no change of the total after the parcel left: the usual texts", () => {
    expect(cashChange(pay, cash(10080, 10080, "all", 10080))).toBeNull();
    expect(cashChange(pay, cash(10080, 10080, "first", 10080))).toBeNull();
  });
  it("up: what was to be collected first, then the rest", () => {
    expect(cashChange(pay, cash(15080, 15080, "first", 10080))).toEqual({
      kind: "up",
      amount: 10080,
      other: 5000,
    });
    expect(cashChange(pay, cash(5000, 5000, "rest", 5000))).toEqual({
      kind: "rest",
      amount: 5000,
      other: 10080,
    });
  });
  it("down: all that is open with a refund, or only what is owed now", () => {
    expect(cashChange(pay, cash(15080, 5080, "first", 10080))).toEqual({
      kind: "down",
      amount: 15080,
      other: 10000,
      lower: 5080,
    });
    expect(cashChange(pay, cash(10080, 0, "all", 10080))).toMatchObject({ other: 10080, lower: 0 });
  });
});

describe("customerNote", () => {
  it("returns the trimmed checkout note, or null when there is none", () => {
    expect(customerNote({ note: "  call after 5 pm\n" })).toBe("call after 5 pm");
    expect(customerNote({ note: "   " })).toBeNull();
    expect(customerNote({ note: 5, locale: "en" })).toBeNull();
    expect(customerNote(null)).toBeNull();
  });
});

describe("customerCancel (issue 1554)", () => {
  it("reads the customer's own cancel; anything malformed is none", () => {
    const at = "2026-12-23T05:00:00.000Z";
    expect(
      customerCancel({
        customer_cancel: { at, by: "customer", reason: " Ordered twice ", outcome: "cancelled" },
      }),
    ).toEqual({ at, by: "customer", reason: "Ordered twice", outcome: "cancelled" });
    expect(
      customerCancel({ customer_cancel: { at, by: "guest", reason: null, outcome: "requested" } }),
    ).toEqual({ at, by: "guest", reason: null, outcome: "requested" });
    expect(customerCancel({ customer_cancel: "yes" })).toBeNull();
    expect(customerCancel({ customer_cancel: { by: "customer" } })).toBeNull();
    expect(customerCancel(null)).toBeNull();
  });
});

describe("courier API booking (order page)", () => {
  const list = [
    { code: "pathao", name: "Pathao", tracking_url_template: null },
    { code: "steadfast", name: "Steadfast", tracking_url_template: null, api: true },
  ];
  it("opens on the first courier bookable by API; unchanged when none is switched on", () => {
    expect(defaultCourier(list)).toBe("steadfast");
    expect(defaultCourier(list.map((c) => ({ ...c, api: false })))).toBe("pathao");
    expect(defaultCourier([])).toBe("");
  });
  it("shows the courier's status only for a parcel booked by API", () => {
    expect(courierStatus({ id: "f1", metadata: { courier: "Pathao" } })).toBeNull();
    expect(
      courierStatus({
        id: "f1",
        metadata: { courier_booking: { status: "in_transit", raw_status: "In_Transit" } },
      }),
    ).toEqual({ label: COURIER_STATUS.in_transit, raw: "In_Transit" });
  });
  it("shows nothing of a booking that was cancelled before the parcel left by hand (issue 1925)", () => {
    const at = "2026-12-20T05:00:00.000Z";
    const booking = { status: "cancelled", status_at: at, sandbox: true, tracking_number: "T1" };
    const f = { id: "f1", metadata: { courier: "Sundarban Courier", courier_booking: booking } };
    const left = { ...f, shipped_at: "2026-12-21T05:00:00.000Z" };
    expect([courierStatus(left), sandboxNumber(left)]).toEqual([null, null]);
    const before = { ...f, shipped_at: "2026-12-19T05:00:00.000Z" };
    expect(courierStatus(before)).toMatchObject({ label: COURIER_STATUS.cancelled });
    expect(sandboxNumber(before)).toBe("T1");
  });
});

describe("codCallBody (#760)", () => {
  it("is null until a result is chosen, so Save call stays disabled", () => {
    expect(codCallBody(null, "rang twice")).toBeNull();
  });
  it("sends the chosen result and the trimmed note", () => {
    expect(codCallBody("no_answer", "  try after 5pm ")).toEqual({
      outcome: "no_answer",
      note: "try after 5pm",
    });
  });
});

describe("hiddenCoreLabels (issues 842, 1921)", () => {
  const o = { courierForm: false, canMarkPaid: true, cod: false, delivered: false };
  const MONEY = ["Capture payment", "Mark as paid"];
  it("hides the buttons that record money from a role without payments.mark_paid", () => {
    expect(hiddenCoreLabels({ ...o, canMarkPaid: false })).toEqual(MONEY);
    expect(
      hiddenCoreLabels({ ...o, canMarkPaid: false, cod: true, delivered: true, courierForm: true }),
    ).toEqual(["Mark as shipped", ...MONEY]);
  });
  it("leaves them on an order paid online or at the showroom", () => {
    expect(hiddenCoreLabels(o)).toEqual([]);
    expect(hiddenCoreLabels({ ...o, courierForm: true })).toEqual(["Mark as shipped"]);
  });
  it("cash on delivery: none before the delivery; Mark as paid stays after it", () => {
    expect(hiddenCoreLabels({ ...o, cod: true })).toEqual(MONEY);
    expect(hiddenCoreLabels({ ...o, cod: true, delivered: true })).toEqual(["Capture payment"]);
  });
});

describe("delivery timeline (issue 789)", () => {
  it("reads the milestones; an order without them reads all null", () => {
    expect(milestones(null)).toEqual({ packed_at: null, out_for_delivery_at: null, eta: null });
    expect(
      milestones({
        tracking: { packed_at: "2026-12-22T04:00:00.000Z", packed_by: "u", eta: "2026-12-24" },
      }),
    ).toEqual({
      packed_at: "2026-12-22T04:00:00.000Z",
      out_for_delivery_at: null,
      eta: "2026-12-24",
    });
    expect(milestones({ tracking: [] }).packed_at).toBeNull();
  });
  it("closed once cancelled or a live parcel was delivered", () => {
    expect(timelineClosed("pending", [])).toBe(false);
    expect(timelineClosed("canceled", [])).toBe(true);
    expect(timelineClosed("pending", [{ id: "f", delivered_at: "x" }])).toBe(true);
    expect(timelineClosed("pending", [{ id: "f", delivered_at: "x", canceled_at: "y" }])).toBe(
      false,
    );
  });
  it("the ETA in the storefront's words", () => {
    expect(etaText("2030-01-15", "en")).toBe("January 15, 2030");
    expect(etaText("2030-01-15", "bn")).toBe("15 জানুয়ারি, 2030");
  });
  it("today in Dhaka", () => {
    expect(dhakaToday(new Date("2026-12-21T18:00:00Z"))).toBe("2026-12-22");
  });
});

describe("earlierParcel: a cancelled parcel the courier may still hold", () => {
  const f = (extra: object) =>
    ({ id: "ful_1", canceled_at: "2026-12-05", ...extra }) as Fulfillment;
  const booked = (status: string) => ({
    metadata: { courier_booking: { courier: "pathao", tracking_number: "T1", status } },
  });
  it.each([
    [
      "an attempt without an answer",
      f({ metadata: { courier_booking_pending: { reference: "42" } } }),
      "42",
    ],
    ["an open booking", f(booked("packed")), "T1"],
    ["cancelled at the courier too", f(booked("cancelled")), null],
    ["came back or is lost", f({ ...booked("returning"), shipped_at: "2026-12-04" }), null],
    ["never sent anywhere", f({ metadata: null }), null],
    ["not cancelled here", f({ ...booked("packed"), canceled_at: null }), null],
  ])("%s", (_name, one, expected) => {
    expect(earlierParcel([one])).toBe(expected);
  });
});

describe("query keys of our cards on the order page (issue 2090)", () => {
  it("Medusa's own order buttons make our cards load again; another order's page does not", () => {
    const qc = new QueryClient();
    const key = orderCardKey("order_1", "helper");
    const stale = () => qc.getQueryState(key)?.isInvalidated;
    // Medusa's dashboard does not export its keys, so these are copied: an upgrade that changes
    // them fails e2e/admin/tests/changes/order-cards.spec.ts, not this test.
    // What the dashboard refreshes: parcels all of "orders"; payments, edits, returns, claims and
    // exchanges every order's details; a cancelled order its own.
    for (const refreshed of [["orders"], ["orders", "detail"], ["orders", "detail", "order_1"]]) {
      qc.setQueryData(key, {});
      expect(stale()).toBe(false);
      void qc.invalidateQueries({ queryKey: refreshed });
      expect(stale()).toBe(true);
    }
    qc.setQueryData(key, {});
    void qc.invalidateQueries({ queryKey: ["orders", "detail", "order_2"] });
    expect(stale()).toBe(false);
    qc.clear();
  });
});
