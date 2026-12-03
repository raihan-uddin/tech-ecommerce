import { invoicesUrl, invoiceUrl, MAX_INVOICES } from "../invoice";

describe("invoice links", () => {
  it("one order, in the chosen language", () => {
    expect(invoiceUrl("order_1", "bn")).toBe("/admin/orders/order_1/invoice.pdf?locale=bn");
  });

  it("a batch: one link, refused when empty or above the server's limit", () => {
    expect(invoicesUrl(["a", "b"], "en")).toBe("/admin/invoices?locale=en&order_ids=a,b");
    expect(invoicesUrl([], "en")).toBeNull();
    expect(
      invoicesUrl(
        Array.from({ length: MAX_INVOICES + 1 }, (_, i) => `o${i}`),
        "en",
      ),
    ).toBeNull();
  });
});
