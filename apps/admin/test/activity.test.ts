import { describe, expect, it } from "vitest";
import {
  aboutIn,
  activityLogHref,
  auditPath,
  diffRows,
  kindOf,
  kindsOf,
  show,
  whenOf,
  type AuditEntry,
} from "../src/lib/activity.ts";
import { variantStock, type ProductStock } from "../src/lib/stock.ts";

const id = "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2P";

describe("auditPath", () => {
  it("asks for the last 20 entries of the product, its variants and its stock (issue 2437)", () => {
    expect(auditPath(id)).toBe(`/admin/audit?product_id=${id}&limit=20&offset=0`);
  });
});

describe("diffRows", () => {
  it("lists only changed fields as dotted paths, sorted", () => {
    expect(
      diffRows(
        { title: "A", metadata: { warranty: 12, model: "X" }, status: "draft" },
        { title: "B", metadata: { warranty: 24, model: "X" }, status: "draft" },
      ),
    ).toEqual([
      { key: "metadata.warranty", before: "12", after: "24" },
      { key: "title", before: "A", after: "B" },
    ]);
  });

  it("shows a field that appears or goes as empty on the other side", () => {
    expect(diffRows(null, { title_bn: "নাম" })).toEqual([
      { key: "title_bn", before: "—", after: "নাম" },
    ]);
    expect(diffRows({ note: "x" }, {})).toEqual([{ key: "note", before: "x", after: "—" }]);
  });
});

describe("show", () => {
  it("writes money as taka, lists as JSON and cuts long text", () => {
    expect(show("prices.amount", 118500)).toBe("৳1,18,500");
    expect(show("count", 3)).toBe("3");
    expect(show("categories", ["a", "b"])).toBe('["a","b"]');
    // A variant's prices and its quantity prices (issue 2437).
    const bdt = (amount: number) => ({ amount, currency_code: "bdt" });
    expect(show("prices", [bdt(5000), bdt(4800)])).toBe("৳5,000, ৳4,800");
    expect(show("tiers", [{ min_quantity: 5, amount: 4700 }])).toBe("5+: ৳4,700");
    expect(show("prices", [])).toBe("—");
    // Times in Dhaka time.
    expect(show("ends_at", "2026-12-30T10:00:00.000Z")).toBe("30 Dec 2026, 16:00");
    expect(show("checked_at", "2026-12-30T10:00:09.000Z")).toBe("30 Dec 2026, 16:00:09");
    for (const text of ["soon", "5", "2026-12-30", "Shelf 2", "2026-99-99T00:00:00Z"]) {
      expect(show("ends_at", text)).toBe(text);
    }
    const long = show("description", "x".repeat(300));
    expect(long).toHaveLength(120);
    expect(long.endsWith("…")).toBe(true);
  });
});

describe("kinds", () => {
  it("sorts actions into the chip kinds", () => {
    expect(kindOf("products.update")).toBe("details");
    expect(kindOf("product.content.update")).toBe("text");
    expect(kindOf("product.seo.update")).toBe("text");
    expect(kindOf("price.update")).toBe("prices");
    expect(kindOf("price.sale.update")).toBe("prices");
    expect(kindOf("cost.update")).toBe("prices");
    expect(kindOf("variant.update")).toBe("details");
    for (const action of [
      "stock.adjust",
      "inventory-items.location-levels",
      "expected_restock.receive",
      "reorder_point.set",
    ]) {
      expect(kindOf(action)).toBe("stock");
    }
    expect(kindOf("product.check.flag")).toBe("checks");
    expect(kindOf("role.change")).toBe("other");
  });

  it("offers only the kinds present, in a fixed order", () => {
    const e = (action: string) => ({ action }) as AuditEntry;
    expect(kindsOf([e("product.check.flag"), e("products.update"), e("products.update")])).toEqual([
      "details",
      "checks",
    ]);
  });
});

