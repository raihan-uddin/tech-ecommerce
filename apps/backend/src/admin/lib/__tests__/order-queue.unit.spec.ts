import {
  COD_CALL_FILTER,
  exportUrl,
  itemsLine,
  NO_FILTERS,
  packable,
  QUEUE_TABS,
  type QueueRow,
} from "../order-queue";

const row = (id: string, toPack: number): QueueRow => ({
  id,
  display_id: 1,
  created_at: "2026-12-04T06:00:00.000Z",
  customer: null,
  phone: null,
  district: null,
  items: [],
  total: 0,
  payment: "cod",
  paid: false,
  cod_call: null,
  delivery: "inside_dhaka",
  courier: null,
  tracking_number: null,
  status: toPack ? "new" : "packed",
  to_pack: toPack ? [{ id: `item_${id}`, quantity: toPack }] : [],
});

describe("order queue screen helpers", () => {
  it("the export link carries the filters in use, and no empty ones", () => {
    expect(exportUrl(NO_FILTERS)).toBe("/admin/order-queue/export");
    expect(
      exportUrl({
        ...NO_FILTERS,
        tab: "new",
        payment: "cod",
        from: "2026-12-01",
        district: "Cox's Bazar",
      }),
    ).toBe("/admin/order-queue/export?tab=new&payment=cod&district=Cox%27s+Bazar&from=2026-12-01");
  });

  it("only chosen orders with lines left are packed", () => {
    const rows = [row("a", 2), row("b", 0), row("c", 1)];
    expect(packable(rows, new Set(["a", "b"])).map((r) => r.id)).toEqual(["a"]);
    expect(packable(rows, new Set())).toEqual([]);
  });

  it("the item line is cut with a count of what is left out", () => {
    const items = ["Camera", "NVR", "Cable"].map((title, i) => ({ title, quantity: i + 1 }));
    expect(itemsLine(items)).toBe("1 x Camera, 2 x NVR +1");
    expect(itemsLine(items.slice(0, 1))).toBe("1 x Camera");
  });

  it("filters offer 'not called yet' and every call result; there is no Returns tab yet", () => {
    expect(COD_CALL_FILTER.map((c) => c.value)).toEqual([
      "none",
      "confirmed",
      "no_answer",
      "call_again",
      "cancel_requested",
    ]);
    expect(QUEUE_TABS.map((x) => x.tab)).toEqual([
      "all",
      "new",
      "paid",
      "packed",
      "shipped",
      "delivered",
      "cancelled",
    ]);
  });
});
