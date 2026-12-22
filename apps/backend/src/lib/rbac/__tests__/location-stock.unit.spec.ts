import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";
import type { StaffAccess } from "../../../modules/staff-rbac/service";
import { outsideOwnLocation, satisfies } from "../guard";
import { MATRIX } from "../matrix";
import { findRule, paramsOf, resolveNeed } from "../route-table";

// Location scope on stock writes (issue 1541): every way a request can name a location, decided
// by the route table and the guard. The HTTP tests (integration-tests/http/location-scope-stock)
// cover the same routes end to end.

const OWN = "sloc_own";
const OTHER = "sloc_other";

const access = (role: string, location_id: string | null = null): StaffAccess => ({
  role,
  permissions: MATRIX.roles[role]!.permissions,
  disabled: false,
  location_id,
});
const scoped = access("warehouse_stock", OWN);

/** Inventory levels a request may name by id, or through their item. */
const LEVELS = [
  { id: "ilev_own", inventory_item_id: "iitem_1", location_id: OWN },
  { id: "ilev_other", inventory_item_id: "iitem_1", location_id: OTHER },
  { id: "ilev_only_own", inventory_item_id: "iitem_2", location_id: OWN },
];
const scope = {
  resolve: (key: string) => {
    if (key !== Modules.INVENTORY) throw new Error(`unexpected ${key}`);
    return {
      listInventoryItems: async ({ id }: { id: string[] }) =>
        [...new Set(LEVELS.map((l) => l.inventory_item_id))]
          .filter((i) => id.includes(i))
          .map((i) => ({ id: i })),
      listInventoryLevels: async (filter: { id?: string[]; inventory_item_id?: string }) =>
        LEVELS.filter((l) =>
          filter.id ? filter.id.includes(l.id) : l.inventory_item_id === filter.inventory_item_id,
        ),
    };
  },
} as unknown as MedusaContainer;

async function allowed(who: StaffAccess, method: string, path: string, body: unknown = {}) {
  const rule = findRule(method, path);
  if (!rule) throw new Error(`no rule for ${method} ${path}`);
  const need = await resolveNeed(rule.need, { body, params: paramsOf(rule.path, path), scope });
  return satisfies(who, need);
}

