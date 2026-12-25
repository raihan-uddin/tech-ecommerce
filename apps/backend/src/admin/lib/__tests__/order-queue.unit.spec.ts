import {
  COD_CALL_FILTER,
  dateBounds,
  exportUrl,
  itemsLine,
  labelRows,
  leftToPack,
  leftToPackText,
  notPackedText,
  toSendText,
  NO_FILTERS,
  packable,
  pagerCount,
  partlySentText,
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
  to_send: false,
  parcel_waiting: !toPack,
  earlier_parcel: false,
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

  it("a limited role's pager stops at row 200; others see every row", () => {
    expect(pagerCount(730, true)).toBe(200);
    expect(pagerCount(120, true)).toBe(120);
    expect(pagerCount(730, false)).toBe(730);
  });

  it("a limited role's date boxes allow 31 days at most, both ends included", () => {
    expect(dateBounds({ from: "2026-12-01", to: "" }, true)).toEqual({
      fromMin: undefined,
      fromMax: undefined,
      toMin: "2026-12-01",
      toMax: "2026-12-31",
    });
    expect(dateBounds({ from: "", to: "2026-12-04" }, true)).toMatchObject({
      fromMin: "2026-11-04",
      fromMax: "2026-12-04",
    });
    expect(dateBounds({ from: "2026-01-01", to: "2026-12-04" }, false)).toEqual({
      fromMin: undefined,
      fromMax: "2026-12-04",
      toMin: "2026-01-01",
      toMax: undefined,
    });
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

  it("a row with a parcel still to send says how much is left (issue 2090)", () => {
    const left = {
      ...row("a", 2),
      to_pack: [...row("a", 2).to_pack, { id: "item_x", quantity: 1 }],
    };
    expect(leftToPack(left)).toBe(3);
    expect(leftToPackText(3)).toEqual({ en: "3 left to pack", bn: "3টি প্যাক করা বাকি" });
  });

  it("the bulk question says how many chosen orders are partly sent already", () => {
    const whole = row("a", 1);
    const rest = { ...row("b", 1), status: "shipped" as const, to_send: true };
    expect(partlySentText([whole])).toBeNull();
    expect(partlySentText([whole, rest, { ...rest, id: "c" }])?.en).toMatch(/^2 of them already/);
  });

  it("a pickup order's rest is to pack, not to send", () => {
    expect(toSendText({ delivery: "inside_dhaka" })).toEqual({
      en: "Parcel to send",
      bn: "পার্সেল পাঠাতে হবে",
    });
    expect(toSendText({ delivery: "pickup" })).toEqual({
      en: "Products to pack",
      bn: "পণ্য প্যাক করতে হবে",
    });
  });

  it("after a bulk pack the first refusal is told with its order number", () => {
    const reason = { en: "No stock.", bn: "স্টক নেই।" };
    expect(notPackedText(1, 1042, reason)).toEqual({
      en: "1 could not be packed. Order #1042: No stock.",
      bn: "1টি অর্ডার প্যাক করা যায়নি। অর্ডার #1042: স্টক নেই।",
    });
    expect(notPackedText(3, 1042, reason).en).toBe(
      "3 could not be packed. Order #1042: No stock. Open those orders to see why.",
    );
  });

  it("labels print for a row with a parcel packed or on its way, whatever its status", () => {
    const replacement = { ...row("a", 0), status: "delivered" as const, parcel_waiting: true };
    const done = { ...row("b", 0), status: "delivered" as const, parcel_waiting: false };
    const fresh = row("c", 1);
    expect(labelRows([replacement, done, fresh])).toEqual([
      { id: "a", status: "packed" },
      { id: "b", status: "delivered" },
      { id: "c", status: "new" },
    ]);
  });

  it("filters offer 'not called yet' and every call result; the tabs have every status", () => {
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
      "returns",
      "cancelled",
    ]);
  });
});
