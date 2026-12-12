import { describe, expect, it } from "vitest";
import {
  ownAlerts,
  requestName,
  waitingCount,
  type OwnAlert,
  type OwnRequest,
} from "../src/lib/own-demand.ts";

const alert = (status: OwnAlert["status"]): OwnAlert => ({
  id: status,
  kind: "stock",
  status,
  created_at: "2026-12-01T00:00:00Z",
  notified_at: null,
  product: null,
});

const request = (over: Partial<OwnRequest>): OwnRequest => ({
  id: "preq_1",
  product_text: null,
  quantity: 1,
  status: "open",
  created_at: "2026-12-01T00:00:00Z",
  product: null,
  ...over,
});

describe("own demand (issue 925)", () => {
  it("stock and price alerts are one list, newest first (issue 905)", () => {
    const row = alert("active");
    const list = ownAlerts({
      alerts: [{ ...row, id: "s1", created_at: "2026-12-01T00:00:00Z" }],
      price_alerts: [{ ...row, id: "p1", created_at: "2026-12-05T00:00:00Z", target_amount: 2700 }],
    });
    expect(list.map((a) => [a.id, a.kind, a.target_amount])).toEqual([
      ["p1", "price", 2700],
      ["s1", "stock", undefined],
    ]);
    // An older backend answer without price alerts is still a list.
    expect(ownAlerts({ alerts: [] })).toEqual([]);
  });

  it("the badge counts only alerts still waiting for stock", () => {
    expect(waitingCount([])).toBe(0);
    expect(
      waitingCount([alert("active"), alert("sending"), alert("notified"), alert("failed")]),
    ).toBe(1);
  });

  it("a request is named by its product, else by the shopper's words", () => {
    const product = { title: "Dome camera", handle: "dome", thumbnail: null };
    expect(requestName(request({ product, product_text: "ignored" }))).toBe("Dome camera");
    expect(requestName(request({ product_text: "64-port switch" }))).toBe("64-port switch");
    expect(requestName(request({}))).toBeNull();
  });
});
