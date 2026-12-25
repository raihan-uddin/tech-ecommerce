import matrix from "@technova/permissions/default-matrix.json";
import { SUPPORT_EXTRAS as SERVER_EXTRAS } from "../../../lib/rbac/matrix";
import {
  assignableRoles,
  canCant,
  canDuplicate,
  DENIED_CUSTOM_KEYS,
  inviteRoles,
  isLastActiveOwner,
  needsLocation,
  missingNeeds,
  PERMISSION_GROUPS,
  switchKey,
  rowActions,
  SUPPORT_DURATIONS,
  SUPPORT_EXTRAS,
  supportReasonOk,
  type RoleInfo,
  type StaffRow,
} from "../staff";

type MatrixRole = {
  name: RoleInfo["name"];
  description: RoleInfo["description"];
  permissions: string[];
};
const roles: RoleInfo[] = Object.entries(matrix.roles as Record<string, MatrixRole>).map(
  ([key, r]) => ({ key, ...r, is_default: true, base_role_key: null, mfa_required: false }),
);
const role = (key: string) => roles.find((r) => r.key === key)!;
const ownerMe = { role: "owner", permissions: role("owner").permissions };
const managerMe = { role: "manager", permissions: role("manager").permissions };
const supportMe = { role: "support_readonly", permissions: role("support_readonly").permissions };

const owner: StaffRow = { id: "u1", email: "o@x", role: "owner", disabled: false };
const owner2: StaffRow = { id: "u2", email: "o2@x", role: "owner", disabled: false };
const sales: StaffRow = { id: "u3", email: "s@x", role: "sales_showroom", disabled: false };
const accounts: StaffRow = { id: "u4", email: "a@x", role: "accounts", disabled: false };

describe("canCant (invite preview)", () => {
  it("matches the matrix for every default role", () => {
    for (const r of roles) {
      const { can, cannot } = canCant(r, "en");
      expect(can).toHaveLength(r.permissions.length);
      expect(can.length + cannot.length).toBe(matrix.keys.length);
    }
  });
  it("Writer can edit product text but cannot see cost (EN + বাংলা)", () => {
    const en = canCant(role("writer"), "en");
    expect(en.can).toContain("Edit product text, specs, photos and SEO fields");
    expect(en.cannot).toContain("View cost prices and margins");
    expect(canCant(role("writer"), "bn").cannot).toContain("কেনা দাম ও মার্জিন দেখা");
  });
});

describe("assignableRoles", () => {
  it("Owner may give any role", () => {
    expect(assignableRoles(ownerMe, roles)).toHaveLength(roles.length);
  });
  it("Manager may give Sales / Showroom and Warehouse / Stock only", () => {
    expect(
      assignableRoles(managerMe, roles)
        .map((r) => r.key)
        .sort(),
    ).toEqual(["sales_showroom", "warehouse_stock"]);
  });
  it("nobody is invited as Owner", () => {
    const keys = inviteRoles(assignableRoles(ownerMe, roles)).map((r) => r.key);
    expect(keys).not.toContain("owner");
    expect(keys).toHaveLength(roles.length - 1);
  });
  it("other roles may give none", () => {
    expect(assignableRoles(supportMe, roles)).toEqual([]);
  });
});

describe("last-Owner rule", () => {
  it("the only active Owner is locked", () => {
    expect(isLastActiveOwner(owner, [owner, sales])).toBe(true);
    const a = rowActions(owner, [owner, sales], ownerMe, "other");
    expect(a).toMatchObject({ changeRole: false, toggleActive: false });
    expect(a.note?.en).toMatch(/Owner role first/);
  });
  it("a second active Owner unlocks both", () => {
    expect(isLastActiveOwner(owner, [owner, owner2])).toBe(false);
    expect(rowActions(owner, [owner, owner2], ownerMe, "u2").toggleActive).toBe(true);
  });
  it("a switched-off Owner does not count", () => {
    expect(isLastActiveOwner(owner, [owner, { ...owner2, disabled: true }])).toBe(true);
  });
});

describe("rowActions", () => {
  it("nobody switches off their own account", () => {
    expect(rowActions(sales, [owner, owner2, sales], ownerMe, "u3").toggleActive).toBe(false);
  });
  it("Manager may change Sales staff only and never switches accounts", () => {
    expect(rowActions(sales, [owner, sales], managerMe, "m")).toMatchObject({
      changeRole: true,
      toggleActive: false,
    });
    expect(rowActions(accounts, [owner, accounts], managerMe, "m").changeRole).toBe(false);
  });
  it("read-only roles get no actions", () => {
    expect(rowActions(sales, [owner, sales], supportMe, "s")).toMatchObject({
      changeRole: false,
      toggleActive: false,
    });
  });
});

