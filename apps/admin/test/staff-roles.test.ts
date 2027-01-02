import { describe, expect, it } from "vitest";
import { allowedRoute } from "../src/lib/admin-api.ts";
import { ApiError } from "../src/lib/api-state.ts";
import {
  displayName,
  inviteBody,
  inviteLink,
  inviteRoles,
  isLastActiveOwner,
  mayOpen,
  roleBody,
  rowActions,
  staffError,
  waitingInvites,
  type RoleInfo,
  type StaffRow,
} from "../src/lib/staff-roles.ts";
import { readClaims } from "../src/lib/token.ts";

const role = (key: string, base: string | null = null): RoleInfo => ({
  key,
  name: { en: key },
  base_role_key: base,
});
const ROLES = [
  role("owner"),
  role("manager"),
  role("sales_showroom"),
  role("warehouse_stock"),
  role("showroom_uttara", "sales_showroom"),
  role("developer"),
];
const row = (id: string, r: string | null, disabled = false): StaffRow => ({
  id,
  email: `${id}@example.com`,
  role: r,
  disabled,
});
const OWNER = ["staff.manage", "staff.invite_limited"];
const MANAGER = ["staff.invite_limited"];

describe("who sees Settings → Staff and what they may give", () => {
  it("opens for staff.manage or staff.invite_limited only", () => {
    expect(mayOpen(OWNER)).toBe(true);
    expect(mayOpen(MANAGER)).toBe(true);
    expect(mayOpen(["orders.view", "settings.edit"])).toBe(false);
  });

  it("nobody is invited as Owner; a Manager invites Sales and Warehouse only", () => {
    expect(inviteRoles(OWNER, ROLES).map((r) => r.key)).toEqual([
      "manager",
      "sales_showroom",
      "warehouse_stock",
      "showroom_uttara",
      "developer",
    ]);
    expect(inviteRoles(MANAGER, ROLES).map((r) => r.key)).toEqual([
      "sales_showroom",
      "warehouse_stock",
    ]);
    expect(inviteRoles(["orders.view"], ROLES)).toEqual([]);
  });
});

describe("rowActions", () => {
  const staff = [row("a", "owner"), row("b", "owner", true), row("c", "sales_showroom")];

  it("the last active Owner can neither lose the role nor be switched off", () => {
    expect(isLastActiveOwner(staff[0]!, staff)).toBe(true);
    expect(rowActions(staff[0]!, staff, OWNER, "z")).toEqual({
      changeRole: false,
      toggle: false,
      note: "lastOwner",
    });
    const two = [...staff, row("d", "owner")];
    expect(rowActions(two[0]!, two, OWNER, "z")).toEqual({ changeRole: true, toggle: true });
  });

  it("role changes and switching off are the Owner's; never your own switch", () => {
    expect(rowActions(staff[2]!, staff, OWNER, "a")).toEqual({ changeRole: true, toggle: true });
    expect(rowActions(staff[2]!, staff, OWNER, "c")).toEqual({ changeRole: true, toggle: false });
    expect(rowActions(staff[2]!, staff, MANAGER, "a")).toEqual({
      changeRole: false,
      toggle: false,
    });
  });

  it("a Developer account is handled through support access in the old admin", () => {
    expect(rowActions(row("x", "developer", true), staff, OWNER, "a")).toEqual({
      changeRole: false,
      toggle: false,
      note: "developer",
    });
  });
});

describe("forms", () => {
  it("an invite needs a full email, an offered role, and a place for a showroom role", () => {
    const offered = inviteRoles(OWNER, ROLES);
    expect(
      inviteBody({ email: " New@Example.com ", role: "manager", location: "" }, offered),
    ).toEqual({ email: "new@example.com", role: "manager" });
    expect(inviteBody({ email: "new@example", role: "manager", location: "" }, offered)).toBeNull();
    expect(inviteBody({ email: "a@b.co", role: "owner", location: "" }, offered)).toBeNull();
    expect(
      inviteBody({ email: "a@b.co", role: "showroom_uttara", location: "" }, offered),
    ).toBeNull();
    expect(
      inviteBody({ email: "a@b.co", role: "showroom_uttara", location: "sloc_1" }, offered),
    ).toEqual({ email: "a@b.co", role: "showroom_uttara", location_id: "sloc_1" });
    // A place chosen for another role is not sent.
    expect(inviteBody({ email: "a@b.co", role: "manager", location: "sloc_1" }, offered)).toEqual({
      email: "a@b.co",
      role: "manager",
    });
  });

  it("a role change sends a place only with a showroom or warehouse role", () => {
    expect(roleBody({ role: "manager", location: "sloc_1" }, ROLES)).toEqual({ role: "manager" });
    expect(roleBody({ role: "warehouse_stock", location: "" }, ROLES)).toBeNull();
    expect(roleBody({ role: "warehouse_stock", location: "sloc_1" }, ROLES)).toEqual({
      role: "warehouse_stock",
      location_id: "sloc_1",
    });
    expect(roleBody({ role: "nope", location: "" }, ROLES)).toBeNull();
  });
});

