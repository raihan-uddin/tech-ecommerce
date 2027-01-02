import { isFailedAttempt } from "../delivery-status-emails";
import { contactLines, hasUnpacked } from "../order-emails";
import type { OrderEdit } from "../order-edit";
import {
  renderBackInStock,
  renderEmail,
  renderPasswordReset,
  renderReviewRequest,
  TEMPLATES,
  withStopLink,
  type OrderEmailData,
} from "../templates";

const base: OrderEmailData = {
  locale: "en",
  // Test values standing in for shop_settings `business`.
  track_url: "https://shop.example.com/track-order",
  store: {
    name: "Test Shop",
    url: "https://shop.example.test",
    hotline: "01900000000",
    address: "Shop 1, Test Road, Dhaka",
    hours: "Sat 10:00–20:00; Fri closed",
  },
  order: {
    id: "order_1",
    display_id: 1042,
    email: "shopper@example.test",
    customer_name: "Test Shopper",
    phone: "01700000000",
    fulfilment: "delivery",
    pickup_ready: false,
    payment: "cod",
    items: [{ title: "Hikvision DS-2CD1023G0E-I", quantity: 2, total: 125000 }],
    subtotal: 125000,
    shipping_total: 60,
    total: 125060,
    address: "Road 1, Dhaka",
  },
  shipment: {
    courier: "Pathao",
    tracking_number: "PA123",
    tracking_url: "https://merchant.pathao.com/tracking?consignment_id=PA123",
  },
  parcel: { n: 1, count: 1, cod_amount: 125060 },
  edit: {
    changes: [{ title: "Hikvision DS-2CD1023G0E-I", quantity: { before: 1, after: 2 } }],
    total_changed: true,
    to_pay: 125060,
    parcels: 0,
  },
};
const pickup: OrderEmailData = {
  ...base,
  order: {
    ...base.order,
    fulfilment: "pickup",
    payment: "showroom",
    shipping_total: 0,
    total: 125000,
    address: null,
  },
};
const bn = (d: OrderEmailData): OrderEmailData => ({ ...d, locale: "bn" });

