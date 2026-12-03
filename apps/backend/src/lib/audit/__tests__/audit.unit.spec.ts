import { genericAction } from "../core-writes";
import { MASK, maskSecrets } from "../record";

describe("audit secrets mask (#294)", () => {
  it("masks secret-looking keys at any depth and keeps the rest", () => {
    expect(
      maskSecrets({
        email: "a@b.c",
        password: "hunter2",
        nested: { api_key: "k", apiKey: "k2", token: "t", client_secret: "s", key: "x" },
        list: [{ authorization: "Bearer x", title: "t" }],
        empty_secret: "",
        rate: 7.5,
      }),
    ).toEqual({
      email: "a@b.c",
      password: MASK,
      nested: { api_key: MASK, apiKey: MASK, token: MASK, client_secret: MASK, key: MASK },
      list: [{ authorization: MASK, title: "t" }],
      empty_secret: "",
      rate: 7.5,
    });
  });
});

describe("generic audit action names", () => {
  it.each([
    ["POST", "/admin/products", "products.create", null],
    ["POST", "/admin/products/prod_1", "products.update", "prod_1"],
    ["DELETE", "/admin/products/prod_1", "products.delete", "prod_1"],
    ["POST", "/admin/customers/export", "customers.export", null],
    ["POST", "/admin/orders/order_1/archive", "orders.archive", "order_1"],
  ])("%s %s → %s", (method, path, action, entityId) => {
    expect(genericAction(method, path)).toMatchObject({ action, entity_id: entityId });
  });
});
