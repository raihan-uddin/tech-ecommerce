import { describe, expect, it } from "vitest";
import {
  actionLabel,
  attentionRows,
  catalogueRows,
  dayLine,
  greeting,
  healthRows,
  homeRights,
  oldAdminPage,
  systemProblems,
  timeAgo,
  queueRange,
  todayTiles,
  type Queue,
  type QueueCounts,
  type SystemStatus,
} from "../src/lib/home.ts";

const old = (path: `/${string}`) => oldAdminPage("shop.example", path);

describe("oldAdminPage", () => {
  it("links to the old admin on admin.<domain>/app, in a new tab", () => {
    expect(oldAdminPage("shop.example", "/reviews")).toEqual({
      href: "https://admin.shop.example/app/reviews",
      external: true,
    });
  });

  it("gives nothing without a valid host", () => {
    expect(oldAdminPage("", "/reviews")).toBeNull();
    expect(oldAdminPage("evil.com/x", "/reviews")).toBeNull();
    expect(oldAdminPage("a..b", "/reviews")).toBeNull();
  });
});

describe("homeRights", () => {
  it("hides the parts whose rail item the shop hid", () => {
    const all = ["catalogue.view", "catalogue.edit", "orders.view", "audit.view"];
    expect(homeRights(all, [])).toEqual(all);
    expect(homeRights(all, ["/products", "/orders"])).toEqual(["audit.view"]);
  });
});

describe("greeting and dayLine use Dhaka time", () => {
  it("says morning, afternoon or evening by the hour in Dhaka", () => {
    expect(greeting(new Date("2027-01-01T03:00:00Z"))).toBe("Good morning"); // 09:00
    expect(greeting(new Date("2027-01-01T08:00:00Z"))).toBe("Good afternoon"); // 14:00
    expect(greeting(new Date("2027-01-01T12:00:00Z"))).toBe("Good evening"); // 18:00
    expect(greeting(new Date("2027-01-01T20:00:00Z"))).toBe("Good morning"); // 02:00 next day
  });

  it("names the Dhaka day", () => {
    expect(dayLine(new Date("2027-01-01T20:00:00Z"))).toBe("Saturday 2 January");
  });
});

describe("todayTiles", () => {
  const q = (counts: QueueCounts): Queue => ({ counts });

  it("shows orders to confirm, pack and send, and cash to settle, each linking to its old screen", () => {
    const tiles = todayTiles(
      q({ new: 4, paid: 2, packed: 7 }),
      q({ packed: 2 }),
      { orders: [{ amount: 1500 }, { amount: 250000 }, { amount: null }] },
      old,
    );
    // Store pickups are left out of Packed: 7 packed, 2 of them pickups.
    expect(tiles.map((t) => [t.id, t.count])).toEqual([
      ["new", 4],
      ["paid", 2],
      ["packed", 5],
      ["cash", 3],
    ]);
    expect(tiles[0]!.link?.href).toBe("https://admin.shop.example/app/order-queue");
    // Only amounts the records know are added: the total is a floor, and one is to check.
    expect(tiles[3]!.value).toBe("At least ৳2,51,500");
    expect(tiles[3]!.hint).toBe("3 delivered orders · 1 to check");
    expect(tiles[3]!.link?.href).toBe("https://admin.shop.example/app/cash-on-delivery");
  });

  it("never shows ৳0 when no amount is known", () => {
    const [cash] = todayTiles(null, null, { orders: [{ amount: null }, { amount: null }] }, old);
    expect(cash!.value).toBe("Amount unknown");
    expect(cash!.hint).toBe("2 delivered orders · 2 to check");
    const [all] = todayTiles(null, null, { orders: [{ amount: 900 }] }, old);
    expect(all!.value).toBe("৳900");
  });

  it("leaves out what the role did not read, and Packed without the pickup read", () => {
    expect(todayTiles(null, null, { orders: [] }, old).map((t) => t.id)).toEqual(["cash"]);
    expect(todayTiles(q({}), q({}), null, old).map((t) => [t.id, t.count])).toEqual([
      ["new", 0],
      ["paid", 0],
      ["packed", 0],
    ]);
    expect(todayTiles(q({ packed: 3 }), null, null, old).map((t) => t.id)).toEqual(["new", "paid"]);
  });
});

describe("queueRange", () => {
  it("says which orders the counts cover, and the cap", () => {
    expect(queueRange({ counts: {}, from: "2026-12-02", to: "2027-01-01" })).toBe(
      "Orders placed 2 Dec – 1 Jan",
    );
    expect(queueRange({ counts: {}, capped: true })).toBe("All orders · newest 1,000 orders only");
  });
});

const healthy: SystemStatus = {
  parts: { database: "ok", redis: "ok", search: "ok", email: "ok", storage: "ok", purge: "ok" },
  emails: { failed: 0 },
  order_alerts: true,
};

