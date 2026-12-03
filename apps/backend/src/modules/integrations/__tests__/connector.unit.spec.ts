import { encryptJson } from "../../../lib/secrets/encryption";
import { CONNECTORS, connectorDef } from "../catalog";
import { mergeCredentials, publicView, secretStatus, type ConnectorRow } from "../service";

const row = (over: Partial<ConnectorRow> = {}): ConnectorRow => ({
  id: "intc_1",
  slug: "email",
  environment: "sandbox",
  enabled: true,
  settings: { provider: "brevo" },
  credentials: encryptJson({ api_key: "xkeysib-abcdefghijkl-WXYZ" }),
  last_test_at: null,
  last_test_ok: null,
  last_test_message: null,
  ...over,
});

describe("integration connectors (#432)", () => {
  it("shows set / not set and the last 4 characters of long secrets only", () => {
    expect(secretStatus(undefined)).toEqual({ set: false, last4: null });
    expect(secretStatus("short-pin")).toEqual({ set: true, last4: null });
    expect(secretStatus("xkeysib-abcdefghijkl-WXYZ")).toEqual({ set: true, last4: "WXYZ" });
  });

  it("never puts a secret value or the ciphertext in the admin view", () => {
    const r = row();
    const json = JSON.stringify(publicView("email", CONNECTORS.email, r));
    expect(json).not.toContain("abcdefghijkl");
    expect(json).not.toContain(r.credentials!);
    expect(JSON.parse(json).secrets).toEqual({ api_key: { set: true, last4: "WXYZ" } });
  });

  it("derives the status", () => {
    const status = (r: ConnectorRow | null) => publicView("email", CONNECTORS.email, r).status;
    expect(status(null)).toBe("not_connected");
    expect(status(row({ credentials: null }))).toBe("not_connected");
    expect(status(row())).toBe("sandbox");
    expect(status(row({ environment: "live" }))).toBe("connected");
    expect(status(row({ environment: "live", last_test_ok: false }))).toBe("error");
  });

  it("merges write-only credentials: set, clear, keep", () => {
    const current = { api_key: "old", other: "keep" };
    expect(mergeCredentials(current, { api_key: "new" })).toEqual({
      next: { api_key: "new", other: "keep" },
      changed: ["api_key"],
    });
    expect(mergeCredentials(current, { other: null })).toEqual({
      next: { api_key: "old" },
      changed: ["other"],
    });
    expect(mergeCredentials(current, { api_key: "old" }).changed).toEqual([]);
    expect(mergeCredentials(current, undefined).next).toEqual(current);
  });

  it("knows only catalogued connectors", () => {
    expect(connectorDef("email")).not.toBeNull();
    expect(connectorDef("toString")).toBeNull();
    expect(connectorDef("bkash")).toBeNull();
  });

  it("validates email settings", () => {
    const s = CONNECTORS.email.settings;
    expect(s.safeParse({ provider: "brevo", from_email: "orders@example.test" }).success).toBe(
      true,
    );
    expect(s.safeParse({ from_email: "not-an-email" }).success).toBe(false);
    expect(s.safeParse({ api_key: "secret in settings" }).success).toBe(false);
  });
});
