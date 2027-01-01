import type { BusinessSetting } from "../../invoice/data";
import { uncollectedCod } from "../../courier-api/booking";
import { newPdf } from "../../invoice/pdf";
import { COD_PROVIDER } from "../../seed-store";
import { labelsUrl, MAX_LABEL_ORDERS as SCREEN_MAX } from "../../../admin/lib/parcel-label";
import { MAX_LABEL_ORDERS } from "../../../api/admin/parcel-labels/route";
import { clip, labelsOf, MAX_TEXT, parcelsToPrint, type LabelOrder } from "../data";
import { drawLabel, LABEL_SIZES, pageCount, renderLabels, sheet } from "../pdf";

// Test data only: an example shop and a made-up recipient.
const business: BusinessSetting = {
  trading_name: { en: "Example Shop", bn: "উদাহরণ শপ" },
  hotline: "01700000000",
  address: { en: { shop: "Shop 1", street: "1 Example Road", city: "Dhaka" } },
};

const cod = { amount: 25060, provider_id: COD_PROVIDER, captured_at: null, canceled_at: null };
const parcel = (id: string, at: string, more: object = {}) => ({
  id,
  created_at: at,
  location_id: "sloc_a",
  metadata: null,
  ...more,
});
/** `balance`: what the order still owes; by default it agrees with the open payments. */
const order = (
  fulfillments: object[],
  payments: object[] = [cod],
  balance = payments.reduce(
    (sum: number, p) => sum + ((p as typeof cod).captured_at ? 0 : (p as typeof cod).amount),
    0,
  ),
): LabelOrder =>
  ({
    id: "order_1",
    display_id: 42,
    shipping_address: {
      first_name: "রহিম",
      last_name: "উদ্দিন",
      phone: "+8801711111111",
      address_1: "বাসা 12, রোড 4",
      city: "Sylhet",
    },
    fulfillments,
    payment_collections: [{ payments }],
    summary: { pending_difference: balance },
  }) as LabelOrder;

const MM = 72 / 25.4;

