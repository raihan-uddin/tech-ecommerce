import { MATRIX } from "../../../lib/rbac/matrix";
import { decryptSecret } from "../../../lib/secrets/encryption";
import { CONNECTORS, connectorDef } from "../catalog";
import {
  encryptField,
  isConfigured,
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

  it("the email, admin access, payment and courier connectors need a second permission, and it is a real key", () => {
    const extra = Object.entries(CONNECTORS).flatMap(([slug, def]) =>
      def.edit_requires ? [[slug, def.edit_requires]] : [],
    );
    expect(extra).toEqual([
      ["email", "staff.manage"],
      ["cloudflare_access", "staff.manage"],
      ["sslcommerz", "staff.manage"],
      ["bkash", "staff.manage"],
      ["nagad", "staff.manage"],
      ["pathao", "staff.manage"],
      ["steadfast", "staff.manage"],
      ["redx", "staff.manage"],
      ["ecourier", "staff.manage"],
    ]);
    // One added later must not forget it. "messaging" is email and SMS.
    const ownerOnly = ["payments", "couriers", "messaging"];
    for (const [slug, def] of Object.entries(CONNECTORS)) {
      if (ownerOnly.includes(def.category)) {
        expect([slug, def.edit_requires]).toEqual([slug, "staff.manage"]);
      }
    }
    expect(MATRIX.keys).toContain("staff.manage");
    expect(publicView("cloudflare_access", CONNECTORS.cloudflare_access!, null)).toMatchObject({
      edit_requires: "staff.manage",
    });
    expect(publicView("ga4", CONNECTORS.ga4!, null)).toMatchObject({ edit_requires: null });
  });

  it("meta: a public pixel id, an encrypted token and a test code (issue 558)", () => {
    const meta = CONNECTORS.meta!;
    expect(meta.fields.map((f) => [f.key, !!f.secret, !!f.required])).toEqual([
      ["pixel_id", false, true],
      ["access_token", true, false],
      ["test_event_code", false, false],
    ]);
    const token = `EAAB${"x".repeat(120)}`;
    const saved = prepareValues("meta", meta, {
      pixel_id: " 123456789012345 ",
      access_token: token,
      test_event_code: "TEST12345",
    });
    expect(saved.errors).toEqual([]);
    expect(saved.settings).toEqual({ pixel_id: "123456789012345", test_event_code: "TEST12345" });
    expect(saved.secrets.access_token).toMatch(/^enc:v1:/);
    expect(JSON.stringify(saved)).not.toContain(token);
    // The pixel id alone is a complete setup (browser events only).
    expect(isConfigured(meta, { pixel_id: "123456789012345" })).toBe(true);
    for (const bad of ["G-ABC123XYZ9", "12345", "123456789012345</script>", "1234 5678 9012 345"]) {
      expect(prepareValues("meta", meta, { pixel_id: bad }).errors).toHaveLength(1);
    }
    expect(prepareValues("meta", meta, { access_token: "short" }).errors).toHaveLength(1);
    expect(prepareValues("meta", meta, { test_event_code: "<b>" }).errors).toHaveLength(1);
  });

  it("knows only catalogued connectors", () => {
    expect(connectorDef("email")).not.toBeNull();
    expect(connectorDef("ga4")).not.toBeNull();
    expect(connectorDef("toString")).toBeNull();
    expect(connectorDef("bkash")).not.toBeNull();
    expect(connectorDef("nagad")).not.toBeNull();
    expect(connectorDef("rocket")).toBeNull();
  });
});
