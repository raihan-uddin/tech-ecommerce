import { renderEmail, TEMPLATES, type OrderEmailData } from "../templates";

const base: OrderEmailData = {
  locale: "en",
  store: { name: "Test Shop", url: "https://shop.example.test" },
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
        expect(m.html).toContain(`lang="${t === "staff-new-order" ? "en" : d.locale}"`);
      }
    }
    expect(renderEmail("order-placed", bn(base)).text).toContain("৳1,25,060");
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
  });

  it("matches the reviewed copy", () => {
    expect(renderEmail("order-placed", bn(base))).toMatchSnapshot();
    expect(renderEmail("order-shipped", bn(base))).toMatchSnapshot();
  });
});
