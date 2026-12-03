import { fieldNames, findSnapshot, genericAction } from "../core-writes";
import { isSecretKey, MASK, maskSecrets } from "../record";

describe("audit secrets mask (#294, security review M3)", () => {
  it.each([
    "password",
    "passwd",
    "passphrase",
    "token",
    "api_key",
    "api-key",
    "apiKey",
    "app_key",
    "access_key_id",
    "private_key",
    "privateKey",
    "signing_key",
    "client_secret",
    "authorization",
    "auth_token",
    "x-signature",
    "otp",
    "pin",
    "cvv",
    "session_id",
    "cookie",
    "key",
    "credentials",
  ])("masks %s", (key) => {
    expect(isSecretKey(key)).toBe(true);
  });

  it.each(["email", "shipping_address", "shipping_methods", "title", "rate", "opinion", "monkey"])(
    "keeps %s",
    (key) => {
      expect(isSecretKey(key)).toBe(false);
    },
  );

  it("masks at any depth, keeps empty values, strips NUL characters", () => {
    expect(
      maskSecrets({
        email: "a@b.c",
        password: "hunter2",
        nested: { api_key: "k", list: [{ authorization: "Bearer x", title: "t\u0000x" }] },
        "bad\u0000key": "v",
        empty_secret: "",
        rate: 7.5,
      }),
    ).toEqual({
      email: "a@b.c",
      password: MASK,
      nested: { api_key: MASK, list: [{ authorization: MASK, title: "tx" }] },
      badkey: "v",
      empty_secret: "",
      rate: 7.5,
    });
  });
});

describe("audit action names and snapshots", () => {
  it.each([
    ["POST", "/admin/products", "products.create", null],
    ["POST", "/admin/products/prod_1", "products.update", "prod_1"],
    ["DELETE", "/admin/products/prod_1", "products.delete", "prod_1"],
    ["POST", "/admin/customers/export", "customers.export", null],
    ["POST", "/admin/Customers/EXPORT", "customers.export", null],
    ["POST", "/admin/orders/order_1/archive", "orders.archive", "order_1"],
  ])("%s %s → %s", (method, path, action, entityId) => {
    expect(genericAction(method, path)).toMatchObject({ action, entity_id: entityId });
  });

  it("picks the right snapshot; order/payment paths without a verb are `.update`", () => {
    const at = (path: string) => {
      const found = findSnapshot(path);
      return found && found.snap.action({ params: found.params, body: {}, path });
    };
    expect(at("/admin/orders/order_1")).toBe("order.update");
    expect(at("/admin/orders/order_1/CANCEL")).toBe("order.cancel");
    expect(at("/admin/payments/pay_1")).toBe("payment.update");
    expect(at("/admin/payment-collections/pc_1/mark-as-paid")).toBe(
      "payment_collection.mark-as-paid",
    );
    expect(at("/admin/inventory-items/location-levels/batch")).toBe("stock.batch");
    expect(at("/admin/inventory-items/ii_1/location-levels/batch")).toBe("stock.batch");
    expect(at("/admin/inventory-items/ii_1/location-levels/sloc_1")).toBe("stock.adjust");
    expect(at("/admin/products/batch")).toBe("price.batch");
    expect(at("/admin/products/prod_1/variants/batch")).toBe("price.batch");
    expect(at("/admin/price-lists/pl_1/prices/batch")).toBe("price_list.prices");
    expect(at("/admin/orders/export")).toBeNull();
  });

  it("customer routes keep field names only", () => {
    expect(fieldNames({ email: "a@b.c", address: { phone: "017", city: "Dhaka" } })).toEqual([
      "email",
      "address",
      "address.phone",
      "address.city",
    ]);
  });
});
