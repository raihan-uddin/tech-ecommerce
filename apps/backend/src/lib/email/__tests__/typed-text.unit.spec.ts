import { varsForBackInStock, varsForOrder, varsForReviewRequest } from "../../notifications/vars";
import { renderBackInStock, renderEmail, type OrderEmailData } from "../templates";
import { personName, unlinked, withoutAddress } from "../typed-text";

const ADDRESS = "https://other.example/pay";
const store = { name: "Shop", url: "https://shop.test", hotline: null, address: null, hours: null };
const order = (change: object = {}, more: object = {}) =>
  ({
    locale: "en",
    store,
    order: {
      id: "order_1",
      display_id: 7,
      email: "buyer@example.test",
      customer_name: "Asha",
      phone: null,
      fulfilment: "delivery",
      payment: "cod",
      items: [{ title: "Camera", quantity: 1, total: 100 }],
      subtotal: 100,
      shipping_total: 0,
      total: 100,
      vat: null,
      address: null,
      ...change,
    },
    ...more,
  }) as unknown as OrderEmailData;

describe("text typed elsewhere, in an email", () => {
  it("keeps a name, and leaves one with a web address out", () => {
    expect(personName("Md.Rahim Uddin")).toBe("Md. Rahim Uddin");
    expect(personName("মো.রহিম")).toBe("মো.রহিম");
    expect(personName("Asha Karim")).toBe("Asha Karim");
    for (const name of [`Pay ${ADDRESS}`, "other.com Karim", "Dr.other.com", "", null, undefined]) {
      expect(personName(name)).toBeNull();
    }
    expect(withoutAddress("PA-1234")).toBe("PA-1234");
  });

  it("keeps a product's name without a link in it", () => {
    for (const title of ["Hikvision 2.8mm DS-2CD1023G0E-I", "ক্যামেরা 1.5 TB", "v1.2.3"]) {
      expect(unlinked(title)).toBe(title);
    }
    expect(unlinked("Node.js 2.5mm kit")).toBe("Node. js 2.5mm kit");
    for (const title of [ADDRESS, "see other.com/a", "10.0.0.1/a", "x@other.com/a", "a.b.онлайн"]) {
      expect(withoutAddress(unlinked(title))).toBe(unlinked(title));
    }
  });

  it("a message reads well when a value is left out", () => {
    const shipment = { courier: ADDRESS, tracking_number: "other.com/1", tracking_url: null };
    expect(varsForOrder(order({ customer_name: null }, { shipment }))).toMatchObject({
      customer_name: "customer",
      courier: "the courier",
      tracking_number: "-",
    });
    expect(varsForOrder(order({ customer_name: ADDRESS }, { locale: "bn" }))).toMatchObject({
      customer_name: "গ্রাহক",
      courier: "",
      tracking_number: "",
    });
    const product = { title: "other.com", price: 1, url: "https://shop.test/p" };
    expect(varsForBackInStock({ locale: "en", store, product })).toMatchObject({
      customer_name: "customer",
      product_name: "other. com",
    });
    expect(
      varsForReviewRequest({
        locale: "bn",
        store,
        order: { display_id: 7, customer_name: "Asha" },
        products: [product],
      }),
    ).toMatchObject({ customer_name: "Asha", product_name: "other. com" });
  });

  it("the built-in emails make no link of it", () => {
    const shipment = { courier: ADDRESS, tracking_number: "other.com/1", tracking_url: null };
    const sent = [
      renderEmail("order-placed", order({ items: [{ title: ADDRESS, quantity: 1, total: 1 }] })),
      renderEmail("order-shipped", order({}, { shipment })),
      renderEmail(
        "staff-customer-cancel",
        order({ customer_cancel: { reason: ADDRESS, outcome: "cancelled" } }),
      ),
      renderBackInStock({
        locale: "en",
        store,
        product: { title: ADDRESS, price: 1, url: store.url },
      }),
    ];
    for (const { subject, text } of sent) {
      expect(`${subject} ${text}`).not.toMatch(/other\.(example|com)|:\/\/other/);
    }
    expect(sent[1]!.text).not.toMatch(/Courier|Tracking number/);
  });
});