describe("stock writes at a location (issue 1541)", () => {
  const item = "/admin/inventory-items/iitem_1";

  it("path: a level at another location is refused, at their own allowed", async () => {
    for (const method of ["POST", "DELETE"]) {
      expect(await allowed(scoped, method, `${item}/location-levels/${OTHER}`)).toBe(false);
      expect(await allowed(scoped, method, `${item}/location-levels/${OWN}`)).toBe(true);
    }
  });

  it("body: creating a level or an item with levels names the location", async () => {
    const level = (location_id: unknown) => ({ location_id, stocked_quantity: 3 });
    expect(await allowed(scoped, "POST", `${item}/location-levels`, level(OTHER))).toBe(false);
    expect(await allowed(scoped, "POST", `${item}/location-levels`, level(OWN))).toBe(true);
    const newItem = (...ids: string[]) => ({ sku: "X", location_levels: ids.map(level) });
    expect(await allowed(scoped, "POST", "/admin/inventory-items", newItem(OWN, OTHER))).toBe(
      false,
    );
    expect(await allowed(scoped, "POST", "/admin/inventory-items", newItem(OWN))).toBe(true);
    // An item without levels names no location: allowed as before.
    expect(await allowed(scoped, "POST", "/admin/inventory-items", { sku: "X" })).toBe(true);
  });

  it("batch: every create, update and delete entry is checked, on both batch routes", async () => {
    for (const path of [
      `${item}/location-levels/batch`,
      "/admin/inventory-items/location-levels/batch",
    ]) {
      const row = (location_id: string) => ({ inventory_item_id: "iitem_1", location_id });
      expect(await allowed(scoped, "POST", path, { create: [row(OWN), row(OTHER)] })).toBe(false);
      expect(await allowed(scoped, "POST", path, { update: [row(OTHER)] })).toBe(false);
      expect(await allowed(scoped, "POST", path, { delete: ["ilev_other"] })).toBe(false);
      expect(await allowed(scoped, "POST", path, { delete: ["ilev_own", "ilev_other"] })).toBe(
        false,
      );
      expect(
        await allowed(scoped, "POST", path, {
          create: [row(OWN)],
          update: [row(OWN)],
          delete: ["ilev_own"],
        }),
      ).toBe(true);
    }
  });

  it("batch update by level id: the level's own location counts, not the one sent with it", async () => {
    // Medusa lets an update entry's id override the (item, location) it would update.
    for (const path of [
      `${item}/location-levels/batch`,
      "/admin/inventory-items/location-levels/batch",
    ]) {
      const update = (id: unknown) => ({
        update: [{ id, inventory_item_id: "iitem_1", location_id: OWN, stocked_quantity: 1 }],
      });
      expect(await allowed(scoped, "POST", path, update("ilev_other"))).toBe(false);
      expect(await allowed(scoped, "POST", path, update("ilev_missing"))).toBe(false);
      expect(await allowed(scoped, "POST", path, update(42))).toBe(false);
      expect(await allowed(scoped, "POST", path, update("ilev_own"))).toBe(true);
      expect(await allowed(scoped, "POST", path, { update: "not a list" })).toBe(false);
    }
  });

  it("deleting an item: refused while it has stock at another location", async () => {
    expect(await allowed(scoped, "DELETE", "/admin/inventory-items/iitem_1")).toBe(false);
    expect(await allowed(scoped, "DELETE", "/admin/inventory-items/iitem_2")).toBe(true);
    // An item that cannot be found is unknown: refused (security review of PR 1550).
    expect(await allowed(scoped, "DELETE", "/admin/inventory-items/iitem_none")).toBe(false);
    // An encoded id is the item the router hands Medusa: iitem%5F1 is iitem_1.
    expect(await allowed(scoped, "DELETE", "/admin/inventory-items/iitem%5F1")).toBe(false);
    expect(await allowed(scoped, "DELETE", "/admin/inventory-items/iitem%5F2")).toBe(true);
    expect(
      await allowed(access("warehouse_stock"), "DELETE", "/admin/inventory-items/iitem_1"),
    ).toBe(true);
  });

  it("fails closed: a location it cannot read is refused for location-scoped staff", async () => {
    const batch = "/admin/inventory-items/location-levels/batch";
    for (const body of [
      { delete: ["ilev_missing"] }, // no such level: its location is unknown
      { delete: "ilev_own" }, // not a list
      { delete: [42] },
      { create: [{ inventory_item_id: "iitem_1", location_id: 7 }] },
      { create: [{ inventory_item_id: "iitem_1", location_id: [OWN, OTHER] }] },
    ]) {
      expect(await allowed(scoped, "POST", batch, body)).toBe(false);
    }
    expect(await allowed(scoped, "POST", `${item}/location-levels`, { location_id: "" })).toBe(
      false,
    );
  });

  it("unscoped staff and the Owner keep full access; the keys still apply", async () => {
    const other = `${item}/location-levels/${OTHER}`;
    expect(await allowed(access("warehouse_stock"), "POST", other)).toBe(true);
    expect(await allowed(access("manager"), "POST", other)).toBe(true);
    expect(await allowed(access("owner"), "POST", other)).toBe(true);
    // Without stock.edit, the own location does not help.
    expect(await allowed(access("writer"), "POST", `${item}/location-levels/${OWN}`)).toBe(false);
  });

  it("one rule for invites and stock: staff.manage is never limited", () => {
    expect(outsideOwnLocation(scoped, OTHER)).toBe(true);
    expect(outsideOwnLocation(scoped, OWN)).toBe(false);
    expect(outsideOwnLocation(access("warehouse_stock"), OTHER)).toBe(false);
    expect(outsideOwnLocation({ ...access("owner"), location_id: OWN }, OTHER)).toBe(false);
  });
});