describe("order email templates (#487)", () => {
  it("renders every template in EN and বাংলা with Latin digits and ৳ prices", () => {
    for (const t of TEMPLATES) {
      for (const d of [base, bn(base), pickup, bn(pickup)]) {
        const m = renderEmail(t, d);
        expect(m.subject).toContain("1042");
        expect(`${m.subject}${m.html}${m.text}`).not.toMatch(/[০-৯]/);
        expect(m.html).toContain(`lang="${t.startsWith("staff-") ? "en" : d.locale}"`);
      }
    }
    expect(renderEmail("order-placed", bn(base)).text).toContain("৳1,25,060");
  });

  it("shows the online-payment fee line only when the order has one (issue 494)", () => {
    const paid: OrderEmailData = {
      ...base,
      order: {
        ...base.order,
        payment: "other",
        payment_fee: { amount: 2502, percent: 2 },
        total: 127562,
      },
    };
    expect(renderEmail("order-placed", paid).text).toContain("Payment fee (2%)");
    expect(renderEmail("order-placed", paid).text).toContain("৳2,502");
    expect(renderEmail("order-placed", bn(paid)).text).toContain("পেমেন্ট ফি (2%)");
    expect(renderEmail("order-placed", base).text).not.toContain("Payment fee");
  });

  it("shows the coupon discount line only when the order has one (issue 912)", () => {
    const withCoupon: OrderEmailData = {
      ...base,
      order: {
        ...base.order,
        discounts: [{ code: null, amount: 500 }],
        total: base.order.total - 500,
      },
    };
    expect(renderEmail("order-placed", withCoupon).text).toContain("Discount: − ৳500");
    expect(renderEmail("order-placed", bn(withCoupon)).text).toContain("ছাড়: − ৳500");
    expect(renderEmail("order-placed", base).text).not.toContain("Discount");
    expect(renderEmail("order-placed", base).text).not.toContain("Coupon");
  });

  it("an automatic discount and a coupon each have their own line (issue 2045)", () => {
    const discounts = [
      { code: null, amount: 450 },
      { code: "SAVE500", amount: 500 },
    ];
    const order = { ...base.order, discounts };
    expect(renderEmail("order-placed", { ...base, order }).text).toMatch(
      /\nDiscount: − ৳450\nCoupon \(SAVE500\): − ৳500\n/,
    );
    expect(renderEmail("order-placed", bn({ ...base, order })).text).toMatch(
      /\nছাড়: − ৳450\nকুপন \(SAVE500\): − ৳500\n/,
    );
  });

  it("shows the lines as ordered, and what came back before delivery (issue 2047)", () => {
    const [item] = base.order.items;
    const order = {
      ...base.order,
      items: [{ ...item!, quantity: 2, total: 5000, returned: 1, remaining: 1 }],
      subtotal: 5000,
      returned: 2500,
    };
    const en = renderEmail("order-placed", { ...base, order }).text;
    expect(en).toContain(`${item!.title} × 2 (Returned: 1 · Kept: 1): ৳5,000`);
    expect(en).toMatch(/Subtotal: ৳5,000\nReturned items: − ৳2,500\nDelivery charge/);
    const bn = renderEmail("order-placed", { ...base, locale: "bn", order }).text;
    expect(bn).toContain("(ফেরত দিয়েছেন: 1 · রেখেছেন: 1)");
    expect(bn).toContain("ফেরত দেওয়া পণ্য: − ৳2,500");
    expect(renderEmail("order-placed", base).text).not.toContain("Returned");

    // The delivery charge given back too, or an amount added to the total: right before it.
    const adjusted = (adjustment: number, locale: "en" | "bn" = "en") =>
      renderEmail("order-placed", { ...base, locale, order: { ...order, adjustment } }).text;
    expect(adjusted(-60)).toMatch(/\nAdjustment: − ৳60\nTotal/);
    expect(adjusted(1000)).toMatch(/\nAdjustment: ৳1,000\nTotal/);
    expect(adjusted(-60, "bn")).toMatch(/\nসমন্বয়: − ৳60\nমোট/);
    expect(adjusted(0)).not.toContain("Adjustment");
  });

  it("shows the VAT under the total, and nothing without VAT (issue 2122)", () => {
    const order = { ...base.order, vat: [{ rate_pct: 7.5, amount: 353.02 }] };
    expect(renderEmail("order-placed", { ...base, order }).text).toMatch(
      /\nTotal: [^\n]+\nVAT \(7\.5%, included in prices\): ৳353\n/,
    );
    expect(renderEmail("order-placed", { ...base, locale: "bn", order }).text).toContain(
      "ভ্যাট (7.5%, দামে অন্তর্ভুক্ত): ৳353",
    );
    const none = renderEmail("order-placed", { ...base, order: { ...order, vat: [] } }).text;
    expect(none).toBe(renderEmail("order-placed", base).text);
    expect(none).not.toContain("VAT");
  });

  it("names the coupon code, between the items and delivery (issue 1162)", () => {
    const withCode: OrderEmailData = {
      ...base,
      order: {
        ...base.order,
        discounts: [{ code: "FLAT500", amount: 500 }],
        total: base.order.total - 500,
      },
    };
    for (const [d, lines] of [
      [
        withCode,
        [
          "Subtotal: ৳1,25,000",
          "Coupon (FLAT500): − ৳500",
          "Delivery charge: ৳60",
          "Total: ৳1,24,560",
        ],
      ],
      [
        bn(withCode),
        ["সাবটোটাল: ৳1,25,000", "কুপন (FLAT500): − ৳500", "ডেলিভারি চার্জ: ৳60", "মোট: ৳1,24,560"],
      ],
    ] as const) {
      expect(renderEmail("order-placed", d).text).toContain(lines.join("\n"));
    }
  });

  it("free delivery reads Free, never ৳0 (issue 2106)", () => {
    const zero = { ...base, order: { ...base.order, shipping_total: 0 } };
    const free = { ...zero, order: { ...zero.order, delivery_method: true } };
    expect(renderEmail("order-placed", free).text).toContain("Delivery charge: Free");
    expect(renderEmail("order-placed", bn(free)).text).toContain("ডেলিভারি চার্জ: ফ্রি");
    expect(renderEmail("order-placed", base).text).toContain("Delivery charge: ৳60");
    // No delivery method, or an amount that is no charge: no line at all.
    expect(renderEmail("order-placed", zero).text).not.toContain("Delivery charge");
    const odd = { ...free, order: { ...free.order, shipping_total: Number.NaN } };
    expect(renderEmail("order-placed", odd).text).not.toContain("Delivery charge");
  });

  it("COD says we'll call to confirm; pickup says we'll tell you when it's ready", () => {
    expect(renderEmail("order-placed", base).text).toContain("We'll call you to confirm");
    expect(renderEmail("order-placed", bn(base)).text).toContain("আমরা আপনাকে কল করব");
    expect(renderEmail("order-placed", pickup).text).toContain(
      "We'll tell you when your order is ready",
    );
    expect(renderEmail("order-placed", bn(pickup)).text).toContain("প্রস্তুত হলে আমরা আপনাকে জানাব");
    expect(renderEmail("order-placed", pickup).text).not.toContain("Delivery charge");
  });

  it("own delivery (issue 483): our own team, no courier and no tracking number", () => {
    const own = { ...base, shipment: undefined, own_delivery: true };
    for (const template of ["order-shipped", "order-delivery-failed"] as const) {
      const en = renderEmail(template, own).text;
      expect(en).toContain("Delivery by: Our own team");
      expect(en).not.toMatch(/courier|Tracking number:/i);
      const bn = renderEmail(template, { ...own, locale: "bn" }).text;
      expect(bn).toContain("আমাদের নিজস্ব টিম");
      expect(bn).not.toMatch(/কুরিয়ার|ট্র্যাকিং নম্বর:/);
    }
  });

  it("shipped email has courier, tracking number and link; unsafe links are dropped", () => {
    const m = renderEmail("order-shipped", base);
    expect(m.text).toContain("Courier: Pathao");
    expect(m.text).toContain("Tracking number: PA123");
    expect(m.html).toContain('href="https://merchant.pathao.com/tracking?consignment_id=PA123"');
    const evil = renderEmail("order-shipped", {
      ...base,
      shipment: { courier: "Other", tracking_number: "X", tracking_url: "javascript:alert(1)" },
    });
    expect(evil.html).not.toContain("javascript:");
  });

  it("parcel status emails (issue 508): out for delivery, delivered, failed attempt", () => {
    const out = renderEmail("order-out-for-delivery", base);
    expect(out.subject).toBe("Order #1042 is out for delivery");
    // Cash on delivery: the payment reminder; then the parcel and the shop's hotline (settings).
    expect(out.text).toContain("Please keep your phone on so the delivery person can reach you.");
    expect(out.text).toContain("Please keep ৳1,25,060 in cash ready for this parcel.");
    const paid = renderEmail("order-out-for-delivery", {
      ...base,
      order: { ...base.order, payment: "other" },
    });
    expect(paid.text).not.toMatch(/cash/i);
    expect(out.text).toContain("Tracking number: PA123");
    expect(out.html).toContain('href="https://merchant.pathao.com/tracking?consignment_id=PA123"');
    expect(out.text).toContain("Hotline: 01900000000");

    const delivered = renderEmail("order-delivered", base);
    expect(delivered.subject).toBe("Order #1042 has been delivered");
    expect(delivered.text).toContain("If anything is wrong with it, please contact us.");

    const failed = renderEmail("order-delivery-failed", base);
    expect(failed.subject).toBe("Order #1042 could not be delivered");
    expect(failed.text).toContain("Please contact us so we can arrange the delivery again.");
    expect(failed.text).toContain("Hotline: 01900000000");

    // A parcel without a courier booking (staff's own delivery): the order number only.
    const bare = renderEmail("order-delivered", { ...base, shipment: undefined });
    expect(bare.text).toContain("Order number: #1042");
    expect(bare.text).not.toContain("Tracking number");
    // No shop name or contact detail of our own: only what the settings gave.
    const noHotline = renderEmail("order-delivery-failed", {
      ...base,
      store: { ...base.store, hotline: null },
    });
    expect(noHotline.text).not.toContain("Hotline");
  });

  it("parcel status emails with more than one parcel name the parcel; only the one with the cash asks for it", () => {
    const first = { ...base, parcel: { n: 1, count: 2, cod_amount: 125060 } };
    const second = { ...base, parcel: { n: 2, count: 2, cod_amount: 0 } };
    const out = renderEmail("order-out-for-delivery", first);
    expect(out.subject).toBe("Parcel 1 of 2 of order #1042 is out for delivery");
    expect(out.text).toContain("Parcel 1 of 2 of your order is out for delivery");
    expect(out.text).toContain("Please keep ৳1,25,060 in cash ready for this parcel.");
    // 0 = nothing to collect, null = not certain: no amount, and never "৳0".
    const unsure = { ...base, parcel: { n: 1, count: 2, cod_amount: null } };
    for (const parcel of [second, unsure]) {
      expect(renderEmail("order-out-for-delivery", parcel).text).not.toMatch(/cash|৳0/i);
      expect(renderEmail("order-out-for-delivery", bn(parcel)).text).not.toMatch(/ক্যাশ|৳0/);
      expect(renderEmail("order-shipped", parcel).text).not.toMatch(/cash|৳0/i);
    }
    // Not certain: the customer asks us first instead of being surprised at the door.
    const ask = "Please contact us about your payment.";
    for (const id of ["order-shipped", "order-out-for-delivery"] as const) {
      expect(renderEmail(id, unsure).text).toContain(ask);
      expect(renderEmail(id, second).text).not.toContain(ask);
    }
    const line = "Please keep ৳1,25,060 in cash ready for this parcel.";
    expect(renderEmail("order-shipped", first).text).toContain(line);
    expect(
      renderEmail("order-shipped", { ...first, shipment: undefined, own_delivery: true }).text,
    ).toContain(line);
    const delivered = renderEmail("order-delivered", second);
    expect(delivered.subject).toBe("Parcel 2 of 2 of order #1042 has been delivered");
    expect(delivered.text).toContain("Parcel 2 of 2 of your order has been delivered");
    expect(delivered.text).not.toContain("Your order has been delivered");
    const failed = renderEmail("order-delivery-failed", first);
    expect(failed.subject).toBe("Parcel 1 of 2 of order #1042 could not be delivered");
    expect(failed.text).toContain("We could not deliver parcel 1 of 2 of your order");
    expect(failed.text).toContain("tried to deliver this parcel but could not");

    expect(renderEmail("order-out-for-delivery", bn(first)).subject).toBe(
      "অর্ডার #1042-এর পার্সেল 1 / 2 ডেলিভারি দিতে বের হয়েছে",
    );
    expect(renderEmail("order-out-for-delivery", bn(first)).text).toContain(
      "এই পার্সেলের জন্য ৳1,25,060 ক্যাশ প্রস্তুত রাখুন।",
    );
    expect(renderEmail("order-delivered", bn(second)).text).toContain(
      "আপনার অর্ডারের পার্সেল 2 / 2 ডেলিভারি হয়েছে",
    );
    expect(renderEmail("order-delivery-failed", bn(first)).text).toContain(
      "আপনার অর্ডারের পার্সেল 1 / 2 ডেলিভারি দেওয়া যায়নি",
    );

    // One parcel: the text as before; nothing to collect any more, no cash sentence.
    const only = { ...base, parcel: { n: 1, count: 1, cod_amount: 125060 } };
    for (const id of [
      "order-out-for-delivery",
      "order-delivered",
      "order-delivery-failed",
    ] as const)
      expect(renderEmail(id, only)).toEqual(renderEmail(id, base));
    for (const cod_amount of [0, null]) {
      const mail = { ...only, parcel: { n: 1, count: 1, cod_amount } };
      expect(renderEmail("order-out-for-delivery", mail).text).not.toMatch(/cash/i);
    }
  });

  it("one parcel while other units are not packed: 'part of' the order, in all three emails", () => {
    const partial = { ...base, parcel: { n: 1, count: 1, cod_amount: 125060, partial: true } };
    const cases = [
      ["order-out-for-delivery", "is out for delivery", "ডেলিভারি দিতে বের হয়েছে"],
      ["order-delivered", "has been delivered", "ডেলিভারি হয়েছে"],
      ["order-delivery-failed", "could not be delivered", "ডেলিভারি দেওয়া যায়নি"],
    ] as const;
    for (const [id, en, bangla] of cases) {
      const mail = renderEmail(id, partial);
      expect(mail.subject).toBe(`Part of order #1042 ${en}`);
      expect(mail.text).toContain(
        id === "order-delivery-failed"
          ? "We could not deliver part of your order"
          : `Part of your order ${en}`,
      );
      const inBangla = renderEmail(id, bn(partial));
      expect(inBangla.subject).toBe(`অর্ডার #1042-এর একটি অংশ ${bangla}`);
      expect(inBangla.text).toContain(`আপনার অর্ডারের একটি অংশ ${bangla}`);
      // Everything packed: today's text.
      const whole = { ...partial, parcel: { ...partial.parcel, partial: false } };
      expect(renderEmail(id, whole)).toEqual(renderEmail(id, base));
    }
    expect(renderEmail("order-out-for-delivery", partial).text).toContain(
      "Please keep ৳1,25,060 in cash ready for this parcel.",
    );
  });

  it("order edited (issue 2089): what changed, the new total and what is still to pay", () => {
    const edited = (edit: Partial<OrderEdit>, d = base) =>
      renderEmail("order-edited", { ...d, edit: { ...base.edit!, ...edit } }).text;
    const changes = [
      { title: "Camera", quantity: { before: 1, after: 3 }, price: { before: 100, after: 90 } },
      { title: "Cable", quantity: { before: null, after: 2 } },
      { title: "Adapter", quantity: { before: 1, after: null } },
    ];
    expect(renderEmail("order-edited", base).subject).toBe("Your order #1042 was changed");
    const text = edited({ changes });
    expect(text).toContain("Camera: quantity now 3 (was 1), price now ৳90 (was ৳100)");
    expect(text).toContain("Cable: added, quantity 2");
    expect(text).toContain("Adapter: removed");
    expect(text).toContain("New total: ৳1,25,060");
    expect(text).toContain("Still to pay: ৳1,25,060");
    expect(text).not.toContain("more than one parcel");

    expect(edited({ to_pay: 0 })).toContain("Nothing more to pay.");
    // Not certain, or paid more than the total: the new total only, no amount and no promise.
    for (const to_pay of [null, -500]) {
      const ask = edited({ to_pay, parcels: 2 });
      expect(ask).toContain("New total: ৳1,25,060");
      expect(ask).toContain("Please contact us about your payment.");
      expect(ask).not.toMatch(/500|refund|to pay|more than one parcel/i);
    }
    // Several parcels: each one's own email names its cash.
    expect(edited({ parcels: 2 })).toContain("more than one parcel");
    expect(edited({ parcels: 2, to_pay: 0 })).not.toContain("more than one parcel");
    expect(edited({ parcels: 2 }, pickup)).not.toContain("more than one parcel");

    const bangla = edited({ changes }, bn(base));
    expect(bangla).toContain("Camera: পরিমাণ এখন 3 (আগে ছিল 1), দাম এখন ৳90 (আগে ছিল ৳100)");
    expect(bangla).toContain("দেওয়া বাকি: ৳1,25,060");
  });

  it("hasUnpacked: removed or written-off units and the payment fee line do not count", () => {
    const line = (quantity: number, fulfilled_quantity: number, written_off_quantity = 0) => ({
      quantity,
      detail: { fulfilled_quantity, written_off_quantity },
    });
    expect(hasUnpacked([line(2, 1)])).toBe(true);
    expect(hasUnpacked([line(2, 2), line(1, 0)])).toBe(true);
    expect(hasUnpacked([line(2, 2)])).toBe(false);
    expect(hasUnpacked([line(1, 1), line(0, 0)])).toBe(false); // a line removed by an order edit
    expect(hasUnpacked([line(2, 1, 1)])).toBe(false);
    const fee = {
      quantity: 1,
      metadata: { payment_fee: { code: "sslcommerz", percent: 2 } },
      detail: { fulfilled_quantity: 0 },
    };
    expect(hasUnpacked([line(1, 1), fee])).toBe(false);
  });

  it("order placed, sent late: a receipt without 'we'll call you' and how to pay", () => {
    const placed = (o: Partial<OrderEmailData["order"]>) =>
      renderEmail("order-placed", { ...base, order: { ...base.order, ...o } }).text;
    expect(placed({})).toContain("We'll call you to confirm");
    const late = placed({ moved_on: true });
    expect(late).toContain("Thank you, your order is placed");
    expect(late).toContain("Total");
    expect(late).not.toMatch(/call you|Pay cash/);
    expect(placed({ fulfilment: "pickup", moved_on: true })).not.toContain("ready to collect");
  });

  it("only the courier's 'delivery failed' is a failed attempt, never a hold", () => {
    for (const raw of ["Delivery_Failed", "delivery failed", " Delivery-Failed "])
      expect(isFailedAttempt(raw)).toBe(true);
    for (const raw of ["On_Hold", "hold", "agent-hold", "Pickup_Failed", null])
      expect(isFailedAttempt(raw)).toBe(false);
  });

  it("parcel status emails in বাংলা", () => {
    const out = renderEmail("order-out-for-delivery", bn(base));
    expect(out.subject).toBe("অর্ডার #1042 ডেলিভারি দিতে বের হয়েছে");
    expect(out.text).toContain("আপনার অর্ডারটি ডেলিভারি দিতে বের হয়েছে");
    expect(out.text).toContain("ফোন চালু রাখুন");
    expect(out.text).toContain("ট্র্যাকিং নম্বর: PA123");
    expect(out.html).toContain('lang="bn"');

    const delivered = renderEmail("order-delivered", bn(base));
    expect(delivered.subject).toBe("অর্ডার #1042 ডেলিভারি হয়েছে");
    expect(delivered.text).toContain("আপনার অর্ডারটি ডেলিভারি হয়েছে");

    const failed = renderEmail("order-delivery-failed", bn(base));
    expect(failed.subject).toBe("অর্ডার #1042 ডেলিভারি দেওয়া যায়নি");
    expect(failed.text).toContain("আবার ডেলিভারির ব্যবস্থা করতে আমাদের সাথে যোগাযোগ করুন।");
    expect(failed.text).toContain("হটলাইন: 01900000000");
  });

  it("escapes HTML from order data", () => {
    const m = renderEmail("order-placed", {
      ...base,
      order: { ...base.order, items: [{ title: "<script>x</script>", quantity: 1, total: 1 }] },
    });
    expect(m.html).not.toContain("<script>");
  });

  it("staff alert is English with the customer's phone for the COD call", () => {
    const m = renderEmail("staff-new-order", bn(base));
    expect(m.subject).toBe("New order #1042: ৳1,25,060, COD");
    expect(m.text).toContain("01700000000");
    expect(m.text).toContain("call the customer to confirm");
    expect(m.text).not.toContain("Lock missing");
  });

  it("staff alert names a lock that was asked for and is missing (issue 609)", () => {
    const missing_locks = [{ title: "Lock <b>600</b>", quantity: 2 }];
    const data = { ...base, order: { ...base.order, missing_locks } };
    const staff = renderEmail("staff-new-order", data);
    expect(staff.text).toContain(
      "Lock missing (not enough in stock), call the customer: 2 × Lock <b>600</b>",
    );
    expect(staff.html).not.toContain("<b>600");
    expect(renderEmail("order-placed", data).text).not.toContain("600");
  });

  it("a new order says how each package's installation is paid, in none of the amounts (issue 2106)", () => {
    const label = { en: "CCTV package", bn: "সিসিটিভি প্যাকেজ" };
    const mail = (
      template: "order-placed" | "staff-new-order",
      d: OrderEmailData,
      price: "phone" | "survey" | "paid_there",
      amount: number | null = null,
    ) =>
      renderEmail(template, {
        ...d,
        order: { ...d.order, installations: [{ label, price, amount }] },
      }).text;
    expect(mail("order-placed", base, "phone")).toContain(
      "Installation (CCTV package): Price confirmed over the phone",
    );
    expect(mail("order-placed", bn(base), "phone")).toContain(
      "ইনস্টলেশন (সিসিটিভি প্যাকেজ): দাম ফোনে নিশ্চিত করা হবে",
    );
    expect(mail("order-placed", base, "survey")).toContain(
      "Installation (CCTV package): Quoted after a site survey",
    );
    expect(mail("order-placed", base, "paid_there", 2600)).toContain(
      "Installation (CCTV package): ৳2,600 · Paid at installation. Not part of this order.",
    );
    expect(mail("order-placed", bn(base), "paid_there", 2600)).toContain(
      "ইনস্টলেশন (সিসিটিভি প্যাকেজ): ৳2,600 · ইনস্টলেশনের সময় পেমেন্ট করবেন। এই অর্ডারের মধ্যে এটি ধরা নেই।",
    );
    expect(mail("order-placed", base, "paid_there")).toContain(
      "Installation (CCTV package): Paid at installation. Not part of this order.",
    );
    // The staff alert is English whatever the customer reads.
    expect(mail("staff-new-order", bn(base), "phone")).toContain(
      "Installation (CCTV package): Price confirmed over the phone",
    );
    // The rest of the email, the totals too, is the same as without the line.
    const line = /^Installation.*\n\n/m;
    expect(mail("order-placed", base, "paid_there", 2600).replace(line, "").trim()).toBe(
      renderEmail("order-placed", base).text.trim(),
    );
    for (const t of TEMPLATES) expect(renderEmail(t, base).text).not.toContain("Installation");
  });

  it("staff emails read well without the customer's email, and after an erase (issue 2135)", () => {
    for (const t of TEMPLATES.filter((x) => x.startsWith("staff-"))) {
      const m = renderEmail(t, { ...base, order: { ...base.order, email: null } });
      expect(m.text).toMatch(/^Customer: Test Shopper · 01700000000$/m);
      expect(m.subject).not.toContain("Test Shopper");
      expect(m.html + m.text).not.toContain("null");
      const erased = { ...base.order, email: null, customer_name: null, phone: null };
      expect(renderEmail(t, { ...base, order: erased }).text).not.toContain("Customer:");
    }
  });

  it("staff customer-cancel alert (issue 1554): English, the reason, and a paid-online request", () => {
    const cancelled = renderEmail("staff-customer-cancel", {
      ...bn(base),
      order: {
        ...base.order,
        customer_cancel: { reason: "<b>Ordered twice</b>", outcome: "cancelled" },
      },
    });
    expect(cancelled.subject).toBe("Order #1042 cancelled by the customer");
    expect(cancelled.text).toContain("Reason: <b>Ordered twice</b>");
    expect(cancelled.html).not.toContain("<b>Ordered");
    const asked = renderEmail("staff-customer-cancel", {
      ...base,
      order: { ...base.order, customer_cancel: { reason: null, outcome: "requested" } },
    });
    expect(asked.subject).toBe("Order #1042: the customer asks to cancel (paid online)");
    expect(asked.text).toContain("then refund it in admin and cancel it");
    expect(asked.text).toContain("Reason: None given");
  });

  it("staff return-request alert (issue 230): English, says nothing is confirmed yet", () => {
    const m = renderEmail("staff-return-request", bn(base));
    expect(m.subject).toBe("Order #1042: the customer asks to return items");
    expect(m.text).toContain("Nothing was confirmed or refunded");
  });

  it("a paid order with too little stock (issue 1820): staff read what is missing, the customer only that it is checked", () => {
    const paid = {
      ...base,
      order: {
        ...base.order,
        payment: "other" as const,
        stock_short: [{ title: "Hikvision DS-2CD1023G0E-I", short: 2 }],
      },
    };
    const staff = renderEmail("staff-stock-short", bn(paid));
    expect(staff.subject).toBe("Order #1042: paid online, but too little stock");
    expect(staff.text).toContain("Hikvision DS-2CD1023G0E-I: 2 missing");
    expect(staff.text).toContain("01700000000");

    const en = renderEmail("order-placed", paid).text;
    expect(en).toContain("We are checking the stock for part of your order and will contact you.");
    expect(en).not.toMatch(/missing|call you to confirm|refund/);
    expect(renderEmail("order-placed", bn(paid)).text).toContain(
      "আপনার অর্ডারের কিছু পণ্যের স্টক আমরা যাচাই করছি এবং আপনার সাথে যোগাযোগ করব।",
    );
  });

  it("payment sentence follows the payment method, not the delivery type", () => {
    expect(renderEmail("order-placed", base).text).toContain("Pay cash when it is delivered.");
    expect(renderEmail("order-placed", bn(base)).text).toContain("ক্যাশে পেমেন্ট করবেন");
    const online = { ...base, order: { ...base.order, payment: "other" as const } };
    const m = renderEmail("order-placed", online).text;
    expect(m).toContain("We'll call you to confirm");
    expect(m).not.toContain("Pay cash");
    expect(renderEmail("order-placed", pickup).text).toContain("Pay at the showroom");
  });

  it("shows the hotline, and the showroom address and hours for pickup", () => {
    const placed = renderEmail("order-placed", base).text;
    expect(placed).toContain("Hotline: 01900000000");
    expect(placed).not.toContain("Showroom address"); // home delivery
    for (const t of ["order-placed", "order-ready-for-pickup"] as const) {
      const m = renderEmail(t, bn(pickup)).text;
      expect(m).toContain("হটলাইন: 01900000000");
      expect(m).toContain("শোরুমের ঠিকানা: Shop 1, Test Road, Dhaka");
      expect(m).toContain("খোলার সময়: Sat 10:00–20:00; Fri closed");
    }
    const canceled = renderEmail("order-canceled", bn(base)).text;
    expect(canceled).toContain("হটলাইন: 01900000000");
    expect(canceled).toContain("আপনি যদি অর্ডারটি বাতিল করতে না বলে থাকেন");
    // Nothing set in admin: no contact rows at all.
    const none = { ...base, store: { ...base.store, hotline: null, address: null, hours: null } };
    expect(renderEmail("order-canceled", none).text).not.toContain("Hotline");
  });

  it("formats business settings in the email's language (Latin digits)", () => {
    const business = {
      hotline: "01900000000",
      address: {
        en: { shop: "Shop 1", floor: "", street: "Test Road", city: "Dhaka" },
        bn: { shop: "দোকান 1", street: "টেস্ট রোড", city: "ঢাকা" },
      },
      opening_hours: [
        { day: "sat", open: "10:00", close: "20:00", closed: false },
        { day: "fri", open: null, close: null, closed: true },
      ],
    };
    expect(contactLines(business, "bn")).toEqual({
      hotline: "01900000000",
      address: "দোকান 1, টেস্ট রোড, ঢাকা",
      hours: "শনিবার 10:00–20:00; শুক্রবার বন্ধ",
    });
    expect(contactLines(business, "en").hours).toBe("Sat 10:00–20:00; Fri closed");
    expect(contactLines(null, "en")).toEqual({ hotline: null, address: null, hours: null });
    // As seeded (#684): Bangla address fields all empty → the English address is shown.
    const empty = {
      building: "",
      floor: "",
      shop: "",
      area: "",
      postcode: "",
      street: "",
      city: "",
    };
    const seeded = { ...business, address: { en: business.address.en, bn: empty } };
    expect(contactLines(seeded, "bn").address).toBe("Shop 1, Test Road, Dhaka");
  });

  it("matches the reviewed copy", () => {
    expect(renderEmail("order-placed", bn(base))).toMatchSnapshot();
    expect(renderEmail("order-shipped", bn(base))).toMatchSnapshot();
  });
});

