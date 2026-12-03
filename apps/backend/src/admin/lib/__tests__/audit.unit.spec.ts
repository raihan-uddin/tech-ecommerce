import { auditQuery, diffRows, NO_FILTERS, show } from "../audit";

describe("auditQuery", () => {
  it("sends only the filters that are set", () => {
    expect(auditQuery(NO_FILTERS, 50, 0)).toEqual({
      action: undefined,
      entity_type: undefined,
      entity_id: undefined,
      source: undefined,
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
        source: "medusa",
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
    expect(diffRows(null, { role: "writer" })).toEqual([
      { key: "role", before: "—", after: "writer" },
    ]);
    expect(diffRows({ disabled: false }, { disabled: true })).toEqual([
      { key: "disabled", before: "false", after: "true" },
    ]);
  });
  it("shows lists as JSON and blanks as a dash", () => {
    expect(show("tags", ["a"])).toBe('["a"]');
    expect(show("note", "")).toBe("—");
  });
});
