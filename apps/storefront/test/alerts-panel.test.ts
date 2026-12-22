import { describe, expect, it } from "vitest";
import {
  ALERTS_PANEL_LIMIT,
  alertCancelReturn,
  ownAlerts,
  waitingCount,
} from "../src/lib/own-demand.ts";

// The account dashboard's alerts panel (issue 789, part 3).

describe("alertCancelReturn", () => {
  it("back to the dashboard only when cancelled from its panel", () => {
    expect(alertCancelReturn("dashboard")).toBe("dashboard");
    for (const v of [null, undefined, "", "alerts", "/evil", "https://evil.test"]) {
      expect(alertCancelReturn(v)).toBe("alerts");
    }
  });
});

describe("the panel's alerts", () => {
  const at = (n: number) => `2026-12-${String(10 + n).padStart(2, "0")}T00:00:00.000Z`;
  const row = (id: string, n: number, status: "active" | "sending" | "notified" | "failed") => ({
    id,
    status,
    created_at: at(n),
    notified_at: null,
    product: null,
  });
  it("stock and price alerts as one list, newest first; only waiting ones count", () => {
    const list = ownAlerts({
      alerts: [row("s1", 1, "active"), row("s2", 3, "sending"), row("s3", 5, "notified")],
      price_alerts: [{ ...row("p1", 4, "active"), target_amount: 900 }, row("p2", 2, "failed")],
    });
    expect(list.map((a) => a.id)).toEqual(["s3", "p1", "s2", "p2", "s1"]);
    expect(list.find((a) => a.id === "p1")?.kind).toBe("price");
    // A re-armed alert is `active` again; one the email job holds (`sending`) cannot be cancelled.
    expect(waitingCount(list)).toBe(2);
    expect(ALERTS_PANEL_LIMIT).toBe(5);
  });
});
