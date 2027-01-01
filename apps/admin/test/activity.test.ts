import { describe, expect, it } from "vitest";
import {
  activityLogHref,
  auditPath,
  diffRows,
  kindOf,
  kindsOf,
  show,
  whenOf,
  type AuditEntry,
} from "../src/lib/activity.ts";

const id = "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2P";

describe("auditPath", () => {
  it("asks for the product's last 20 entries, as the old History widget", () => {
    expect(auditPath(id)).toBe(`/admin/audit?entity_id=${id}&limit=20&offset=0`);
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
    expect(kindOf("stock.adjust")).toBe("stock");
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
