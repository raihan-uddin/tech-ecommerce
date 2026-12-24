import type { BusinessSetting } from "../../invoice/data";
import { newPdf } from "../../invoice/pdf";
import { COD_PROVIDER } from "../../seed-store";
import { labelsUrl, MAX_LABEL_ORDERS as SCREEN_MAX } from "../../../admin/lib/parcel-label";
import { MAX_LABEL_ORDERS } from "../../../api/admin/parcel-labels/route";
import { clip, labelsOf, MAX_TEXT, type LabelOrder } from "../data";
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
      tracking_number: null,
      code: "42",
    });
    expect(labelsOf(order([parcel("ful_1", "2026-12-04")]), business, "bn")[0]!.sender.name).toBe(
      "উদাহরণ শপ",
    );
  });

  describe("the cash to collect: a number only when it is certain", () => {
    const one = parcel("ful_1", "2026-12-04");
    const two = parcel("ful_2", "2026-12-05");
    const booked = (f: object, status = "in_transit", booked_at = "2026-12-06T10:00:00Z") => ({
      ...f,
      shipped_at: booked_at,
      metadata: {
        courier_booking: {
          courier: "pathao",
          consignment_id: "C1",
          tracking_number: "T1",
          status,
          booked_at,
        },
      },
    });
    const byHand = (f: object) => ({ ...f, shipped_at: "2026-12-06", metadata: null });
    const delivered = (f: object) => ({ ...f, delivered_at: "2026-12-08" });
    const pending = (f: object) => ({
      ...f,
      metadata: { courier_booking_pending: { courier: "pathao", reference: "42", at: "" } },
    });
    const cancelled = (f: object) => ({ ...f, canceled_at: "2026-12-06" });
    const paid = { ...cod, captured_at: "2026-12-04" };
    const advance = { ...cod, captures: [{ amount: 5000 }] };
    const DUE = cod.amount;
    const check = null; // "Check with the office"

    it.each<[string, LabelOrder, (number | null)[]]>([
      // One parcel.
      ["one parcel", order([one]), [DUE]],
      ["one parcel, reprinted after shipping by hand", order([byHand(one)]), [DUE]],
      ["one parcel, reprinted after booking", order([booked(one)]), [DUE]],
      ["one parcel whose booking got no answer", order([pending(one)]), [DUE]],
      ["one parcel, delivered, cash not recorded", order([delivered(byHand(one))]), [check]],
      ["one parcel, delivered by API", order([booked(one, "delivered")]), [check]],
      // Two parcels, none or some of them on their way.
      ["two packed, none has left", order([one, two]), [check, check]],
      ["parcel 1 shipped by hand", order([byHand(one), two]), [check, check]],
      ["both shipped by hand", order([byHand(one), byHand(two)]), [check, check]],
      ["parcel 1 delivered by hand", order([delivered(byHand(one)), two]), [check, check]],
      ["parcel 1 booked: it collects it all", order([booked(one), two]), [DUE, 0]],
      ["parcel 2 booked first", order([one, booked(two)]), [0, DUE]],
      [
        "both booked, reprinted: the first booked collects",
        order([booked(one, "packed", "2026-12-07T10:00:00Z"), booked(two)]),
        [0, DUE],
      ],
      ["parcel 1 delivered by API", order([booked(one, "delivered"), two]), [check, 0]],
      ["parcel 1 booking without an answer", order([pending(one), two]), [check, check]],
      // Parcel 1 will not collect after all.
      ["parcel 1 cancelled at the courier", order([booked(one, "cancelled"), two]), [check, check]],
      ["parcel 1 on its way back", order([booked(one, "returning"), two]), [check, check]],
      ["parcel 1 returned", order([booked(one, "returned"), two]), [check, check]],
      ["parcel 1 cancelled before it left", order([cancelled(one), two]), [DUE]],
      ["parcel 1 cancelled, courier unclear", order([cancelled(pending(one)), two]), [check]],
      ["parcel 1 cancelled, still booked", order([cancelled(booked(one)), two]), [check]],
      // Money.
      ["cash recorded", order([byHand(one), two], [paid]), [0, 0]],
      ["paid online", order([one], [{ ...paid, provider_id: "pp_online" }]), [0]],
      ["an advance recorded", order([one], [advance], DUE - 5000), [DUE - 5000]],
      ["an advance after booking", order([booked(one)], [advance], DUE - 5000), [check]],
      ["overpaid", order([one], [paid], -500), [0]],
      [
        "paid, a part given back: the balance is even",
        order([one], [{ ...paid, refunds: [{ amount: 500 }] }], 0),
        [0],
      ],
      [
        "everything paid was given back",
        order([one], [{ ...paid, refunds: [{ amount: DUE }] }], 0),
        [check],
      ],
      [
        "an advance given back",
        order([one], [{ ...advance, refunds: [{ amount: 1000 }] }], DUE - 5000),
        [check],
      ],
      ["the order was edited or partly returned", order([one], [cod], DUE - 1000), [check]],
      ["the COD payment was cancelled", order([one], [{ ...cod, canceled_at: "x" }], DUE), [check]],
      ["the balance was not read", { ...order([one]), summary: null }, [check]],
    ])("%s", (_name, o, amounts) => {
      expect(labelsOf(o, business, "en").map((l) => l.cod_amount)).toEqual(amounts);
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
