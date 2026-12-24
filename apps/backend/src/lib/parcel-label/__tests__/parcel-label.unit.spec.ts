import type { BusinessSetting } from "../../invoice/data";
import { newPdf } from "../../invoice/pdf";
import { parcelFor } from "../../courier-api/booking";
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
const order = (fulfillments: object[], payments: object[] = [cod]): LabelOrder =>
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

  it("collects exactly what the courier booking sends: 0 when paid, and on later parcels", () => {
    const first = parcel("ful_1", "2026-12-04");
    const second = parcel("ful_2", "2026-12-05");
    const booked = {
      ...first,
      metadata: {
        courier_booking: { courier: "pathao", consignment_id: "C1", tracking_number: "T1" },
      },
    };
    const cases: [LabelOrder, number[]][] = [
      [order([first]), [25060]],
      [order([first], [{ ...cod, captured_at: "2026-12-04" }]), [0]], // cash already in
      [order([first], [{ ...cod, provider_id: "pp_online" }]), [0]], // paid online
      [order([second, booked]), [25060, 0]], // the first parcel booked collects it all
      [order([first, { ...second, canceled_at: "2026-12-05" }]), [25060]],
    ];
    for (const [o, amounts] of cases) {
      const labels = labelsOf(o, business, "en");
      expect(labels.map((l) => l.cod_amount)).toEqual(amounts);
      for (const l of labels) {
        const f = o.fulfillments!.find((x) => x.id === l.fulfillment_id)!;
        expect(l.cod_amount).toBe(parcelFor(o, f).cod_amount);
        expect(l.reference).toBe(parcelFor(o, f).reference);
      }
    }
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