describe("invites", () => {
  it("the copied link is Medusa's own invite page on admin.<domain>, as the old admin copies it", () => {
    expect(inviteLink("shop.example", "fake.invite_link")).toBe(
      "https://admin.shop.example/app/invite?token=fake.invite_link",
    );
    expect(inviteLink("shop.example", "short")).toBeNull();
    expect(inviteLink("shop.example", "abcdefghijk&next=https://evil.example")).toBeNull();
    expect(inviteLink("evil.example/x", "abcdefghijklmn")).toBeNull();
  });

  it("lists the waiting ones only, soonest to expire first", () => {
    const at = (d: string) => `2027-01-${d}T10:00:00.000Z`;
    const list = waitingInvites([
      { id: "1", email: "a@x.co", accepted: false, expires_at: at("09") },
      { id: "2", email: "b@x.co", accepted: true, expires_at: at("03") },
      { id: "3", email: "c@x.co", accepted: false, expires_at: at("04") },
    ]);
    expect(list.map((i) => i.id)).toEqual(["3", "1"]);
  });
});

it("failed changes get the screen's own sentence, never the API's words", () => {
  expect(staffError(new ApiError(403))).toBe("forbidden");
  expect(staffError(new ApiError(400, "internal words"))).toBe("invalid");
  expect(staffError(new ApiError(404))).toBe("gone");
  expect(staffError(new ApiError(503))).toBe("unavailable");
  expect(staffError(new Error("x"))).toBe("unavailable");
});

it("displayName falls back to the email", () => {
  expect(displayName({ email: "a@x.co", first_name: "Rahim", last_name: null })).toBe("Rahim");
  expect(displayName({ email: "a@x.co" })).toBe("a@x.co");
});

it("readClaims gives the token's actor id, for what the page draws only", () => {
  const part = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const token = `${part({ alg: "none" })}.${part({ iat: 1, actor_id: "user_1" })}.sig`;
  expect(readClaims(token)?.actor_id).toBe("user_1");
  const none = `${part({ alg: "none" })}.${part({ iat: 1, actor_id: 7 })}.sig`;
  expect(readClaims(none)?.actor_id).toBeUndefined();
});

describe("the pass-through for Settings → Staff", () => {
  const USER = "user_01JG3Z8Q4W5E6R7T8Y9W0V1000";
  const INVITE = "invite_01JG3Z8Q4W5E6R7T8Y9W0V1000";

  it("forwards the old admin's staff routes with their own methods only", () => {
    const ok: [string, string][] = [
      ["GET", "/admin/staff"],
      ["GET", "/admin/roles"],
      ["GET", "/admin/stock-locations"],
      ["GET", "/admin/staff/invites"],
      ["POST", "/admin/staff/invites"],
      ["POST", `/admin/staff/invites/${INVITE}/link`],
      ["GET", "/admin/invites"],
      ["POST", `/admin/invites/${INVITE}/resend`],
      ["DELETE", `/admin/invites/${INVITE}`],
      ["POST", `/admin/users/${USER}/role`],
      ["POST", `/admin/users/${USER}/disable`],
      ["POST", `/admin/users/${USER}/enable`],
    ];
    for (const [method, path] of ok) expect(allowedRoute(method, path), path).not.toBeNull();
  });

  it("refuses the rest of the staff API: roles' rights, core users and invites, other ids", () => {
    const no: [string, string][] = [
      ["POST", "/admin/staff"],
      ["POST", "/admin/roles"],
      ["POST", "/admin/roles/owner/permissions"],
      ["POST", "/admin/invites"],
      ["POST", `/admin/invites/${INVITE}`],
      ["GET", `/admin/staff/invites/${INVITE}/link`],
      ["GET", "/admin/users"],
      ["GET", `/admin/users/${USER}`],
      ["POST", `/admin/users/${USER}`],
      ["DELETE", `/admin/users/${USER}`],
      ["POST", `/admin/users/${USER}/mfa/reset`],
      ["POST", `/admin/users/${USER}/support-access`],
      ["POST", `/admin/users/${USER}/unlock`],
      ["POST", "/admin/users/me/role"],
      ["POST", `/admin/users/${INVITE}/disable`],
      ["POST", `/admin/invites/${USER}/resend`],
      ["POST", "/admin/stock-locations"],
    ];
    for (const [method, path] of no) expect(allowedRoute(method, path), path).toBeNull();
  });
});