describe("password reset email (#213, #216)", () => {
  const link = "https://shop.example.test/bn/account/reset-password?token=a.b.c";

  it("has the link, the time limit and the 'ignore it' line in EN and বাংলা", () => {
    for (const locale of ["en", "bn"] as const) {
      const m = renderPasswordReset(locale, {
        store: base.store,
        reset_url: link,
        ttl_minutes: 30,
      });
      expect(m.text).toContain(link);
      expect(m.text).toContain("30");
      expect(m.html).toContain(`lang="${locale}"`);
    }
    const bnMail = renderPasswordReset("bn", {
      store: base.store,
      reset_url: link,
      ttl_minutes: 30,
    });
    expect(bnMail.subject).toBe("আপনার পাসওয়ার্ড রিসেট করুন");
    expect(bnMail.text).toContain("কিছু করতে হবে না");
  });
});

describe("review request email (issue 559)", () => {
  const data = {
    store: base.store,
    order: { display_id: 1042, customer_name: "Test Shopper" },
    products: [
      {
        title: "Hikvision <DS-2CD1023G0E-I>",
        url: "https://shop.example.test/cam-1#product-specs",
      },
      { title: "Dahua NVR", url: "https://shop.example.test/bn/nvr-2#product-specs" },
      { title: "Bad link", url: "javascript:alert(1)" },
    ],
  };

  it("links every product's review form and says it is not asked again, in EN and বাংলা", () => {
    const en = renderReviewRequest({ ...data, locale: "en" });
    expect(en.subject).toBe("How was your order #1042?");
    expect(en.text).toContain("Order number: #1042");
    expect(en.text).toContain(
      "Write a review: Hikvision <DS-2CD1023G0E-I>: https://shop.example.test/cam-1#product-specs",
    );
    expect(en.text).toContain("Write a review: Dahua NVR");
    expect(en.text).toContain("We will not ask again for a review of this order.");
    expect(en.text).toContain("Hotline: 01900000000");
    expect(en.html).toContain('href="https://shop.example.test/cam-1#product-specs"');
    expect(en.html).toContain("Hikvision &#60;DS-2CD1023G0E-I&#62;"); // escaped
    expect(`${en.html}${en.text}`).not.toContain("javascript:");

    const bnMail = renderReviewRequest({ ...data, locale: "bn" });
    expect(bnMail.subject).toBe("অর্ডার #1042 কেমন লাগল?");
    expect(bnMail.text).toContain("আপনার অর্ডারটি কেমন লাগল?");
    expect(bnMail.text).toContain("অন্য গ্রাহকদের");
    expect(bnMail.text).toContain("রিভিউ লিখুন: Dahua NVR");
    expect(bnMail.text).toContain("এই অর্ডারের রিভিউ চেয়ে আর ইমেইল পাঠাব না।");
    expect(bnMail.text).toContain("অর্ডার নম্বর: #1042");
    expect(bnMail.html).toContain('lang="bn"');
    expect(`${bnMail.subject}${bnMail.text}`).not.toMatch(/[০-৯]/);
  });
});

