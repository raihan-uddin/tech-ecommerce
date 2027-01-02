const access = {
  role: "manager",
  permissions: ["staff.invite_limited"] as string[],
  location_id: null,
};
// Same rule as guard.ts `can`: the Owner, or the key.
jest.mock("../../rbac/guard", () => ({
  staffAccess: () => access,
  can: (a: typeof access, key: string) => a.role === "owner" || a.permissions.includes(key),
}));
jest.mock("../invite-link", () => ({ inviteLinkProblem: jest.fn() }));

import { inviteLinkProblem } from "../invite-link";
import { inviteWriteGuard } from "../invite-write-guard";

const problem = inviteLinkProblem as jest.Mock;

function call(
  method: "POST" | "DELETE",
  invite: { id: string; expires_at: Date } | null,
  roleRow: object | null,
) {
  const listInvites = jest.fn(async () => (invite ? [invite] : []));
  const listStaffInviteRoles = jest.fn(async () => (roleRow ? [roleRow] : []));
  const req = {
    method,
    params: { id: "invite_1" },
    scope: {
      resolve: (name: string) => (name === "user" ? { listInvites } : { listStaffInviteRoles }),
    },
  };
  const res = { status: jest.fn(), json: jest.fn() };
  res.status.mockReturnValue(res);
  const next = jest.fn();
  return inviteWriteGuard(req as never, res as never, next).then(() => ({
    res,
    next,
    listInvites,
    listStaffInviteRoles,
  }));
}

const later = new Date(Date.now() + 86_400_000);
const earlier = new Date(Date.now() - 60_000);

describe("inviteWriteGuard", () => {
  beforeEach(() => {
    problem.mockReset();
    access.role = "manager";
    access.permissions = ["staff.invite_limited"];
  });

  it("staff.manage and the Owner pass without a lookup", async () => {
    for (const [role, permissions] of [
      ["owner", []],
      ["custom", ["staff.manage"]],
    ] as const) {
      access.role = role;
      access.permissions = [...permissions];
      const { next, res, listInvites } = await call(
        "POST",
        { id: "invite_1", expires_at: earlier },
        null,
      );
      expect(next).toHaveBeenCalled();
      expect(res.status).not.toHaveBeenCalled();
      expect(listInvites).not.toHaveBeenCalled();
    }
  });

  it("an unknown invite is left to core", async () => {
    const { next, listStaffInviteRoles } = await call("DELETE", null, null);
    expect(next).toHaveBeenCalled();
    expect(listStaffInviteRoles).not.toHaveBeenCalled();
  });

  it("refuses with 403 when the role may not send that invite", async () => {
    problem.mockResolvedValue({ status: 404, message: "No such location." });
    const row = { role_key: "manager", location_id: null };
    for (const method of ["POST", "DELETE"] as const) {
      const { next, res } = await call(method, { id: "invite_1", expires_at: later }, row);
      expect(next).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith({ type: "not_allowed", message: "No such location." });
    }
    expect(problem).toHaveBeenLastCalledWith(expect.anything(), access, row);
  });

  it("passes the role row as is, and none for an invite made through core", async () => {
    problem.mockResolvedValue({ status: 403, message: "no" });
    await call("DELETE", { id: "invite_1", expires_at: later }, null);
    expect(problem).toHaveBeenLastCalledWith(expect.anything(), access, undefined);
  });

  it("an allowed invite: cancel and resend pass; an expired one is not resent", async () => {
    problem.mockResolvedValue(null);
    const row = { role_key: "sales_showroom", location_id: "sloc_1" };
    expect(
      (await call("DELETE", { id: "invite_1", expires_at: earlier }, row)).next,
    ).toHaveBeenCalled();
    expect(
      (await call("POST", { id: "invite_1", expires_at: later }, row)).next,
    ).toHaveBeenCalled();
    const expired = await call("POST", { id: "invite_1", expires_at: earlier }, row);
    expect(expired.next).not.toHaveBeenCalled();
    expect(expired.res.status).toHaveBeenCalledWith(403);
  });
});
