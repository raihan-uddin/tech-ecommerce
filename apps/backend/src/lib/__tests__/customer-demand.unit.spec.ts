import { ownAlertView, ownRequestView } from "../customer-demand";

const products = new Map([["prod_1", { title: "Dome camera", handle: "dome", thumbnail: null }]]);

describe("customer demand views (issue 925)", () => {
  it("an alert carries its product and status, never the contact details", () => {
    const row = {
      id: "salert_1",
      variant_id: "variant_1",
      product_id: "prod_1",
      status: "active",
      created_at: "2026-12-01T00:00:00Z",
      notified_at: null,
      customer_id: "cus_1",
      email: "a@example.test",
      phone: "01711000001",
      locale: "en",
    };
    expect(ownAlertView(row, products)).toEqual({
      id: "salert_1",
      variant_id: "variant_1",
      product_id: "prod_1",
      status: "active",
      created_at: "2026-12-01T00:00:00Z",
      notified_at: null,
      product: { title: "Dome camera", handle: "dome", thumbnail: null },
    });
  });

  it("a request keeps the free text and drops name, phone, notes; unpublished product is null", () => {
    const row = {
      id: "preq_1",
      product_id: "prod_gone",
      product_text: null,
      quantity: 10,
      status: "called",
      created_at: "2026-12-01T00:00:00Z",
      name: "Rahim",
      phone: "01711000001",
      email: null,
      note: "urgent",
      staff_note: "called twice",
    };
    expect(ownRequestView(row, products)).toEqual({
      id: "preq_1",
      product_id: "prod_gone",
      product_text: null,
      quantity: 10,
      status: "called",
      created_at: "2026-12-01T00:00:00Z",
      product: null,
    });
    expect(
      ownRequestView({ ...row, product_id: null, product_text: "64-port switch" }, products),
    ).toMatchObject({ product_text: "64-port switch", product: null });
  });
});
