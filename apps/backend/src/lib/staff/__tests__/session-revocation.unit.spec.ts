import { sessionsRevokedStamp } from "../../../modules/staff-rbac/service";
import { issuedBeforeRevoke } from "../session-revocation";

describe("staff session revocation (issue 290)", () => {
  const revokedAt = new Date("2026-12-24T09:00:00.500Z");
  const second = Math.floor(revokedAt.getTime() / 1000);
  const user = (iat: unknown) => ({ actor_id: "user_1", actor_type: "user", iat });

  it("nothing is refused while the account's sessions were never ended", () => {
    expect(issuedBeforeRevoke(null, user(1))).toBe(false);
    expect(issuedBeforeRevoke(undefined, user(undefined), {})).toBe(false);
  });

  it("bearer token: issue time in seconds against the revoke rounded down, strictly", () => {
    expect(issuedBeforeRevoke(revokedAt, user(second - 1))).toBe(true);
    expect(issuedBeforeRevoke(revokedAt, user(second))).toBe(false); // same second
    expect(issuedBeforeRevoke(revokedAt, user(second + 1))).toBe(false);
    expect(issuedBeforeRevoke(revokedAt, user(undefined))).toBe(true);
    expect(issuedBeforeRevoke(revokedAt, user(String(second + 1)))).toBe(true);
  });

  it("a switch-off is stamped at the start of the next second: a token of its own second is refused", () => {
    const now = revokedAt.getTime(); // 09:00:00.500
    const stamp = sessionsRevokedStamp(now);
    expect(stamp.toISOString()).toBe("2026-12-24T09:00:01.000Z");
    expect(sessionsRevokedStamp(stamp.getTime()).toISOString()).toBe("2026-12-24T09:00:02.000Z");
    expect(issuedBeforeRevoke(stamp, user(second))).toBe(true); // issued in the revoke second
    expect(issuedBeforeRevoke(stamp, user(second + 1))).toBe(false);
    // A session made in the rest of that second is refused as well.
    expect(issuedBeforeRevoke(stamp, user(second + 1), { staff_signed_in_at: now + 499 })).toBe(
      true,
    );
    expect(issuedBeforeRevoke(stamp, user(second + 1), { staff_signed_in_at: now + 500 })).toBe(
      false,
    );
  });

  it("cookie session: its own sign-in time in ms decides within the same second", () => {
    const at = revokedAt.getTime();
    const session = (staff_signed_in_at: unknown) => ({ staff_signed_in_at });
    expect(issuedBeforeRevoke(revokedAt, user(second), session(at - 1))).toBe(true);
    expect(issuedBeforeRevoke(revokedAt, user(second), session(at))).toBe(false);
    expect(issuedBeforeRevoke(revokedAt, user(second), session(at + 1))).toBe(false);
    // Made from a token older than the revoke, or with no recorded sign-in time: refused.
    expect(issuedBeforeRevoke(revokedAt, user(second - 1), session(at + 1))).toBe(true);
    expect(issuedBeforeRevoke(revokedAt, user(second), session(undefined))).toBe(true);
  });
});
