import { MATRIX } from "../../../lib/rbac/matrix";
import { decryptSecret } from "../../../lib/secrets/encryption";
import { CONNECTORS, connectorDef } from "../catalog";
import {
  encryptField,
  maskSecret,
  prepareValues,
  publicView,
  secretAad,
  type ConnectorRow,
} from "../service";

const email = CONNECTORS.email!;
const SECRET = "test-api-key-abcdefghijkl-WXYZ"; // obviously fake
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
  credentials: { api_key: encryptField("email", "api_key", SECRET) },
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
    expect(json).not.toContain(r.credentials!.api_key);
    expect(view.configured).toBe(true);
    expect(view.fields.find((f) => f.key === "api_key")).toEqual({
      key: "api_key",
      label: "API key",
      label_bn: "API কী",
      secret: true,
      required: true,
      value: "••••WXYZ",
      options: null,
    });
    expect(view.fields.find((f) => f.key === "mode")!.options).toEqual(["sandbox", "live"]);
    expect(view.fields.find((f) => f.key === "provider")!.options).toEqual(["brevo"]);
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

  it("refuses an envelope copied from another connector", () => {
    const copied = row({ slug: "sms" }); // same ciphertext, different row
    expect(() => publicView("sms", email, copied)).toThrow();
  });

  describe("prepareValues", () => {
    it("encrypts secrets before they leave the route, bound to slug and field", () => {
      const { secrets, settings, errors } = prepareValues("email", email, {
        api_key: SECRET,
        from_name: "Shop",
      });
      expect(errors).toEqual([]);
      expect(settings).toEqual({ from_name: "Shop" });
      expect(secrets.api_key).toMatch(/^enc:v1:/);
      expect(JSON.stringify(secrets)).not.toContain("abcdefghijkl");
      expect(decryptSecret(secrets.api_key!, { aad: secretAad("email", "api_key") })).toBe(SECRET);
    });

    it("blank secret = keep (not sent); blank setting = clear (null)", () => {
      expect(prepareValues("email", email, { api_key: "  ", from_name: "" })).toEqual({
        settings: { from_name: null },
        secrets: {},
        errors: [],
      });
    });

    it("validates each field and rejects unknown ones", () => {
      const { errors } = prepareValues("email", email, {
        from_email: "nope",
        mode: "production",
        password: "x",
      });
      expect(errors.map((e) => e.split(":")[0])).toEqual(["from_email", "mode", "password"]);
    });
  });

  it("ga4: one plain (non-secret) measurement id, checked for the G-… shape (#549)", () => {
    const ga4 = CONNECTORS.ga4!;
    expect(ga4.fields.map((f) => [f.key, !!f.secret, !!f.required])).toEqual([
      ["measurement_id", false, true],
    ]);
    expect(prepareValues("ga4", ga4, { measurement_id: " G-ABC123XYZ9 " })).toEqual({
      settings: { measurement_id: "G-ABC123XYZ9" },
      secrets: {},
      errors: [],
    });
    for (const bad of ["UA-12345-1", "GTM-ABC123", "G-abc</script>", "G-"]) {
      expect(prepareValues("ga4", ga4, { measurement_id: bad }).errors).toHaveLength(1);
    }
  });

  it("only the admin access connector needs a second permission, and it is a real key", () => {
    const extra = Object.entries(CONNECTORS).flatMap(([slug, def]) =>
      def.edit_requires ? [[slug, def.edit_requires]] : [],
    );
    expect(extra).toEqual([["cloudflare_access", "staff.manage"]]);
    expect(MATRIX.keys).toContain("staff.manage");
    expect(publicView("cloudflare_access", CONNECTORS.cloudflare_access!, null)).toMatchObject({
      edit_requires: "staff.manage",
    });
    expect(publicView("email", email, null)).toMatchObject({ edit_requires: null });
  });

  it("knows only catalogued connectors", () => {
    expect(connectorDef("email")).not.toBeNull();
    expect(connectorDef("ga4")).not.toBeNull();
    expect(connectorDef("toString")).toBeNull();
    expect(connectorDef("bkash")).not.toBeNull();
    expect(connectorDef("nagad")).toBeNull();
  });
});
