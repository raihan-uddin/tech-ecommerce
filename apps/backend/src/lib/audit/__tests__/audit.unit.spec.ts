import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { matches } from "../../rbac/route-table";
import {
  auditBody,
  fieldNames,
  findSnapshot,
  genericAction,
  levels,
  SELF_AUDITED,
} from "../core-writes";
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
    // #663 A1: fragments inside words
    "clientsecret",
    "accessToken",
    "refreshtoken",
    "xapikey",
    "privatekeypem",
    "oauth",
    "oauth_code",
    "db_pwd",
    "bearer",
    "bearertoken",
    "jwt",
    "refresh_jwt",
    "jwtSecretKey",
  ])("masks %s", (key) => {
    expect(isSecretKey(key)).toBe(true);
  });

  it.each([
    "email",
    "shipping_address",
    "shipping_methods",
    "shipping_option_id",
    "title",
    "rate",
    "opinion",
    "monkey",
  ])("keeps %s", (key) => {
    expect(isSecretKey(key)).toBe(false);
  });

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

  it("replaces half of a surrogate pair, in values and keys; a whole emoji stays", () => {
    expect(maskSecrets({ "a\ud800": ["x\udc00y", "\ud83d\ude00"] })).toEqual({
      "a\ufffd": ["x\ufffdy", "\ud83d\ude00"],
    });
  });

  it("strips query strings and fragments from URL values (A1)", () => {
    expect(
      maskSecrets({
        callback: "https://shop.example.test/cb?token=abc&x=1#frag",
        thumbnail: "HTTPS://cdn.example.test/a.jpg?sig=zzz",
        note: "see ?not a url",
      }),
    ).toEqual({
      callback: "https://shop.example.test/cb?…",
      thumbnail: "HTTPS://cdn.example.test/a.jpg?…",
      note: "see ?not a url",
    });
  });
});