describe("the link that stops these emails (issues 1738, 1718)", () => {
  const href = "https://shop.example.test/email-preferences#token=s.salert_1.abc";

  it("ends the built-in message, inside the page, in the email's language", () => {
    const message = { subject: "S", html: "<html><body>\n<p>Hi</p>\n</body></html>", text: "Hi" };
    const en = withStopLink(message, "en", "alerts", href);
    expect(en.subject).toBe("S");
    expect(en.text).toBe(`Hi\n\nStop all price and stock alert emails: ${href}`);
    expect(en.html).toContain(
      `<a href="${href}">Stop all price and stock alert emails</a></p>\n</body>`,
    );
    expect(withStopLink(message, "en", "reviews", href).text).toContain(
      `Stop review request emails: ${href}`,
    );
    expect(withStopLink(message, "bn", "reviews", href).text).toContain(
      "রিভিউ চেয়ে ইমেইল পাঠানো বন্ধ করুন",
    );
    expect(withStopLink(message, "bn", "alerts", href).text).toContain(
      "দাম ও স্টকের সব অ্যালার্ট ইমেইল বন্ধ করুন",
    );
  });

  it("is added to a shop's own template too, which has no <body>", () => {
    const own = withStopLink(
      { subject: "S", html: "<p>Own</p>", text: "Own" },
      "en",
      "alerts",
      href,
    );
    expect(own.html).toBe(
      `<p>Own</p>\n<p><a href="${href}">Stop all price and stock alert emails</a></p>`,
    );
  });
});

