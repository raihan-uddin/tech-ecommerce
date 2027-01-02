import { buildAuditFilters } from "../../../lib/audit/export";
import {
  ACTION_GROUPS,
  activityLogUrl,
  auditExportUrl,
  auditQuery,
  diffRows,
  filtersFromSearch,
  NO_FILTERS,
  show,
} from "../audit";

describe("auditQuery", () => {
  it("sends only the filters that are set", () => {
    expect(auditQuery(NO_FILTERS, 50, 0)).toEqual({
      action: undefined,
      entity_type: undefined,
      entity_id: undefined,
      product_id: undefined,
      source: undefined,
      breakglass: undefined,
      from: undefined,
      to: undefined,
      limit: 50,
      offset: 0,
    });
  });
  it("combines action group, entity, source and whole Dhaka days", () => {
    const q = auditQuery(
      {
        action: "price.",
        entity_type: " product_variant ",
        entity_id: "variant_1",
        product_id: "",
        source: "medusa",
        support: "",
        from: "2026-12-03",
        to: "2026-12-10",
      },
      50,
      100,
    );
    expect(q).toMatchObject({
      action: "price.",
      entity_type: "product_variant",
      entity_id: "variant_1",
      source: "medusa",
      offset: 100,
    });
    expect(new Date(q.from!).toISOString()).toBe("2026-12-02T18:00:00.000Z");
    expect(new Date(q.to!).toISOString()).toBe("2026-12-10T17:59:59.999Z");
  });
});

describe("diffRows", () => {
  it("lists changed fields only, money in taka", () => {
    expect(
      diffRows(
        { amount: 118500, title: "Cam", stock: { qty: 4 } },
        { amount: 120000, title: "Cam", stock: { qty: 3 } },
      ),
    ).toEqual([
      { key: "amount", before: "৳1,18,500", after: "৳1,20,000" },
      { key: "stock.qty", before: "4", after: "3" },
    ]);
  });
  it("handles created and deleted entries", () => {
    // The names of the changed parts are for the Owners' email only.
    expect(diffRows(null, { role: "writer", _changed: ["role"] })).toEqual([
      { key: "role", before: "—", after: "writer" },
    ]);
    expect(diffRows({ disabled: false }, { disabled: true })).toEqual([
      { key: "disabled", before: "false", after: "true" },
    ]);
  });
  it("shows the cash staff counted in taka (#2088)", () => {
    const after = { total: 1500, expected: 1500, in_hand: 1450, difference: -50 };
    expect(Object.entries(after).map(([k, v]) => show(k, v))).toEqual([
      "৳1,500",
      "৳1,500",
      "৳1,450",
      "-৳50",
    ]);
    expect(show("in_hand", "not counted")).toBe("not counted");
  });
  it("shows times in Dhaka time", () => {
    expect(show("starts_at", "2026-12-31T18:05:09.000Z")).toBe("1 Jan 2027, 00:05");
    expect(show("checked_at", "2026-12-31T18:05:09.000Z")).toBe("1 Jan 2027, 00:05:09");
    expect(show("checked_at", "2026-12-31T18:05:09.000Z", "bn")).toBe("1 জানুয়ারি 2027, 00:05:09");
    expect(
      diffRows({ ends_at: "2026-12-30T10:00:00.000Z" }, { ends_at: "2026-12-31T18:05:00Z" }, "bn"),
    ).toEqual([
      { key: "ends_at", before: "30 ডিসেম্বর 2026, 16:00", after: "1 জানুয়ারি 2027, 00:05" },
    ]);
  });
  it("leaves a text that is not a whole time as it is", () => {
    for (const text of ["not known", "5", "2026-12-31", "Shelf 2", "2026-99-99T00:00:00Z"]) {
      expect(show("kept_at", text)).toBe(text);
    }
  });
  it("shows lists as JSON and blanks as a dash", () => {
    expect(show("tags", ["a"])).toBe('["a"]');
    expect(show("note", "")).toBe("—");
  });
});

describe("auditExportUrl & activityLogUrl (#732)", () => {
  it("the Exports filter covers every export, not only this log's (issue 2524)", () => {
    const group = ACTION_GROUPS.find((g) => g.label.en === "Exports")!;
    expect(buildAuditFilters({ action: group.value })).toEqual({ action: { $like: "%.export" } });
  });

  it("builds /admin/audit/export with the exact active filters", () => {
    expect(auditExportUrl(NO_FILTERS)).toBe("/admin/audit/export");
    const url = auditExportUrl({
      action: "price.",
      entity_type: " product_variant ",
      entity_id: "variant_1",
      product_id: "",
      source: "medusa",
      support: "",
      from: "2026-12-03",
      to: "2026-12-10",
    });
    const params = new URLSearchParams(url.split("?")[1]);
    expect(url.startsWith("/admin/audit/export?")).toBe(true);
    expect(params.get("action")).toBe("price.");
    expect(params.get("entity_type")).toBe("product_variant");
    expect(params.get("entity_id")).toBe("variant_1");
    expect(params.get("source")).toBe("medusa");
    expect(params.get("from")).toBe("2026-12-03T00:00:00.000+06:00");
    expect(params.get("to")).toBe("2026-12-10T23:59:59.999+06:00");
  });

  it("links to the Activity log with entity_id and entry and parses them back", () => {
    const href = activityLogUrl({ entity_id: "order_1", entry: "aud_9" });
    expect(href).toBe("/app/settings/activity-log?entity_id=order_1&entry=aud_9");
    expect(filtersFromSearch("?entity_id=order_1&entry=aud_9&source=bad")).toEqual({
      filters: { ...NO_FILTERS, entity_id: "order_1", source: "" },
      entry: "aud_9",
    });
  });
});

describe("support access filter (issue 291)", () => {
  it("goes to the list, the file and back from the address", () => {
    const only = { ...NO_FILTERS, support: "true" as const };
    expect(auditQuery(only, 50, 0).breakglass).toBe("true");
    expect(auditExportUrl(only)).toBe("/admin/audit/export?breakglass=true");
    expect(filtersFromSearch("?breakglass=true").filters).toEqual(only);
    expect(filtersFromSearch("?breakglass=nope").filters).toEqual(NO_FILTERS);
  });
});

describe("a product with its variants and stock (issue 2443)", () => {
  it("goes to the list, the file and back from the product screen's link", () => {
    const only = { ...NO_FILTERS, product_id: "prod_1" };
    expect(auditQuery({ ...only, product_id: " prod_1 " }, 50, 0).product_id).toBe("prod_1");
    expect(auditExportUrl(only)).toBe("/admin/audit/export?product_id=prod_1");
    expect(filtersFromSearch("?product_id=prod_1").filters).toEqual(only);
  });
});
