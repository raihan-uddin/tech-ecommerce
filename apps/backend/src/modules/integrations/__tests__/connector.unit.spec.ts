import { encryptJson } from "../../../lib/secrets/encryption";
import { applyValues } from "../../../workflows/integrations/update-connector";
import { CONNECTORS, connectorDef } from "../catalog";
import { maskSecret, publicView, type ConnectorRow } from "../service";

const email = CONNECTORS.email!;
const SECRET = "xkeysib-abcdefghijkl-WXYZ";
const ready = {
  provider: "brevo",
  mode: "sandbox",
  from_email: "orders@example.test",
  from_name: "Shop",
};

const row = (over: Partial<ConnectorRow> = {}): ConnectorRow => ({
  id: "intc_1",
  slug: "email",
  settings: ready,
  credentials: encryptJson({ api_key: SECRET }),
  last_test_at: null,
  last_test_ok: null,
  last_test_message: null,
  ...over,
});

describe("integration connectors (#432)", () => {
  it("masks secrets as ••••1234, and hides even the last 4 of short ones", () => {
    expect(maskSecret(undefined)).toBeNull();
    expect(maskSecret("short-pin")).toBe("••••");
    expect(maskSecret(SECRET)).toBe("••••WXYZ");
  });

  it("matches the admin contract and never leaks a secret or the ciphertext", () => {
    const r = row();
    const view = publicView("email", email, r);
    const json = JSON.stringify(view);
    expect(json).not.toContain("abcdefghijkl");
    expect(json).not.toContain(r.credentials!);
    expect(view.configured).toBe(true);
    expect(view.fields.find((f) => f.key === "api_key")).toEqual({
      key: "api_key",
      label: "API key",
      secret: true,
      required: true,
      value: "••••WXYZ",
    });
    expect(view.fields.find((f) => f.key === "from_email")!.value).toBe("orders@example.test");
    expect(view.fields.find((f) => f.key === "reply_to")!.value).toBeNull();
  });

  it("is configured only when every required field is set", () => {
    expect(publicView("email", email, null).configured).toBe(false);
    expect(publicView("email", email, row({ credentials: null })).configured).toBe(false);
    expect(publicView("email", email, row({ settings: { ...ready, mode: "" } })).configured).toBe(
      false,
    );
  });

  describe("applyValues", () => {
    const current = { settings: { from_name: "Shop" }, secrets: { api_key: SECRET } };

    it("keeps a secret when it is blank, replaces it when given", () => {
      expect(applyValues(email, current, { api_key: "  " })).toMatchObject({
        secrets: { api_key: SECRET },
        changed: [],
        errors: [],
      });
      expect(applyValues(email, current, { api_key: "xkeysib-new-key-0001" })).toMatchObject({
        secrets: { api_key: "xkeysib-new-key-0001" },
        changed: ["api_key"],
      });
    });

    it("clears a blank non-secret field", () => {
      expect(applyValues(email, current, { from_name: "" })).toMatchObject({
        settings: {},
        changed: ["from_name"],
      });
    });

    it("validates each field and rejects unknown ones", () => {
      const { errors } = applyValues(email, current, {
        from_email: "nope",
        mode: "production",
        staff_recipients: "a@example.test, nope",
        password: "x",
      });
      expect(errors.map((e) => e.split(":")[0])).toEqual([
        "from_email",
        "mode",
        "staff_recipients",
        "password",
      ]);
      expect(
        applyValues(email, current, { staff_recipients: "a@example.test, b@example.test" }).errors,
      ).toEqual([]);
    });
  });

  it("knows only catalogued connectors", () => {
    expect(connectorDef("email")).not.toBeNull();
    expect(connectorDef("toString")).toBeNull();
    expect(connectorDef("bkash")).toBeNull();
  });
});