describe("attentionRows", () => {
  it("lists only kinds with something waiting, most urgent first", () => {
    const rows = attentionRows(
      {
        unsettled: { payments: [1], unclear_refunds: [], notes: [1, 2] },
        system: healthy,
        reviews: { count: 3 },
        questions: { count: 1 },
        demand: { requests_open: 0, alerts_active: 5 },
        checks: 2,
        reorder: { count: 6 },
      },
      old,
    );
    expect(rows.map((r) => [r.id, r.count])).toEqual([
      ["unsettled", 3],
      ["reviews", 4],
      ["checks", 2],
      ["reorder", 6],
    ]);
    expect(rows[1]!.label).toBe("3 reviews · 1 question waiting");
    expect(rows[2]!.link?.href).toBe(
      "https://admin.shop.example/app/products-overview?tab=needs_check",
    );
  });

  it("is empty when nothing waits or nothing was read", () => {
    expect(attentionRows({}, old)).toEqual([]);
    expect(
      attentionRows({ checks: 0, demand: { requests_open: 0, alerts_active: 0 } }, old),
    ).toEqual([]);
  });
});

describe("a failed review or question read", () => {
  it("is left out of the label, never shown as 0", () => {
    const [row] = attentionRows({ reviews: { count: 3 }, questions: null }, old);
    expect(row!.label).toBe("3 reviews waiting");
    const [q] = attentionRows({ reviews: null, questions: { count: 1 } }, old);
    expect(q!.label).toBe("1 question waiting");
  });
});

describe("systemProblems", () => {
  it("counts parts down, failed emails and no one getting order alerts", () => {
    expect(systemProblems(healthy)).toBe(0);
    expect(
      systemProblems({
        parts: { ...healthy.parts, redis: "down", search: "not_configured" },
        emails: { failed: 2 },
        order_alerts: false,
      }),
    ).toBe(3);
  });
});

describe("catalogueRows", () => {
  it("shows each gap the overview counted, linking to the filtered list", () => {
    const rows = catalogueRows(
      {
        all: 40,
        no_price: 3,
        needs_photo: 5,
        missing_seo: 0,
        draft: 2,
        out_of_stock: 1,
        low_stock: 4,
      },
      old,
    );
    expect(rows.map((r) => [r.id, r.count, r.link?.href])).toEqual([
      ["no_price", 3, "/catalogue?noprice=1"],
      ["needs_photo", 5, "https://admin.shop.example/app/products-overview?tab=needs_photo"],
      ["missing_seo", 0, "/catalogue?tab=missing_seo"],
      ["out_of_stock", 1, "/catalogue?tab=out_of_stock"],
      ["low_stock", 4, "/catalogue?tab=low_stock"],
      ["draft", 2, "/catalogue?tab=draft"],
    ]);
    expect(rows.find((r) => r.id === "missing_seo")!.tone).toBe("success");
  });

  it("has no stock rows when the overview sent no stock counts", () => {
    const ids = catalogueRows({ all: 1, no_price: 0, missing_seo: 0, draft: 0 }, old).map(
      (r) => r.id,
    );
    expect(ids).toEqual(["no_price", "missing_seo", "draft"]);
  });
});

describe("healthRows", () => {
  it("names each part and its state in plain words", () => {
    const rows = healthRows({
      ...healthy,
      parts: { ...healthy.parts, purge: "down", search: "not_configured" },
    });
    expect(rows.find((r) => r.id === "purge")).toMatchObject({ state: "Down", tone: "danger" });
    expect(rows.find((r) => r.id === "search")).toMatchObject({
      state: "Not set up",
      tone: "muted",
    });
    expect(rows.find((r) => r.id === "database")).toMatchObject({
      state: "Working",
      tone: "success",
    });
  });
});

describe("activity", () => {
  it("turns an action key into words", () => {
    expect(actionLabel("price.update")).toBe("Price update");
    expect(actionLabel("order.cod_call")).toBe("Order cod call");
  });

  it("says how long ago", () => {
    const now = new Date("2027-01-01T12:00:00Z");
    expect(timeAgo("2027-01-01T11:59:40Z", now)).toBe("just now");
    expect(timeAgo("2027-01-01T11:55:00Z", now)).toBe("5 min ago");
    expect(timeAgo("2027-01-01T09:00:00Z", now)).toBe("3 h ago");
    expect(timeAgo("2026-12-30T12:00:00Z", now)).toBe("2 days ago");
  });
});

describe("without an old admin to open (no valid shop host)", () => {
  const none = () => null;

  it("still shows the day's numbers, without links", () => {
    const tiles = todayTiles(
      { counts: { new: 1 } },
      { counts: {} },
      { orders: [{ amount: 100 }] },
      none,
    );
    expect(tiles.map((t) => [t.id, t.count, t.link])).toEqual([
      ["new", 1, null],
      ["paid", 0, null],
      ["packed", 0, null],
      ["cash", 1, null],
    ]);
    expect(tiles[3]!.hint).toBe("1 delivered order");
  });

  it("still lists what waits, without an Open link", () => {
    const rows = attentionRows({ reviews: { count: 2 }, checks: 1 }, none);
    expect(rows.map((r) => [r.id, r.count, r.link])).toEqual([
      ["reviews", 2, null],
      ["checks", 1, null],
    ]);
  });

  it("keeps the No photo count; the new list's rows keep their links", () => {
    const rows = catalogueRows({ no_price: 1, needs_photo: 4 }, none);
    expect(rows.map((r) => [r.id, r.count, r.link])).toEqual([
      ["no_price", 1, { href: "/catalogue?noprice=1" }],
      ["needs_photo", 4, null],
    ]);
  });
});
