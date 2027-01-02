import {
  CSV_HEADER,
  dhakaDay,
  limitRange,
  matchesFilters,
  queueCsv,
  refundedBeforeSending,
  inTab,
  tabCounts,
  toRow,
  type QueueOrder,
} from "../order-queue";

const codes = new Map([
  ["so_dhaka", "delivery-dhaka"],
  ["so_outside", "delivery-outside-dhaka"],
  ["so_pickup", "store-pickup"],
]);

const order = (over: Partial<QueueOrder> = {}): QueueOrder => ({
  id: "order_1",
  display_id: 7,
  created_at: "2026-12-04T06:00:00.000Z",
  status: "pending",
  payment_status: "authorized",
  fulfillment_status: "not_fulfilled",
  metadata: null,
  total: 10060,
  items: [
    { id: "item_1", title: "Default", product_title: "IP camera", quantity: 2 },
    { id: "item_2", title: "Cable", quantity: 1, detail: { fulfilled_quantity: 0 } },
  ],
  shipping_address: {
    first_name: "Test",
    last_name: "Shopper",
    phone: "01700000000",
    address_1: "Road 1",
    city: "Dhaka",
    province: "Dhaka",
  },
  shipping_methods: [{ shipping_option_id: "so_dhaka" }],
  payment_collections: [{ payment_sessions: [{ provider_id: "pp_system_default" }] }],
  ...over,
});

