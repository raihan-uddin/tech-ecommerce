import { describe, expect, it } from "vitest";
import {
  activityLogHref,
  auditPath,
  diffRows,
  kindOf,
  kindsOf,
  show,
  variantIn,
  whenOf,
  type AuditEntry,
} from "../src/lib/activity.ts";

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
    expect(show("ends_at", "soon")).toBe("soon");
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

describe("variantIn", () => {
  const variants = [
    { id: "variant_1", title: "2.8 mm", sku: "CAM-28" },
    { id: "variant_2", title: "4 mm", sku: null },
  ];
  const e = (entity_id: string | null) => ({ entity_id }) as AuditEntry;

  it("names the variant of an entry, only where the product has several", () => {
    expect(variantIn(e("variant_1"), variants)).toBe("2.8 mm · CAM-28");
    expect(variantIn(e("variant_2"), variants)).toBe("4 mm");
    expect(variantIn(e("variant_2:sloc_1"), variants)).toBe("4 mm");
    expect(variantIn(e(id), variants)).toBeNull();
    expect(variantIn(e(null), variants)).toBeNull();
    expect(variantIn(e("variant_1"), variants.slice(0, 1))).toBeNull();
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
      `https://admin.shop.example/app/settings/activity-log?entity_id=${id}`,
    );
    expect(activityLogHref("", id)).toBeNull();
    expect(activityLogHref("evil.example/x", id)).toBeNull();
  });
});
