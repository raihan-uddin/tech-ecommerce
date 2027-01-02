import { varsForBackInStock, varsForOrder, varsForReviewRequest } from "../../notifications/vars";
import {
  renderBackInStock,
  renderEmail,
  WRITTEN_BY_VISITOR,
  type OrderEmailData,
} from "../templates";
import { otherAddresses } from "../../notifications/gate";
import { nameOf, phoneOf, withoutAddress } from "../typed-text";

const ADDRESS = "https://other.example/pay";
const store = { name: "Shop", url: "https://shop.test", hotline: null, address: null, hours: null };
const order = (change: object = {}, more: object = {}) =>
  ({
    locale: "en",
    store,
    track_url: "https://shop.test/track-order",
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
  it("keeps a name, and leaves out what is plainly a web or email address", () => {
    expect(nameOf("S.M.Karim Uddin")).toBe("S.M. Karim Uddin");
    expect(nameOf("S.A.Paribahan")).toBe("S.A. Paribahan");
    expect(nameOf("other.com Karim")).toBe("other. com Karim");
    const names = [
      "M/S Rahim Traders",
      "Rahim C/O Karim",
      "S/O Abdul Karim",
      "মেসার্স রহিম/করিম",
      "Md. Rahim, Sales @ Shop",
      "M/s. Karim Enterprise",
      "মো.রহিম",
      "Asha Karim",
    ];
    for (const name of names) {
      expect(nameOf(name)).toBe(name);
      // Right after the shop's own address it makes no other website.
      for (const template of [
        "https://shop.example/",
        "https://shop.example/?n=",
        "shop.example/",
      ]) {
        expect(otherAddresses(`${template}${name}`, ["shop.example"])).toEqual([]);
      }
    }
    for (const template of ["https://shop.example{customer_name}", "shop.example{customer_name}"]) {
      expect(otherAddresses(template, ["shop.example"])).toHaveLength(1);
    }
    const addresses = [
      `Pay ${ADDRESS}`,
      "www.other",
      "other.com/pay",
      "a@other.com",
      "Rahim/other.com/pay",
      "other．com／pay",
      "other.com\\pay",
    ];
    for (const name of [...addresses, "", null, undefined]) expect(nameOf(name)).toBeNull();
    expect(withoutAddress("PA-1234")).toBe("PA-1234");
  });

  it("a mobile number has only what a number is written with", () => {
    expect(phoneOf("+880 1700-000001")).toBe("+880 1700-000001");
    expect(phoneOf("০১৭০০০০০০০১")).toBe("০১৭০০০০০০০১");
    expect(phoneOf("01711223344,01811223344")).toBe("01711223344 01811223344");
    for (const between of [" / ", "&", "।", "\n", "\u00a0", " or "]) {
      expect(phoneOf(`01711223344${between}01811223344`)).toBe("01711223344 01811223344");
    }
    expect(phoneOf("01700 https://other.com/pay")).toBe("01700");
    expect(phoneOf("other.com")).toBeNull();
    expect(phoneOf(null)).toBeNull();
  });

  it("a message reads well when a value is left out", () => {
    const shipment = { courier: ADDRESS, tracking_number: "other.com/1", tracking_url: null };
    expect(varsForOrder(order({ customer_name: null }, { shipment }))).toMatchObject({
      customer_name: "customer",
      courier: "the courier",
      tracking_number: "-",
      tracking_url: "https://shop.test/track-order",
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
      renderEmail("staff-new-order", order({ missing_locks: [{ title: ADDRESS, quantity: 1 }] })),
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

  it("a cancelled order's email to staff says who wrote the reason", () => {
    const cancelled = (reason: string | null) =>
      renderEmail(
        "staff-customer-cancel",
        order({ customer_cancel: { reason, outcome: "cancelled" } }),
      ).text;
    for (const line of WRITTEN_BY_VISITOR) {
      expect(cancelled("Ordered twice")).toContain(line);
      expect(cancelled(null)).not.toContain(line);
    }
  });
});