describe("order queue rows (#342)", () => {
  it("missing products are marked until it is solved; not on a cancelled order (issue 2169)", () => {
    const stock_short = [{ title: "Camera", short: 1 }];
    const marked = (over: Partial<QueueOrder>) => toRow(order(over), codes).stock_short;
    expect(marked({})).toBe(false);
    expect(marked({ metadata: { stock_short: [] } })).toBe(false);
    expect(marked({ metadata: { stock_short } })).toBe(true);
    expect(marked({ metadata: { stock_short, stock_short_solved: { at: "x", by: null } } })).toBe(
      false,
    );
    expect(marked({ metadata: { stock_short }, status: "canceled" })).toBe(false);
    // Its reserved pieces went to another order.
    expect(toRow(order(), codes, new Set(["item_2"])).stock_short).toBe(true);
    expect(toRow(order(), codes, new Set(["item_9"])).stock_short).toBe(false);
    // Staff let it use the pieces of another one.
    const allowed = order({ metadata: { use_reserved_pieces: { at: "x", by: "user_1" } } });
    expect(toRow(allowed, codes, new Set(["item_2"])).stock_short).toBe(false);
  });

  it("a new COD order inside Dhaka: not called, everything still to pack", () => {
    expect(toRow(order(), codes)).toMatchObject({
      display_id: 7,
      customer: "Test Shopper",
      district: "Dhaka",
      payment: "cod",
      paid: false,
      cod_call: null,
      delivery: "inside_dhaka",
      status: "new",
      items: [
        { title: "IP camera", quantity: 2 },
        { title: "Cable", quantity: 1 },
      ],
      to_pack: [
        { id: "item_1", quantity: 2 },
        { id: "item_2", quantity: 1 },
      ],
    });
  });

  it("never lists or packs the online-payment fee line (issue 494)", () => {
    const fee = {
      id: "item_fee",
      title: "Payment fee",
      quantity: 1,
      metadata: { payment_fee: { code: "bkash", percent: 2 } },
    };
    const row = toRow(order({ items: [...order().items!, fee] }), codes);
    expect(row.items.map((i) => i.title)).toEqual(["IP camera", "Cable"]);
    expect(row.to_pack.map((i) => i.id)).toEqual(["item_1", "item_2"]);
  });

  it("the latest COD call counts; a showroom order has no call state", () => {
    const calls = { cod_call: [{ outcome: "no_answer" }, { outcome: "confirmed" }] };
    expect(toRow(order({ metadata: calls }), codes).cod_call).toBe("confirmed");
    const showroom = order({
      metadata: calls,
      payment_collections: [{ payment_sessions: [{ provider_id: "pp_showroom_default" }] }],
      shipping_methods: [{ shipping_option_id: "so_pickup" }],
    });
    expect(toRow(showroom, codes)).toMatchObject({
      payment: "showroom",
      cod_call: null,
      delivery: "pickup",
      district: null,
      address: null,
    });
  });

  it("a shipped order shows its courier and tracking number and has nothing to pack", () => {
    const row = toRow(
      order({
        fulfillment_status: "shipped",
        payment_status: "captured",
        items: [{ id: "item_1", title: "Camera", quantity: 2, detail: { fulfilled_quantity: 2 } }],
        fulfillments: [
          { metadata: { courier: "pathao" }, labels: [{ tracking_number: "PA123" }] },
          { canceled_at: "2026-12-04", metadata: { courier: "redx" } },
        ],
      }),
      codes,
    );
    expect(row).toMatchObject({
      status: "shipped",
      paid: true,
      courier: "Pathao",
      tracking_number: "PA123",
      to_pack: [],
    });
  });

  it("only the lines not yet packed are offered", () => {
    const partly = order({
      items: [{ id: "item_1", title: "Camera", quantity: 3, detail: { fulfilled_quantity: 3 } }],
    });
    expect(toRow(partly, codes).to_pack).toEqual([]);
  });

  it("a cancelled parcel does not cancel the order: its lines are to pack again (issue 2086)", () => {
    const gone = { canceled_at: "2026-12-04", metadata: { courier: "redx" } };
    // The only parcel was cancelled: Medusa gives the lines back and says `canceled`.
    const again = toRow(order({ fulfillment_status: "canceled", fulfillments: [gone] }), codes);
    expect(again).toMatchObject({ status: "new", courier: null, tracking_number: null });
    expect(again.to_pack).toEqual([
      { id: "item_1", quantity: 2 },
      { id: "item_2", quantity: 1 },
    ]);
    expect(
      toRow(
        order({ payment_status: "captured", fulfillment_status: "canceled", fulfillments: [gone] }),
        codes,
      ),
    ).toMatchObject({ status: "paid", paid: true, to_pack: again.to_pack });

    // One of two parcels cancelled: the order is at the step of the other, the rest is to pack.
    const items = [
      { id: "item_1", title: "Camera", quantity: 2, detail: { fulfilled_quantity: 2 } },
      { id: "item_2", title: "Cable", quantity: 1, detail: { fulfilled_quantity: 0 } },
    ];
    for (const [fulfillment_status, status] of [
      ["partially_fulfilled", "packed"],
      ["partially_shipped", "shipped"],
      ["partially_delivered", "delivered"],
    ] as const) {
      expect(
        toRow(order({ items, fulfillment_status, fulfillments: [{}, gone] }), codes),
      ).toMatchObject({ status, to_pack: [{ id: "item_2", quantity: 1 }] });
    }
  });

  it("nothing is offered to pack on a cancelled order", () => {
    const cancelled = order({ status: "canceled", fulfillment_status: "canceled" });
    expect(toRow(cancelled, codes)).toMatchObject({ status: "cancelled", to_pack: [] });
    // Archived after its cancel: Medusa's status is `archived` then.
    const archived = order({ status: "archived", canceled_at: "2026-12-04T00:00:00Z" });
    expect(toRow(archived, codes)).toMatchObject({ status: "cancelled", to_pack: [] });
  });

  it("a parcel still to send shows on a row that is past New and Paid (issue 2090)", () => {
    const old = { id: "item_1", title: "Camera", quantity: 1, detail: { fulfilled_quantity: 1 } };
    const fresh = { id: "item_9", title: "Camera", quantity: 1, detail: { fulfilled_quantity: 0 } };
    const back = { returns: [{ status: "requested" }] };
    // A confirmed exchange or claim: Medusa adds the new product as a line of the order.
    expect(
      toRow(
        order({ items: [old, fresh], fulfillment_status: "partially_delivered", ...back }),
        codes,
      ),
    ).toMatchObject({ status: "returns", to_send: true, to_pack: [{ id: "item_9", quantity: 1 }] });
    // The old product is back, the new one has not left: no longer in Returns, still work.
    expect(
      toRow(
        order({
          items: [old, fresh],
          fulfillment_status: "partially_delivered",
          returns: [{ status: "received" }],
        }),
        codes,
      ),
    ).toMatchObject({ status: "delivered", to_send: true });
    // A plain return, or an exchange still being drafted: only packed lines, nothing to send.
    expect(
      toRow(order({ items: [old], fulfillment_status: "delivered", ...back }), codes),
    ).toMatchObject({ status: "returns", to_send: false, to_pack: [] });
    // New and Paid rows are to pack as a whole: no extra mark.
    expect(toRow(order(), codes).to_send).toBe(false);
    expect(toRow(order({ payment_status: "captured" }), codes)).toMatchObject({
      status: "paid",
      to_send: false,
    });
    // The rest after one of two parcels was cancelled.
    expect(
      toRow(order({ items: [old, fresh], fulfillment_status: "partially_fulfilled" }), codes),
    ).toMatchObject({ status: "packed", to_send: true });
    // Never on a cancelled order.
    expect(toRow(order({ items: [old, fresh], status: "canceled", ...back }), codes)).toMatchObject(
      { status: "cancelled", to_send: false, to_pack: [] },
    );
  });

  it("a parcel packed or on its way has a label, whatever the status (issue 2090)", () => {
    const done = { delivered_at: "2026-12-05" };
    const waiting = {};
    const gone = { canceled_at: "2026-12-04" };
    const at = (fulfillments: QueueOrder["fulfillments"], over: Partial<QueueOrder> = {}) =>
      toRow(order({ fulfillment_status: "partially_delivered", fulfillments, ...over }), codes);
    // The replacement of a delivered order is packed.
    expect(at([done, waiting])).toMatchObject({ status: "delivered", parcel_waiting: true });
    expect(at([done, gone]).parcel_waiting).toBe(false);
    expect(toRow(order(), codes).parcel_waiting).toBe(false);
    expect(at([waiting], { status: "canceled" }).parcel_waiting).toBe(false);
  });

  it("a packed replacement stays work until it is sent (issue 2090)", () => {
    const done = { shipped_at: "2026-12-04", delivered_at: "2026-12-05" };
    const packed = {};
    const sent = { shipped_at: "2026-12-06" };
    const items = [
      { id: "item_1", title: "Camera", quantity: 1, detail: { fulfilled_quantity: 1 } },
      { id: "item_9", title: "Camera", quantity: 1, detail: { fulfilled_quantity: 1 } },
    ];
    const at = (fulfillments: QueueOrder["fulfillments"], over: Partial<QueueOrder> = {}) =>
      toRow(
        order({ items, fulfillment_status: "partially_delivered", fulfillments, ...over }),
        codes,
      );
    expect(at([done, packed])).toMatchObject({ status: "delivered", to_send: true, to_pack: [] });
    expect(at([done, packed], { returns: [{ status: "requested" }] })).toMatchObject({
      status: "returns",
      to_send: true,
    });
    expect(at([done, sent])).toMatchObject({ to_send: false, parcel_waiting: true });
    // An order at Packed says it by its status; a cancelled one has nothing to send.
    expect(at([packed], { fulfillment_status: "fulfilled" })).toMatchObject({
      status: "packed",
      to_send: false,
    });
    expect(at([done, packed], { status: "canceled" }).to_send).toBe(false);
  });

  it("a replacement still to send shows its own courier, not the delivered original's", () => {
    const done = {
      shipped_at: "2026-12-04",
      delivered_at: "2026-12-05",
      metadata: { courier: "pathao" },
      labels: [{ tracking_number: "PA123" }],
    };
    const old = { id: "item_1", title: "Camera", quantity: 1, detail: { fulfilled_quantity: 1 } };
    const fresh = { id: "item_9", title: "Camera", quantity: 1, detail: { fulfilled_quantity: 0 } };
    const at = (fulfillments: QueueOrder["fulfillments"], items = [old]) =>
      toRow(order({ items, fulfillment_status: "partially_delivered", fulfillments }), codes);
    // Not packed yet: no courier yet, so the filter "none" finds it.
    const unpacked = at([done], [old, fresh]);
    expect(unpacked).toMatchObject({ to_send: true, courier: null, tracking_number: null });
    expect(matchesFilters(unpacked, { courier: "none" })).toBe(true);
    // Packed, no courier chosen yet.
    expect(at([done, {}])).toMatchObject({ to_send: true, courier: null, tracking_number: null });
    // Booked with another courier: that one, also once it is on its way.
    const booked = { metadata: { courier: "redx" }, labels: [{ tracking_number: "RX9" }] };
    expect(at([done, booked])).toMatchObject({ courier: "RedX", tracking_number: "RX9" });
    expect(at([done, { ...booked, shipped_at: "2026-12-06" }])).toMatchObject({
      to_send: false,
      courier: "RedX",
      tracking_number: "RX9",
    });
    // Everything delivered: the courier it went with.
    expect(at([done])).toMatchObject({ courier: "Pathao", tracking_number: "PA123" });
  });

  it("a claimed product whose parcel did not arrive is not to send again, only the new one", () => {
    // Marked "not arrived": Medusa takes the parcel back, and the claim wrote the old unit off.
    const items = [
      {
        id: "item_1",
        title: "Camera",
        quantity: 1,
        detail: { fulfilled_quantity: 0, written_off_quantity: 1 },
      },
      { id: "item_9", title: "Camera", quantity: 1, detail: { fulfilled_quantity: 0 } },
    ];
    const claimed = order({ items, returns: [{ status: "requested" }] });
    expect(toRow(claimed, codes)).toMatchObject({
      to_send: true,
      to_pack: [{ id: "item_9", quantity: 1 }],
    });
  });

  it("the tab Parcel to send has the marked rows of every status (issue 2090)", () => {
    const items = [
      { id: "item_1", title: "Camera", quantity: 1, detail: { fulfilled_quantity: 1 } },
      { id: "item_9", title: "Camera", quantity: 1, detail: { fulfilled_quantity: 0 } },
    ];
    const rows = [
      toRow(order(), codes),
      toRow(order({ items, fulfillment_status: "partially_delivered" }), codes),
      toRow(
        order({
          items,
          fulfillment_status: "partially_delivered",
          returns: [{ status: "requested" }],
        }),
        codes,
      ),
    ];
    expect(rows.map((r) => inTab(r, "to_send"))).toEqual([false, true, true]);
    expect(tabCounts(rows)).toMatchObject({ all: 3, new: 1, delivered: 1, returns: 1, to_send: 2 });
  });

  it("money back in full before anything was sent: nothing to pack (issue 2086)", () => {
    const gone = { canceled_at: "2026-12-04" };
    const refunded = order({
      payment_status: "refunded",
      fulfillment_status: "canceled",
      fulfillments: [gone],
    });
    expect(refundedBeforeSending(refunded)).toBe(true);
    expect(toRow(refunded, codes)).toMatchObject({ status: "paid", to_pack: [] });
    // Refunded and never packed at all.
    expect(toRow(order({ payment_status: "refunded" }), codes).to_pack).toEqual([]);
    // Medusa says the same when only a part of an advance went back.
    const part = order({ payment_status: "refunded", all_refunded: false });
    expect(refundedBeforeSending(part)).toBe(false);
    expect(toRow(part, codes).to_pack).toHaveLength(2);
    // A part refund: the rest of the order still goes out.
    const partly = order({ payment_status: "partially_refunded", fulfillment_status: "canceled" });
    expect(refundedBeforeSending(partly)).toBe(false);
    expect(toRow(partly, codes).to_pack).toHaveLength(2);
    // The replacement of an exchange or claim after a full refund of the old product: the order
    // has a delivered parcel, so the new line stays to pack.
    const replacement = order({
      payment_status: "refunded",
      fulfillment_status: "partially_delivered",
      returns: [{ status: "received" }],
      items: [
        { id: "item_1", title: "Camera", quantity: 1, detail: { fulfilled_quantity: 1 } },
        { id: "item_9", title: "Camera", quantity: 1, detail: { fulfilled_quantity: 0 } },
      ],
    });
    expect(refundedBeforeSending(replacement)).toBe(false);
    expect(toRow(replacement, codes)).toMatchObject({
      status: "delivered",
      to_pack: [{ id: "item_9", quantity: 1 }],
    });
    // A part of the order is already packed or on its way: the rest follows.
    for (const fulfillment_status of ["partially_fulfilled", "partially_shipped"]) {
      expect(refundedBeforeSending({ payment_status: "refunded", fulfillment_status })).toBe(false);
    }
  });
});