describe("parcel label data (issue 495)", () => {
  it("an exchange: only the replacement is printed, not the parcel the customer has (issue 2090)", () => {
    const old = parcel("ful_1", "2026-12-04", { delivered_at: "2026-12-06" });
    const fresh = parcel("ful_2", "2026-12-08");
    const ids = (...parcels: object[]) => [...parcelsToPrint(order(parcels))];
    expect(ids(old, fresh)).toEqual(["ful_2"]);
    // Everything arrived, or the replacement's parcel was cancelled: as before.
    expect(ids(old, { ...fresh, delivered_at: "2026-12-10" })).toEqual(["ful_1", "ful_2"]);
    expect(ids(old, { ...fresh, canceled_at: "2026-12-09" })).toEqual(["ful_1"]);
  });

  it("has the sender from settings, the recipient, order number, parcel count and COD", () => {
    const [label] = labelsOf(order([parcel("ful_1", "2026-12-04")]), business, "en");
    expect(label).toEqual({
      fulfillment_id: "ful_1",
      sender: {
        name: "Example Shop",
        phone: "01700000000",
        address: "Shop 1, 1 Example Road, Dhaka",
      },
      recipient: {
        name: "রহিম উদ্দিন",
        phone: "01711111111",
        address: "বাসা 12, রোড 4, Sylhet",
        district: "Sylhet",
      },
      order_number: 42,
      reference: "42",
      parcel: { n: 1, count: 1 },
      cod_amount: 25060,
      courier: null,
      own_delivery: false,
      tracking_number: null,
      code: "42",
    });
    expect(labelsOf(order([parcel("ful_1", "2026-12-04")]), business, "bn")[0]!.sender.name).toBe(
      "উদাহরণ শপ",
    );
  });

  it("own delivery (issue 483): says so, and never who carries it", () => {
    const own = {
      ...parcel("ful_1", "2026-12-04"),
      shipped_at: "2026-12-06",
      metadata: {
        courier: "own_delivery",
        carried_by: "Test Carrier",
        // Cancelled at the courier before: its name and number are not printed.
        courier_booking: {
          courier: "pathao",
          consignment_id: "C1",
          tracking_number: "T1",
          status: "cancelled",
        },
      },
    };
    const [label] = labelsOf(order([own]), business, "bn");
    expect(label).toMatchObject({
      courier: null,
      own_delivery: true,
      tracking_number: null,
      code: "42",
    });
    expect(JSON.stringify(label)).not.toContain("Test Carrier");
    // Our own people have the cash: it is not uncollected, and the next parcel collects nothing.
    const sent = { ...own, metadata: { ...own.metadata, cod_amount: cod.amount } };
    const both = order([sent, parcel("ful_2", "2026-12-05")]);
    expect(uncollectedCod(order([sent]))).toBe(0);
    expect(labelsOf(both, business, "en").map((l) => l.cod_amount)).toEqual([cod.amount, 0]);
  });

  describe("the cash to collect: one parcel has it all, a number only when it is certain", () => {
    const one = parcel("ful_1", "2026-12-04");
    const two = parcel("ful_2", "2026-12-05");
    const three = parcel("ful_3", "2026-12-06");
    /** Left the shop by hand; `cod_amount` is what was saved then (none before #495). */
    const sent = (f: object, cod_amount?: number) => ({
      ...f,
      shipped_at: "2026-12-06",
      metadata: { courier: "Pathao", ...(cod_amount !== undefined && { cod_amount }) },
    });
    const booked = (f: object, cod_amount: number, status = "in_transit") => ({
      ...f,
      shipped_at: "2026-12-06",
      metadata: {
        cod_amount,
        courier_booking: { courier: "pathao", consignment_id: "C1", tracking_number: "T1", status },
      },
    });
    /** The booking was cancelled at the courier before the parcel left: it is still in the shop. */
    const backInShop = (f: object, cod_amount: number) => ({
      ...booked(f, cod_amount, "cancelled"),
      shipped_at: null,
    });
    const test = (f: object, cod_amount: number) => {
      const b = booked(f, cod_amount);
      b.metadata.courier_booking = { ...b.metadata.courier_booking, sandbox: true } as never;
      return b;
    };
    const pending = (f: object) => ({
      ...f,
      metadata: { courier_booking_pending: { courier: "pathao", reference: "42", at: "" } },
    });
    const delivered = (f: object) => ({ ...f, delivered_at: "2026-12-08" });
    /** Handed over without being marked shipped; `cod_amount` as saved then (none before #1890). */
    const given = (f: object, cod_amount?: number) =>
      delivered({ ...sent(f, cod_amount), shipped_at: null });
    // Before it left: Medusa refuses it for a parcel that was sent.
    const cancelled = (f: object) => ({ ...f, shipped_at: null, canceled_at: "2026-12-06" });
    const didNotArrive = (f: object) => ({ ...f, canceled_at: "2026-12-06" });
    const paid = { ...cod, captured_at: "2026-12-04" };
    const advance = { ...cod, captures: [{ amount: 5000 }] };
    const DUE = cod.amount;
    const REST = DUE - 5000;
    /** A parcel Medusa packed without delivery (a service, a licence). */
    const handed = (f: object) => ({ ...f, requires_shipping: false });
    /** The order's lines: `[units, packed, delivered to the customer]`. */
    const lines = (o: LabelOrder, ...of: [number, number, boolean][]): LabelOrder => ({
      ...o,
      items: of.map(([quantity, fulfilled_quantity, requires_shipping], i) => ({
        id: `item_${i}`,
        unit_price: 1,
        quantity,
        requires_shipping,
        detail: { fulfilled_quantity },
      })),
    });
    const brought = delivered(sent(one, DUE));
    const again = [{ ...paid, captures: [{ amount: DUE, created_at: "2026-12-09" }] }, cod];
    const check = null; // "Check with the office"

    it.each<[string, LabelOrder, (number | null)[]]>([
      ["one parcel", order([one]), [DUE]],
      ["one parcel, printed again after it left", order([sent(one, DUE)]), [DUE]],
      ["one parcel without an answer from the courier", order([pending(one)]), [DUE]],
      ["one parcel, delivered, cash not recorded", order([delivered(sent(one, DUE))]), [check]],

      // Several parcels: the first one packed, whichever is printed or leaves first.
      ["two packed", order([one, two]), [DUE, 0]],
      ["two packed, listed the other way round", order([two, one]), [DUE, 0]],
      ["the first one left", order([sent(one, DUE), two]), [DUE, 0]],
      ["the second one left first", order([one, sent(two, 0)]), [DUE, 0]],
      ["both left by hand", order([sent(one, DUE), sent(two, 0)]), [DUE, 0]],
      ["both booked by API", order([booked(one, DUE), booked(two, 0)]), [DUE, 0]],
      ["the first one delivered", order([delivered(sent(one, DUE)), sent(two, 0)]), [check, 0]],

      // The parcel with the cash drops out.
      ["the first cancelled before the second left", order([cancelled(one), two]), [DUE]],
      [
        "the first cancelled after the second left with 0",
        order([cancelled(one), sent(two, 0)]),
        [0],
      ],
      [
        "the same, and a third one is packed",
        order([cancelled(one), sent(two, 0), three]),
        [0, DUE],
      ],
      ["the second cancelled", order([one, cancelled(two)]), [DUE]],

      // Delivered without being marked shipped (#1890).
      ["the second given with 0", order([one, given(two, 0)]), [DUE, 0]],
      [
        "the same, the first cancelled and packed again",
        order([cancelled(one), given(two, 0), three]),
        [0, DUE],
      ],
      [
        "the first given with the cash",
        order([given(one, DUE), two], [{ ...cod, payment_session: null }]),
        [check, 0],
      ],
      ["the first given, nothing saved", order([given(one), two]), [check, check]],
      [
        "the first cancelled at the courier",
        order([booked(one, DUE, "cancelled"), two]),
        [DUE, check],
      ],
      // Issue 1925: the old amount of a cancelled booking is not asked for a second time.
      ["cancelled before it left, alone", order([backInShop(one, DUE)]), [DUE]],
      ["the same, the other has the cash", order([backInShop(one, DUE), sent(two, DUE)]), [0, DUE]],
      ["the same, the other left with 0", order([backInShop(one, DUE), sent(two, 0)]), [DUE, 0]],
      ["the same, the other is packed", order([backInShop(one, DUE), two]), [DUE, 0]],
      ["the second one's booking cancelled", order([one, backInShop(two, 0)]), [DUE, 0]],
      [
        "the same, the first lost, a third packed",
        order([didNotArrive(sent(one, DUE)), backInShop(two, 0), three]),
        [DUE, 0],
      ],
      [
        "the same, the first cancelled",
        order([cancelled(one), backInShop(two, 0), three]),
        [DUE, 0],
      ],
      [
        "the same, but booked again without an answer first",
        order([
          cancelled({
            ...backInShop(one, 0),
            metadata: { ...backInShop(one, 0).metadata, ...pending(one).metadata },
          }),
          two,
        ]),
        [check],
      ],
      ["cancelled at the courier, then here", order([cancelled(backInShop(one, DUE)), two]), [DUE]],
      ["the first on its way back", order([booked(one, DUE, "returning"), two]), [DUE, check]],
      ["the first returned", order([booked(one, DUE, "returned"), two]), [DUE, check]],
      ["a parcel with 0 returned", order([one, booked(two, 0, "returned")]), [DUE, 0]],
      ["the first without an answer", order([pending(one), two]), [DUE, check]],
      ["cancelled, but maybe at the courier", order([cancelled(pending(one)), two]), [check]],
      ["cancelled here, still booked", order([cancelled(booked(one, DUE)), two]), [check]],
      ["came back or lost, packed again", order([didNotArrive(sent(one, DUE)), two]), [DUE]],
      ["the same, booked before", order([didNotArrive(booked(one, DUE)), two]), [DUE]],

      // Parcels that left before the amount was saved: never 0 when it is not known.
      ["one parcel, nothing saved", order([sent(one)]), [DUE]],
      ["two parcels, nothing saved", order([sent(one), sent(two)]), [check, check]],
      ["one left, nothing saved, one packed", order([sent(one), two]), [check, check]],

      // The cash goes with a parcel that is delivered; a part without delivery next to it never has it.
      [
        "handed over, the delivered one still to pack",
        lines(order([delivered(handed(one))]), [1, 1, false], [1, 0, true]),
        [0],
      ],
      [
        "handed over, the other delivered too",
        order([delivered(handed(one)), delivered(sent(two, DUE))]),
        [0, check],
      ],
      ["the delivered one packed first and left", order([sent(one, DUE), handed(two)]), [DUE, 0]],
      ["packed without delivery first", order([handed(one), two]), [0, DUE]],
      ["packed with delivery first", order([one, handed(two)]), [DUE, 0]],
      ["the first two without delivery", order([handed(one), handed(two), three]), [0, 0, DUE]],
      ["handed over, the other packed", order([delivered(handed(one)), two]), [0, DUE]],
      ["packed first and handed over later", order([one, delivered(handed(two))]), [DUE, 0]],
      ["the only one, handed over", order([delivered(handed(one))]), [check]],
      [
        "handed over, the other left with nothing saved",
        order([delivered(handed(one)), sent(two)]),
        [0, check],
      ],
      ["handed over, the other left", order([delivered(handed(one)), sent(two, DUE)]), [0, DUE]],
      ["delivery still to pack", lines(order([handed(one)]), [1, 1, false], [2, 1, true]), [0]],
      ["delivery all packed", lines(order([handed(one)]), [1, 1, false], [1, 1, true]), [0]],
      // Nothing to deliver by Medusa's flag: the first parcel in the order, as for any other order.
      ["no delivery in the order", lines(order([handed(one)]), [2, 1, false]), [DUE]],
      ["no delivery, two parcels", order([handed(one), handed(two)]), [DUE, 0]],
      ["no delivery, both left", order([sent(handed(one), DUE), sent(handed(two), 0)]), [DUE, 0]],
      ["no delivery, the first cancelled", order([cancelled(handed(one)), handed(two)]), [DUE]],
      ["no delivery, booked", order([booked(handed(one), DUE), handed(two)]), [DUE, 0]],
      ["the delivered one cancelled", order([handed(one), cancelled(two)]), [DUE]],
      [
        "the same, its products are to be packed again",
        lines(order([handed(one), cancelled(two)]), [1, 1, false], [1, 0, true]),
        [0],
      ],
      ["without delivery cancelled", order([cancelled(handed(one)), two]), [DUE]],
      ["the first delivered one cancelled", order([cancelled(one), handed(two), three]), [0, DUE]],
      [
        "the delivered one is coming back",
        order([handed(one), booked(two, DUE, "returning")]),
        [0, DUE],
      ],
      ["the delivered one without an answer", order([handed(one), pending(two)]), [0, DUE]],
      ["cancelled, maybe at the courier", order([handed(one), cancelled(pending(two))]), [0]],
      ["it left with the cash before this rule", order([sent(handed(one), DUE), two]), [DUE, 0]],
      ["it left, nothing saved", order([sent(handed(one)), two]), [check, check]],
      ["the delivered one left, nothing saved", order([handed(one), sent(two)]), [0, check]],
      ["the delivered one left with 0", order([handed(one), sent(two, 0)]), [0, 0]],
      ["cash recorded, one without delivery", order([handed(one), two], [paid]), [0, 0]],
      ["the order changed, one without", order([handed(one), two], [cod], DUE - 1), [check, check]],

      // The first parcel's cash is not recorded. What staff said about it was read, and then was not.
      [
        "the first delivered with the cash, one packed",
        order([delivered(sent(one, DUE)), two], [{ ...cod, payment_session: null }]),
        [check, 0],
      ],
      [
        "the same, not known what staff said",
        order([delivered(sent(one, DUE)), two]),
        [check, check],
      ],

      // Money: what is still open, never the full total.
      ["cash recorded", order([sent(one, DUE), sent(two, 0)], [paid]), [0, 0]],
      ["paid online", order([one], [{ ...paid, provider_id: "pp_online" }]), [0]],
      ["an advance recorded", order([one, two], [advance], REST), [REST, 0]],
      ["an advance after it left", order([sent(one, DUE)], [advance], REST), [check]],
      ["the same, nothing saved", order([sent(one)], [advance], REST), [check]],
      ["an advance before it left", order([sent(one, REST)], [advance], REST), [REST]],
      ["overpaid", order([one], [paid], -500), [0]],
      ["the order changed before it left", order([one, two], [cod], DUE - 1000), [check, check]],
      ["the order changed after it left", order([sent(one, DUE)], [cod], DUE - 1000), [check]],
      ["a part given back", order([one], [{ ...paid, refunds: [{ amount: 500 }] }], 0), [0]],
      [
        "everything given back",
        order([one], [{ ...paid, refunds: [{ amount: DUE }] }], 0),
        [check],
      ],
      [
        "an advance given back",
        order([one], [{ ...advance, refunds: [{ amount: 9 }] }], REST),
        [check],
      ],
      ["the COD payment was cancelled", order([one], [{ ...cod, canceled_at: "x" }], DUE), [check]],
      ["the balance was not read", { ...order([one]), summary: null }, [check]],
    ])("%s", (_name, o, amounts) => {
      expect(labelsOf(o, business, "en").map((l) => l.cod_amount)).toEqual(amounts);
    });

    it.each<[string, LabelOrder, number | null]>([
      [
        "the first cancelled after the second left with 0",
        order([cancelled(one), sent(two, 0)]),
        DUE,
      ],
      ["the same after an advance", order([cancelled(one), sent(two, 0)], [advance], REST), REST],
      [
        "a third parcel is packed: it takes the cash",
        order([cancelled(one), sent(two, 0), three]),
        0,
      ],
      ["the second was given with 0", order([cancelled(one), given(two, 0)]), DUE],
      ["the first was given with it", order([given(one, DUE), sent(two, 0)]), 0],
      ["the second was given, nothing saved", order([cancelled(one), given(two)]), null],
      ["the first is coming back", order([booked(one, DUE, "returning"), sent(two, 0)]), DUE],
      ["a test booking is no real parcel", order([test(one, DUE)]), DUE],
      ["a test booking, the other left with 0", order([test(one, DUE), sent(two, 0)]), DUE],
      ["a test booking, the cash is on a real one", order([test(one, 0), sent(two, DUE)]), 0],
      ["the first is on its way", order([sent(one, DUE), sent(two, 0)]), 0],
      ["its booking was cancelled, it is here", order([backInShop(one, DUE), sent(two, 0)]), 0],
      ["nothing is packed yet", order([]), 0],
      [
        "it is coming back, one without delivery was handed over",
        order([booked(one, DUE, "returned"), delivered(handed(two))]),
        DUE,
      ],
      [
        "it is coming back, one without delivery is here",
        order([booked(one, DUE, "returned"), handed(two)]),
        DUE,
      ],
      ["the delivered one left with 0 before this rule", order([handed(one), sent(two, 0)]), DUE],
      ["the same, handed over", order([delivered(handed(one)), sent(two, 0)]), DUE],
      ["the delivered one left with it", order([handed(one), sent(two, DUE)]), 0],
      ["the delivered one is packed", order([delivered(handed(one)), two]), 0],
      [
        "the delivered one is still to pack",
        lines(order([delivered(handed(one))]), [1, 1, false], [1, 0, true]),
        0,
      ],
      [
        "the parcel with the cash is lost, its products are still to pack",
        lines(order([didNotArrive(sent(one, DUE)), sent(two, 0)]), [1, 0, true]),
        0,
      ],
      ["no delivery in the order", order([handed(one)]), 0],
      ["no delivery, it left with less", order([sent(handed(one), 0)]), DUE],
      ["it left with the cash before this rule", order([sent(handed(one), DUE), sent(two, 0)]), 0],
      ["the cash was recorded meanwhile", order([cancelled(one), sent(two, 0)], [paid]), 0],
      ["a parcel left with nothing saved", order([cancelled(one), sent(two)]), null],
      ["maybe still at the courier", order([cancelled(pending(one)), sent(two, 0)]), null],
      ["the order changed", order([cancelled(one), sent(two, 0)], [cod], DUE - 1000), null],

      // The first parcel brought its cash and that is recorded; the same amount is due again (#2433).
      ["recorded, the next left with 0", order([brought, sent(two, 0)], again), DUE],
      ["the same, delivered", order([brought, delivered(sent(two, 0))], again), DUE],
      ["recorded, the next left with the cash", order([brought, sent(two, DUE)], again), 0],
      ["the same, delivered", order([brought, delivered(sent(two, DUE))], again), 0],
      ["recorded, the next is in the shop", order([brought, two], again), 0],
      ["recorded, a product to pack", lines(order([brought], again), [2, 1, true]), 0],
      [
        "the same, no delivery in the order",
        lines(order([handed(brought)], again), [2, 1, false]),
        0,
      ],
      [
        "recorded, all packed: the price went up",
        lines(order([brought], again), [1, 1, true]),
        DUE,
      ],
      [
        "recorded, the next comes back, a product to pack",
        lines(order([brought, booked(two, DUE, "returning")], again), [3, 2, true]),
        DUE,
      ],
      [
        "delivered with 0, the one with the cash is to be packed again",
        lines(order([cancelled(one), given(two, 0)]), [2, 1, true]),
        0,
      ],
      [
        "recorded, the next is on its way with a part of it, a product to pack",
        lines(order([brought, sent(two, REST)], again), [3, 2, true]),
        5000,
      ],
      [
        "recorded, one that left with 0 comes back, a product to pack",
        lines(order([brought, booked(two, 0, "returning")], again), [3, 2, true]),
        0,
      ],
      ["the first one's cash is not recorded", order([brought, sent(two, 0)]), 0],
    ])("cash on no parcel: %s", (_name, o, amount) => {
      expect(uncollectedCod(o)).toBe(amount);
    });

    it("the payment fee and written-off units are nothing to deliver", () => {
      const o = lines(order([handed(one)]), [1, 1, false], [1, 0, false], [1, 0, true]);
      o.items![1]!.metadata = { payment_fee: { code: "sslcommerz", percent: 2 } };
      o.items![2]!.detail = { fulfilled_quantity: 0, written_off_quantity: 1 };
      expect(labelsOf(o, business, "en")[0]!.cod_amount).toBe(DUE);
    });
  });

  it("shows the courier and tracking number when there are any, and puts them in the code", () => {
    const byApi = parcel("ful_1", "2026-12-04", {
      metadata: {
        courier: "Pathao",
        courier_booking: { courier: "pathao", consignment_id: "C1", tracking_number: "PT-123" },
      },
    });
    const byHand = parcel("ful_2", "2026-12-05", {
      metadata: { courier: "sundarban" },
      labels: [{ tracking_number: "SB 55" }],
    });
    const labels = labelsOf(order([byApi, byHand]), business, "en");
    expect(labels.map((l) => [l.courier, l.tracking_number, l.code, l.parcel])).toEqual([
      ["Pathao", "PT-123", "PT-123", { n: 1, count: 2 }],
      ["Sundarban Courier", "SB 55", "SB 55", { n: 2, count: 2 }],
    ]);
  });

  it("prints nothing of a booking that was cancelled before the parcel left (issue 1925)", () => {
    const at = "2026-12-05T05:00:00.000Z";
    const courier_booking = {
      courier: "pathao",
      consignment_id: "C1",
      tracking_number: "PT-123",
      status: "cancelled",
      status_at: at,
    };
    const waiting = parcel("ful_1", "2026-12-04", { metadata: { courier_booking } });
    expect(labelsOf(order([waiting]), business, "en")[0]).toMatchObject({
      courier: null,
      tracking_number: null,
      code: "42",
    });
    const byHand = parcel("ful_1", "2026-12-04", {
      shipped_at: "2026-12-06T05:00:00.000Z",
      metadata: { courier: "sundarban", courier_booking },
      labels: [{ tracking_number: "SB 55" }],
    });
    expect(labelsOf(order([byHand]), business, "en")[0]).toMatchObject({
      courier: "Sundarban Courier",
      tracking_number: "SB 55",
      code: "SB 55",
    });
  });

  it("never prints the number of a test booking", () => {
    const test = { courier: "redx", consignment_id: "C1", tracking_number: "T1", sandbox: true };
    const o = order([parcel("ful_1", "2026-12-04", { metadata: { courier_booking: test } })]);
    expect(labelsOf(o, business, "en")[0]).toMatchObject({ tracking_number: null, code: "42" });
  });

  it("leaves out cancelled parcels and parcels the staff member may not print", () => {
    const o = order([
      parcel("ful_1", "2026-12-04"),
      parcel("ful_2", "2026-12-05", { location_id: "sloc_b" }),
      parcel("ful_3", "2026-12-06", { canceled_at: "2026-12-06" }),
    ]);
    const mine = labelsOf(o, business, "en", (id) => id === "sloc_b");
    expect(mine.map((l) => [l.fulfillment_id, l.parcel])).toEqual([["ful_2", { n: 2, count: 2 }]]);
  });

  it("drops characters that print nothing, but keeps the joiners Bangla needs", () => {
    const hidden =
      "\u200b\u200c\u200d\u200e\u200f\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069";
    expect(clip(`Road${hidden} 1${hidden}2`, 40)).toBe("Road 12");
    expect(clip(hidden, 40)).toBe("");
    // "র‍্যাব" (ZWJ) and "উদ্‌যাপন" (ZWNJ) are other words without the joiner.
    for (const word of [
      "\u09b0\u200d\u09cd\u09af\u09be\u09ac",
      "\u0989\u09a6\u09cd\u200c\u09af\u09be\u09aa\u09a8",
    ]) {
      expect(clip(word, 40)).toBe(word);
      expect(clip(`\u202e\u200d${word}\u200c \u200b1`, 40)).toBe(`${word} 1`);
    }
  });

  it("clips text to one line of a bounded length", () => {
    expect(clip("  a\r\nb\tc\u0000d ", 20)).toBe("a b c d");
    expect(clip("x".repeat(30), 10)).toBe(`${"x".repeat(9)}…`);
    expect(clip(null, 10)).toBe("");
    const long = order([parcel("ful_1", "2026-12-04")]);
    long.shipping_address!.address_1 = "রোড ".repeat(200);
    expect([...labelsOf(long, business, "en")[0]!.recipient.address]).toHaveLength(
      MAX_TEXT.address,
    );
  });
});