describe("own roles (#287)", () => {
  it("offers every key but the denied ones, once each, grouped by area", () => {
    const offered = PERMISSION_GROUPS.flat();
    expect([...offered, ...DENIED_CUSTOM_KEYS].sort()).toEqual([...matrix.keys].sort());
    for (const group of PERMISSION_GROUPS) {
      expect(new Set(group.map((k) => k.split(".")[0])).size).toBe(1);
    }
  });
  it("switching a change on switches its view on; switching the view off switches it off", () => {
    expect(switchKey([], "orders.create", true)).toEqual([
      "orders.create",
      "orders.view",
      "customers.view",
    ]);
    expect(switchKey(["orders.view", "orders.edit", "audit.view"], "orders.view", false)).toEqual([
      "audit.view",
    ]);
    expect(switchKey(["orders.view", "orders.edit"], "orders.edit", false)).toEqual([
      "orders.view",
    ]);
  });
  it("names what an older role lacks, once", () => {
    expect(missingNeeds(["orders.edit", "orders.fulfil", "audit.view"])).toEqual(["orders.view"]);
    expect(roles.flatMap((r) => missingNeeds(r.permissions))).toEqual([]);
  });
  it("the Owner and Developer roles have no copies", () => {
    expect(roles.filter((r) => !canDuplicate(r)).map((r) => r.key)).toEqual(["owner", "developer"]);
  });
});

describe("needsLocation (#752)", () => {
  it("requires a location only for Sales / Showroom and Warehouse / Stock", () => {
    expect(needsLocation(role("sales_showroom"))).toBe(true);
    expect(needsLocation(role("warehouse_stock"))).toBe(true);
    expect(needsLocation(role("owner"))).toBe(false);
    expect(needsLocation(role("manager"))).toBe(false);
    expect(needsLocation(role("writer"))).toBe(false);
    expect(needsLocation(role("accounts"))).toBe(false);
    expect(needsLocation(undefined)).toBe(false);
  });
  it("and for a copy of one of them, by the role it was copied from (#287)", () => {
    const copy = (base_role_key: string) => ({ key: "custom_1", base_role_key });
    expect(needsLocation(copy("sales_showroom"))).toBe(true);
    expect(needsLocation(copy("writer"))).toBe(false);
  });
});

describe("support access (issue 291)", () => {
  const dev: StaffRow = {
    id: "u9",
    email: "d@x",
    role: "developer",
    disabled: true,
    support: null,
  };
  const support = {
    started_at: "2026-12-24T06:00:00Z",
    ends_at: "2026-12-24T07:00:00Z",
    reason: "Import fails",
    granted_by: "u1",
    extras: [],
  };
  it("a Developer has no on/off switch: the Owner gives or ends support access", () => {
    expect(rowActions(dev, [owner, dev], ownerMe, "u1")).toEqual({
      changeRole: true,
      toggleActive: false,
      support: "give",
    });
    expect(rowActions({ ...dev, disabled: false, support }, [owner, dev], ownerMe, "u1")).toEqual({
      changeRole: false, // the server refuses it while support access runs
      toggleActive: false,
      support: "end",
    });
  });
  it("others get no action on it", () => {
    for (const me of [managerMe, supportMe]) {
      expect(rowActions(dev, [owner, dev], me, "m")).toEqual({
        changeRole: false,
        toggleActive: false,
      });
    }
  });
  it("offers the same extras as the server, none of them part of the role, never refunds", () => {
    expect(SUPPORT_EXTRAS).toEqual([...SERVER_EXTRAS]);
    for (const key of SUPPORT_EXTRAS) expect(role("developer").permissions).not.toContain(key);
    expect(SUPPORT_EXTRAS).not.toContain("refunds.create");
    expect(SUPPORT_DURATIONS.map((d) => d.value)).toEqual(["1h", "24h", "72h"]);
  });
  it("the reason has 10 to 500 characters, spaces around it not counted", () => {
    expect(supportReasonOk("   short    ")).toBe(false);
    expect(supportReasonOk("Import fails")).toBe(true);
    expect(supportReasonOk("x".repeat(501))).toBe(false);
  });
});