describe("order queue filters and counts (#342)", () => {
  const rows = [
    toRow(order(), codes),
    toRow(order({ id: "o2", metadata: { cod_call: [{ outcome: "confirmed" }] } }), codes),
    toRow(
      order({
        id: "o3",
        shipping_methods: [{ shipping_option_id: "so_outside" }],
        shipping_address: { city: "Cumilla" },
        fulfillment_status: "fulfilled",
      }),
      codes,
    ),
    toRow(
      order({
        id: "o4",
        status: "canceled",
        payment_collections: [{ payment_sessions: [{ provider_id: "pp_showroom_default" }] }],
        shipping_methods: [{ shipping_option_id: "so_pickup" }],
      }),
      codes,
    ),
  ];
  const ids = (f: Parameters<typeof matchesFilters>[1]) =>
    rows.filter((r) => matchesFilters(r, f)).map((r) => r.id);

  it("filters by payment, COD call result, delivery and district", () => {
    expect(ids({})).toEqual(["order_1", "o2", "o3", "o4"]);
    expect(ids({ payment: "showroom" })).toEqual(["o4"]);
    expect(ids({ cod_call: "none" })).toEqual(["order_1", "o3"]); // COD orders nobody phoned
    expect(ids({ cod_call: "confirmed" })).toEqual(["o2"]);
    expect(ids({ delivery: "outside_dhaka" })).toEqual(["o3"]);
    expect(ids({ delivery: "pickup" })).toEqual(["o4"]);
    expect(ids({ district: "Cumilla" })).toEqual(["o3"]);
    expect(ids({ payment: "cod", delivery: "inside_dhaka" })).toEqual(["order_1", "o2"]);
  });

  it('filters by courier; "none" is an order to deliver that has no courier yet', () => {
    const shipped = toRow(
      order({ id: "o5", fulfillments: [{ metadata: { courier: "pathao" } }] }),
      codes,
    );
    const typed = toRow(
      order({ id: "o6", fulfillments: [{ metadata: { courier: "Local Van" } }] }),
      codes,
    );
    const of = (courier: string) =>
      [...rows, shipped, typed].filter((r) => matchesFilters(r, { courier })).map((r) => r.id);
    // A courier is asked for by code or by name; one staff typed, as typed.
    expect(of("pathao")).toEqual(["o5"]);
    expect(of("Pathao")).toEqual(["o5"]);
    expect(of("Local Van")).toEqual(["o6"]);
    expect(of("redx")).toEqual([]);
    // The pickup order (o4) has no courier and never gets one.
    expect(of("none")).toEqual(["order_1", "o2", "o3"]);
  });

  it("paid and paid too much come from the balance when it was read (issue 2522)", () => {
    const money = (over: Partial<QueueOrder>) => {
      const row = toRow(order(over), codes);
      const cells = queueCsv([row]).split("\r\n")[1]!.split(",");
      return [
        row.paid,
        row.paid_too_much,
        cells.at(CSV_HEADER.indexOf("Paid") - CSV_HEADER.length),
      ];
    };
    expect(money({})).toEqual([false, 0, "no"]);
    expect(money({ payment_status: "captured" })).toEqual([true, 0, "yes"]);
    const refunded = { payment_status: "partially_refunded", paid: false, paid_too_much: 0 };
    expect(money(refunded)).toEqual([false, 0, "no"]);
    const over = { payment_status: "captured", paid: true, paid_too_much: 920 };
    expect(money(over)).toEqual([true, 920, "too much: 920"]);
  });

  it("counts one status per order", () => {
    expect(tabCounts(rows)).toEqual({
      all: 4,
      new: 2,
      paid: 0,
      packed: 1,
      shipped: 0,
      delivered: 0,
      cancelled: 1,
      returns: 0,
      // The packed one still has lines to pack.
      to_send: 1,
    });
  });

  it("date filters are whole days in Dhaka time", () => {
    expect(dhakaDay("2026-12-10")!.toISOString()).toBe("2026-12-09T18:00:00.000Z");
    expect(dhakaDay("2026-12-10", true)!.toISOString()).toBe("2026-12-10T18:00:00.000Z");
    expect(dhakaDay("10/12/2026")).toBeNull();
    expect(dhakaDay(undefined)).toBeNull();
  });

  it("without the export key the range is at most 31 days (security review M1)", () => {
    const now = new Date("2026-12-10T20:00:00Z"); // 11 Dec, 02:00 in Dhaka
    // No dates: the last 31 days, ending today in Dhaka.
    expect(limitRange({}, now)).toEqual({ from: "2026-11-11", to: "2026-12-11" });
    // A range inside the limit is kept.
    expect(limitRange({ from: "2026-12-01", to: "2026-12-05" }, now)).toEqual({
      from: "2026-12-01",
      to: "2026-12-05",
    });
    // Too wide: it keeps `to` and moves `from` forward.
    expect(limitRange({ from: "2020-01-01", to: "2026-12-05" }, now)).toEqual({
      from: "2026-11-05",
      to: "2026-12-05",
    });
    // Only `from`: 31 days from there, never past today.
    expect(limitRange({ from: "2026-01-01" }, now)).toEqual({
      from: "2026-01-01",
      to: "2026-01-31",
    });
    expect(limitRange({ from: "2026-12-05" }, now)).toEqual({
      from: "2026-12-05",
      to: "2026-12-11",
    });
    // Only `to`: the 31 days up to it.
    expect(limitRange({ to: "2026-03-31" }, now)).toEqual({ from: "2026-03-01", to: "2026-03-31" });
  });

  it("the CSV has one line per order and no cell a spreadsheet would run as a formula", () => {
    const risky = toRow(
      order({ shipping_address: { first_name: "=HYPERLINK(1)", address_1: 'A "quoted", road' } }),
      codes,
    );
    const lines = queueCsv([rows[0]!, risky]).replace("﻿", "").trimEnd().split("\r\n");
    expect(lines[0]).toBe(CSV_HEADER.join(","));
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain("7,2026-12-04 12:00,new,Test Shopper,01700000000,Dhaka");
    expect(lines[1]).toContain("2 x IP camera; 1 x Cable,10060,cod,no,,inside_dhaka");
    expect(lines[2]).toContain(",'=HYPERLINK(1),");
    expect(lines[2]).toContain('"A ""quoted"", road"');
  });
});