describe("parcel label layout (issue 495)", () => {
  it("is one 100 × 150 mm label a page, or four quarters of an A4 sheet", () => {
    const thermal = sheet("100x150");
    expect(thermal.page.map((v) => Math.round(v / MM))).toEqual([100, 150]);
    expect(thermal.slots).toEqual([{ x: 0, y: 0, w: thermal.page[0], h: thermal.page[1] }]);
    const a4 = sheet("a4");
    expect(a4.page.map((v) => Math.round(v / MM))).toEqual([210, 297]);
    expect(a4.slots).toHaveLength(4);
    for (const s of a4.slots) {
      expect(s.x + s.w).toBeLessThanOrEqual(a4.page[0]);
      expect(s.y + s.h).toBeLessThanOrEqual(a4.page[1]);
    }
    expect(new Set(a4.slots.map((s) => `${s.x},${s.y}`)).size).toBe(4);
    expect([pageCount(5, "100x150"), pageCount(4, "a4"), pageCount(5, "a4")]).toEqual([5, 1, 2]);
  });

  it("keeps the longest sender, name and address above the fixed part, on both sizes", () => {
    const o = order([
      parcel("ful_1", "2026-12-04", {
        metadata: { courier: "Courier name typed by hand ".repeat(5) },
        labels: [{ tracking_number: "W".repeat(80) }],
      }),
    ]);
    o.shipping_address = {
      first_name: "নামনামনাম ".repeat(20),
      phone: "01711111111",
      address_1: "বাসা 12, রোড 4, ব্লক সি ".repeat(40),
      address_2: "W".repeat(300), // no spaces to wrap at
      city: "Brahmanbaria Sadar Upazila",
    };
    const wordy: BusinessSetting = {
      trading_name: { en: "Example Shop ".repeat(20) },
      hotline: "01700000000",
      address: { en: { street: "1 Example Road ".repeat(30), city: "Dhaka" } },
    };
    const [label] = labelsOf(o, wordy, "en");
    for (const size of LABEL_SIZES) {
      const { doc } = newPdf("en", "test");
      const { page, slots } = sheet(size);
      doc.addPage({ size: page, margin: 0 });
      for (const slot of slots) {
        const { textBottom, fixedTop, detailsBottom, codTop } = drawLabel(doc, label!, slot, "en");
        console.log(
          size,
          textBottom - slot.y,
          fixedTop - slot.y,
          detailsBottom - slot.y,
          codTop - slot.y,
        );
        expect(textBottom).toBeLessThan(fixedTop);
        expect(detailsBottom).toBeLessThan(codTop);
        expect(fixedTop).toBeGreaterThan(slot.y);
      }
      doc.end();
    }
  });

  it.each([
    ["en", "Check with the office", "Collect no cash"],
    ["bn", "অফিসে জেনে নিন", "কোনো ক্যাশ নিতে হবে না"],
  ] as const)("says to check with the office, without a number (%s)", (locale, unsure, nothing) => {
    const texts = (cod_amount: number | null) => {
      const { doc } = newPdf(locale, "test");
      const { page, slots } = sheet("100x150");
      doc.addPage({ size: page, margin: 0 });
      const [label] = labelsOf(order([parcel("ful_1", "2026-12-04")]), business, locale);
      const drawn: string[] = [];
      const text = doc.text.bind(doc) as (...args: unknown[]) => typeof doc;
      doc.text = ((...args: unknown[]) => {
        drawn.push(String(args[0]));
        return text(...args);
      }) as typeof doc.text;
      drawLabel(doc, { ...label!, cod_amount }, slots[0]!, locale);
      doc.end();
      return drawn.join("").replace(/\s+/g, " ");
    };
    expect(texts(null)).toContain(unsure);
    expect(texts(null)).not.toContain(nothing);
    expect(texts(null)).not.toContain("৳");
    expect(texts(0)).toContain(nothing);
    expect(texts(25060)).toMatch(/25,060/);
    expect(texts(25060)).not.toContain(unsure);
  });

  it.each(["en", "bn"] as const)(
    "warns about an unsettled online payment instead of an amount, inside the box (%s)",
    (locale) => {
      const [label] = labelsOf(order([parcel("ful_1", "2026-12-04")]), business, locale);
      for (const size of LABEL_SIZES) {
        const { doc } = newPdf(locale, "test");
        const { page, slots } = sheet(size);
        doc.addPage({ size: page, margin: 0 });
        const { codTop } = drawLabel(doc, { ...label!, unsettled: 1234567.5 }, slots[0]!, locale);
        // The warning is the last thing written; the box is 46 pt high.
        expect(doc.y).toBeGreaterThan(codTop);
        expect(doc.y).toBeLessThanOrEqual(codTop + 46);
        doc.end();
      }
    },
  );

  it("renders a PDF with the right number of pages in both languages", async () => {
    const labels = Array.from({ length: 5 }, () =>
      labelsOf(order([parcel("ful_1", "2026-12-04")]), business, "bn"),
    ).flat();
    for (const locale of ["en", "bn"] as const) {
      for (const size of LABEL_SIZES) {
        const pdf = await renderLabels(labels, size, locale);
        expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
        expect(pdf.toString("latin1").match(/\/Type \/Page\b/g)).toHaveLength(
          pageCount(labels.length, size),
        );
      }
    }
  });

  it("the screen offers a link for 1 to the server's limit of orders", () => {
    expect(SCREEN_MAX).toBe(MAX_LABEL_ORDERS);
    expect(labelsUrl([], "a4", "en")).toBeNull();
    expect(labelsUrl(["order_1", "order_2"], "a4", "bn")).toBe(
      "/admin/parcel-labels?size=a4&locale=bn&order_ids=order_1,order_2",
    );
    const many = Array.from({ length: MAX_LABEL_ORDERS + 1 }, (_, i) => `order_${i}`);
    expect(labelsUrl(many, "100x150", "en")).toBeNull();
  });
});