describe("back-in-stock email", () => {
  const product = {
    title: "Hikvision <DS-2CD1023G0E-I>",
    price: 125000,
    url: "https://shop.example.test/hikvision-ds-2cd1023g0e-i",
  };

  it("has the product, price, link and the 'you asked' line in EN and বাংলা", () => {
    const en = renderBackInStock({ locale: "en", store: base.store, product });
    expect(en.subject).toBe("Back in stock: Hikvision <DS-2CD1023G0E-I>");
    expect(en.text).toContain("Price: ৳1,25,000");
    expect(en.text).toContain(`View product: ${product.url}`);
    expect(en.text).toContain("This email address was entered in our shop");
    expect(en.text).toContain("Hotline: 01900000000");
    expect(en.html).toContain("Hikvision &#60;DS-2CD1023G0E-I&#62;"); // escaped

    const bnMail = renderBackInStock({ locale: "bn", store: base.store, product });
    expect(bnMail.subject).toBe("স্টকে এসেছে: Hikvision <DS-2CD1023G0E-I>");
    expect(bnMail.text).toContain("দাম: ৳1,25,000");
    expect(bnMail.text).toContain("আমাদের ওয়েবসাইটে এই ইমেইল ঠিকানাটি দেওয়া হয়েছিল");
    expect(bnMail.html).toContain('lang="bn"');
    expect(`${bnMail.subject}${bnMail.text}`).not.toMatch(/[০-৯]/);
  });

  it("leaves the price out for a call-for-price product", () => {
    const m = renderBackInStock({
      locale: "en",
      store: base.store,
      product: { ...product, price: null },
    });
    expect(m.text).not.toContain("Price");
    expect(m.text).not.toContain("৳");
  });
});