describe("aboutIn", () => {
  const variants = [
    { id: "variant_1", title: "2.8 mm", sku: "CAM-28" },
    { id: "variant_2", title: "4 mm", sku: null },
  ];
  const e = (entity_id: string | null) => ({ entity_id }) as AuditEntry;

  it("names the variant of an entry, only where the product has several", () => {
    expect(aboutIn(e("variant_1"), variants)).toBe("2.8 mm · CAM-28");
    expect(aboutIn(e("variant_2"), variants)).toBe("4 mm");
    expect(aboutIn(e("variant_2:sloc_1"), variants)).toBe("4 mm");
    expect(aboutIn(e(id), variants)).toBeNull();
    expect(aboutIn(e(null), variants)).toBeNull();
    expect(aboutIn(e("variant_1"), variants.slice(0, 1))).toBeNull();
  });

  const locations = [
    { id: "sloc_1", name: "Showroom", sells: true, editable: true },
    { id: "sloc_2", name: "Store room", sells: true, editable: true },
  ];
  /** Each variant with the stock items it sells from. */
  const stock = (...items: string[][]): ProductStock => ({
    views: variantStock(
      variants.map((v, i) => ({
        ...v,
        inventory_items: (items[i] ?? []).map((inventory_item_id) => ({ inventory_item_id })),
      })),
      [],
      locations,
    ),
    locations,
    state: "in",
  });
  const own = stock(["iitem_1"], ["iitem_2"]);

  it("stock: the variant of the stock item and the location (review)", () => {
    expect(aboutIn(e("iitem_2:sloc_1"), variants, own)).toBe("4 mm · Showroom");
    expect(aboutIn(e("iitem_2"), variants, own)).toBe("4 mm");
    // One variant: the location alone.
    expect(aboutIn(e("iitem_1:sloc_2"), variants.slice(0, 1), own)).toBe("Store room");
    // Two variants sell from one item: both; a kit's part: the kit.
    expect(aboutIn(e("iitem_1:sloc_1"), variants, stock(["iitem_1"], ["iitem_1"]))).toBe(
      "2.8 mm · CAM-28, 4 mm · Showroom",
    );
    expect(aboutIn(e("part_2:sloc_1"), variants, stock(["iitem_1"], ["part_1", "part_2"]))).toBe(
      "4 mm · Showroom",
    );
    // A location that is gone has no name.
    expect(aboutIn(e("iitem_2:sloc_9"), variants, own)).toBe("4 mm");
  });

  it("stock entries that keep the item, variant or location inside (review)", () => {
    const inside = (action: string, entity_id: string, after: object) =>
      aboutIn({ action, entity_id, before: null, after } as AuditEntry, variants, own);
    expect(
      inside("stock.count", "b_1", { inventory_item_id: "iitem_2", location: "Showroom" }),
    ).toBe("4 mm · Showroom");
    expect(
      inside("stock.transfer", "iitem_2", { from_location_id: "sloc_1", to_location_id: "sloc_2" }),
    ).toBe("4 mm · Showroom → Store room");
    expect(
      inside("expected_restock.receive", "exrs_1", {
        variant_id: "variant_2",
        location_id: "sloc_1",
      }),
    ).toBe("4 mm · Showroom");
    expect(inside("expected_restock.create", "exrs_1", { variant_id: "variant_2" })).toBe("4 mm");
    expect(inside("reorder_point.set", "variant_2:all", { variant_id: "variant_2" })).toBe(
      "4 mm · All locations",
    );
  });

  it("without stock.view a stock entry has no name", () => {
    expect(aboutIn(e("iitem_2:sloc_1"), variants)).toBeNull();
    const count = { inventory_item_id: "iitem_2", location: "Showroom" };
    expect(
      aboutIn(
        { action: "stock.count", entity_id: "b", after: count } as unknown as AuditEntry,
        variants,
      ),
    ).toBeNull();
  });
});

describe("whenOf", () => {
  it("is Dhaka time, 24-hour", () => {
    expect(whenOf("2026-12-30T10:00:00.000Z")).toBe("30 Dec 2026, 16:00");
  });
});

describe("activityLogHref", () => {
  it("links the old admin's log for this product, only for a valid host", () => {
    expect(activityLogHref("shop.example", id)).toBe(
      `https://admin.shop.example/app/settings/activity-log?product_id=${id}`,
    );
    expect(activityLogHref("", id)).toBeNull();
    expect(activityLogHref("evil.example/x", id)).toBeNull();
  });
});