describe("audit secrets mask: id-shaped map keys (#1135)", () => {
  const item = `iitem_01JPWDJWT${"0".repeat(17)}`;
  const loc = `sloc_01JJWTPWD${"0".repeat(17)}`;

  it("never treats Medusa ids (or id:id pairs) as secret", () => {
    expect(item.split("_")[1]).toHaveLength(26);
    expect(loc.split("_")[1]).toHaveLength(26);
    expect(isSecretKey(item)).toBe(false);
    expect(isSecretKey(`${item}:${loc}`)).toBe(false);
    expect(maskSecrets({ [`${item}:${loc}`]: { qty: 3 } })).toEqual({
      [`${item}:${loc}`]: { qty: 3 },
    });
  });

  it("still masks real secret keys", () => {
    for (const k of ["password", "api_key", "clientSecret", "accessToken", "pin"]) {
      expect(isSecretKey(k)).toBe(true);
    }
    expect(isSecretKey(`pwd_01JPWD0000000000000000000A:extra`)).toBe(true);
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

  it("personal data keeps field names only: draft orders, transfers, PII keys anywhere (A2)", () => {
    const names = (path: string, body: unknown) =>
      (auditBody(path, body) as { fields?: string[] }).fields;
    expect(names("/admin/draft-orders", { region_id: "r", items: [] })).toEqual([
      "region_id",
      "items",
    ]);
    expect(names("/admin/draft-orders/d_1/edit/items", { items: [] })).toEqual(["items"]);
    expect(names("/admin/orders/o_1/transfer", { customer_id: "c" })).toEqual(["customer_id"]);
    expect(
      names("/admin/stock-locations", { name: "Showroom", address: { city: "Dhaka" } }),
    ).toEqual(["name", "address", "address.city"]);
    expect(names("/admin/x", { list: [{ meta: { contact_phone: "017" } }] })).toEqual(["list"]);
    expect(names("/admin/x", { first_name: "R" })).toEqual(["first_name"]);
    // #711: wider PII keys
    for (const key of [
      "mobile",
      "alt_mobile_no",
      "whatsapp",
      "WhatsApp_number",
      "contact",
      "emergency_contact",
      "national_id",
      "nid",
      "nid-number",
      "customer_nid",
      "nid_no",
    ]) {
      expect([key, names("/admin/x", { [key]: "v" })]).toEqual([key, [key]]);
    }
    for (const key of ["paid", "nidle", "nidhi", "valid_id", "rate"]) {
      expect([key, auditBody("/admin/x", { [key]: "v" })]).toEqual([key, { [key]: "v" }]);
    }
    // #711: every order write is names-only (metadata, notes, edits, changes)
    expect(names("/admin/orders/export", { metadata: { note: "x" } })).toEqual([
      "metadata",
      "metadata.note",
    ]);
    expect(names("/admin/orders/o_1/fulfillments", { metadata: {} })).toEqual(["metadata"]);
    expect(names("/admin/order-edits", { order_id: "o", internal_note: "n" })).toEqual([
      "order_id",
      "internal_note",
    ]);
    expect(names("/admin/order-edits/o_1/items", { items: [] })).toEqual(["items"]);
    expect(names("/admin/order-changes/oc_1", { carry_over_promotions: true })).toEqual([
      "carry_over_promotions",
    ]);
    for (const path of [
      "/admin/returns/r_1/request",
      "/admin/claims",
      "/admin/exchanges/e_1/inbound/items",
      "/admin/fulfillments/f_1/shipment",
    ]) {
      expect([path, names(path, { internal_note: "n" })]).toEqual([path, ["internal_note"]]);
    }
    expect(auditBody("/admin/product-categories", { name: "Cameras" })).toEqual({
      name: "Cameras",
    });
  });

  it("keeps the field names short enough for one entry, and counts the rest", () => {
    const metadata = Object.fromEntries(Array.from({ length: 3000 }, (_, n) => [`key ${n}`, 1]));
    for (const [body, names] of [
      [{ email: "a@b.c", metadata: { ["x".repeat(20_000)]: 1 } }, 3],
      [{ email: "a@b.c", metadata }, 3002],
      [{ email: "a@b.c", metadata: { ['"'.repeat(20_000)]: 1, ["\u0001".repeat(20_000)]: 1 } }, 4],
    ] as const) {
      const after = auditBody("/admin/draft-orders", body) as {
        fields: string[];
        fields_left_out?: number;
      };
      expect(JSON.stringify(after).length).toBeLessThan(3_100);
      expect(after.fields.slice(0, 2)).toEqual(["email", "metadata"]);
      expect(after.fields.length + (after.fields_left_out ?? 0)).toBe(names);
    }
  });

  it("stock batch snapshots read every level with one query (A3)", async () => {
    const graph = jest.fn().mockResolvedValue({
      data: [
        { inventory_item_id: "i1", location_id: "l1", stocked_quantity: 3 },
        { inventory_item_id: "i2", location_id: "l2", stocked_quantity: 5 },
        { inventory_item_id: "i1", location_id: "l2", stocked_quantity: 9 },
      ],
    });
    const container = { resolve: () => ({ graph }) } as never;
    const pairs = Array.from({ length: 300 }, (_, n) => [`i${n}`, "l1"] as [string, string]);
    pairs.push(["i2", "l2"]);
    const out = await levels(container, pairs);
    expect(graph).toHaveBeenCalledTimes(1);
    expect(graph.mock.calls[0][0].filters.location_id).toEqual(["l1", "l2"]);
    expect(out["i1:l1"]).toEqual({ stocked_quantity: 3 });
    expect(out["i2:l2"]).toEqual({ stocked_quantity: 5 });
    expect(out["i5:l1"]).toBeNull();
    expect(out).not.toHaveProperty("i1:l2"); // fetched but not asked for
    expect(await levels(container, [])).toEqual({});
    expect(graph).toHaveBeenCalledTimes(1);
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

describe("one activity-log row per write (issue 1726)", () => {
  it("every route of ours that audits its own write is in SELF_AUDITED", () => {
    const root = join(__dirname, "../../../api/admin");
    const writes = /export (?:async function|const) (?:POST|PUT|PATCH|DELETE)\b/;
    const audited = readdirSync(root, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith("route.ts"))
      .filter((file) => {
        const source = readFileSync(join(root, file), "utf8");
        return writes.test(source) && source.includes("auditActor(req)");
      })
      .map((file) => `/admin/${file.replace(/\/route\.ts$/, "").replace(/\[(\w+)\]/g, "$1")}`);
    expect(audited.length).toBeGreaterThan(50);
    // Missing here = the middleware writes a second, generic row for each success.
    expect(audited.filter((path) => !SELF_AUDITED.some((p) => matches(p, path)))).toEqual([]);
  });
});
