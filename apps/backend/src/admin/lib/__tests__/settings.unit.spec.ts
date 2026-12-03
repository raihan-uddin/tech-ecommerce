import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { defaultSettings } from "@technova/clients/settings";
import {
  businessErrors,
  businessToSave,
  courierErrors,
  couriersValue,
  fullWeek,
  integrationBody,
  orderAlertErrors,
  parseEmails,
  setPath,
  settingsAccess,
  taxErrors,
  timeInputValue,
  trackableCouriers,
  type IntegrationField,
} from "../settings";

type Client = Parameters<typeof defaultSettings>[0];
const CLIENTS_DIR = path.resolve(__dirname, "../../../../../../clients");
/** Every client folder (names stay out of app code: clients/<id>/ only). */
const CLIENTS = readdirSync(CLIENTS_DIR).filter((id) =>
  existsSync(path.join(CLIENTS_DIR, id, "client.json")),
);
/** A client's first settings, as the seed writes them (optional seed blocks default to {}). */
function seeded(id: string) {
  const file = path.join(CLIENTS_DIR, id, "client.json");
  const raw = JSON.parse(readFileSync(file, "utf8"));
  return defaultSettings({ ...raw, seed: { social: {}, legal: {}, ...raw.seed } } as Client);
}

describe("businessErrors (shared schema)", () => {
  it("covers at least two clients", () => expect(CLIENTS.length).toBeGreaterThanOrEqual(2));
  it.each(CLIENTS)("the seeded %s values have no errors", (id) => {
    expect(businessErrors(seeded(id).business)).toEqual({});
  });
  it("maps schema errors to form paths", () => {
    const b = seeded(CLIENTS[0]!).business;
    const bad = setPath(setPath(b, "whatsapp", "1832298761"), "emails.sales", "sales@");
    const e = businessErrors(setPath(bad, "highlights", Array(5).fill({ en: "x", bn: "" })));
    expect(e.whatsapp).toMatch(/01XXXXXXXXX/);
    expect(Object.keys(e)).toEqual(
      expect.arrayContaining(["whatsapp", "emails.sales", "highlights"]),
    );
  });
  it("closing time must be after opening time", () => {
    const b = setPath(seeded(CLIENTS[0]!).business, "opening_hours", [
      { day: "fri", open: "20:00", close: "10:00", closed: false },
    ]);
    expect(businessErrors(b)["opening_hours.0"]).toMatch(/after/);
  });
  it("a half-typed time (10am) blocks the save instead of becoming empty (#760)", () => {
    const typed = (value: string, badInput: boolean) =>
      timeInputValue({ value, validity: { badInput } });
    expect(typed("", true)).toBe("");
    expect(typed("", false)).toBeNull();
    expect(typed("10:00", false)).toBe("10:00");
    for (const open of [typed("", true), "10am"]) {
      const b = setPath(seeded(CLIENTS[0]!).business, "opening_hours", [
        { day: "mon", open, close: "20:00", closed: false },
      ]);
      expect(Object.keys(businessErrors(b))).toContain("opening_hours.0.open");
    }
  });
  it("an open day needs both times; untouched rows are fine and not saved (#760)", () => {
    const base = seeded(CLIENTS[0]!).business;
    const week = fullWeek([
      { day: "sat", open: "10:00", close: "20:00", closed: false },
      { day: "mon", open: null, close: "20:00", closed: false },
      { day: "fri", open: null, close: null, closed: true },
    ]);
    const b = { ...base, opening_hours: week };
    expect(Object.keys(businessErrors(b))).toEqual(["opening_hours.2.open"]);

    const fixed = setPath(b, "opening_hours.2.open", "10:00");
    expect(businessErrors(fixed)).toEqual({});
    const saved = businessToSave(fixed).opening_hours;
    expect(saved.map((h) => h.day)).toEqual(["sat", "mon", "fri"]);
    expect(businessErrors({ ...base, opening_hours: saved })).toEqual({});
    // A fresh install (no hours saved) can still save other details.
    expect(businessErrors({ ...base, opening_hours: fullWeek(base.opening_hours) })).toEqual({});
  });
});

describe("form helpers", () => {
  it("fullWeek keeps saved days in BD week order", () => {
    const w = fullWeek([{ day: "fri", open: null, close: null, closed: true }]);
    expect(w.map((h) => h.day)).toEqual(["sat", "sun", "mon", "tue", "wed", "thu", "fri"]);
    expect(w[6]!.closed).toBe(true);
    expect(w[0]).toEqual({ day: "sat", open: null, close: null, closed: false });
  });
  it("setPath copies objects and arrays on write", () => {
    const a = { address: { en: { city: "Dhaka" } }, phones: [{ number: "1" }, { number: "2" }] };
    const b = setPath(setPath(a, "address.en.street", "Elephant Road"), "phones.1.number", "3");
    expect(b.address.en).toEqual({ city: "Dhaka", street: "Elephant Road" });
    expect(b.phones).toEqual([{ number: "1" }, { number: "3" }]);
    expect(a.address.en).toEqual({ city: "Dhaka" });
    expect(a.phones[1]!.number).toBe("2");
  });
  it("VAT rate must be 0–100", () => {
    expect(taxErrors({ vat_rate_pct: 7.5, prices_include_tax: true })).toEqual({});
    expect(taxErrors({ vat_rate_pct: 120, prices_include_tax: true })).toHaveProperty(
      "vat_rate_pct",
    );
  });
  it("order alert emails", () => {
    expect(parseEmails("a@x.com, b@x.com\nc@x.com")).toEqual(["a@x.com", "b@x.com", "c@x.com"]);
    expect(orderAlertErrors({ emails: ["a@x.com"] })).toBeNull();
    expect(orderAlertErrors({ emails: ["nope"] })).not.toBeNull();
  });
});

describe("settingsAccess", () => {
  it("tax is Owner only; Developer can edit settings and keys but not tax", () => {
    const dev = {
      role: "developer",
      permissions: [
        "settings.view",
        "settings.edit",
        "integrations.keys.edit",
        "integrations.keys.view_status",
      ],
    };
    expect(settingsAccess(dev)).toMatchObject({ edit: true, tax: false, integrationsEdit: true });
    expect(settingsAccess({ role: "owner", permissions: [] }).tax).toBe(true);
  });
  it("Accounts can view settings and key status only", () => {
    const acc = {
      role: "accounts",
      permissions: ["settings.view", "integrations.keys.view_status"],
    };
    expect(settingsAccess(acc)).toEqual({
      view: true,
      edit: false,
      highlightsOnly: false,
      tax: false,
      integrations: true,
      integrationsEdit: false,
    });
  });
  it("Content & SEO sees business details and edits highlights only", () => {
    const seo = { role: "content_seo", permissions: ["content.publish", "content.view"] };
    expect(settingsAccess(seo)).toMatchObject({ view: true, edit: false, highlightsOnly: true });
  });
});

describe("integrationBody", () => {
  const fields: IntegrationField[] = [
    { key: "api_key", label: "API key", secret: true, required: true, value: "••••1234" },
    { key: "from_email", label: "Sender", secret: false, required: true, value: "a@x.com" },
    { key: "reply_to", label: "Reply-to", secret: false, required: false, value: null },
  ];
  it("never sends a blank secret (keeps the stored key) or unchanged fields", () => {
    expect(integrationBody(fields, { api_key: "", from_email: "a@x.com" })).toBeNull();
  });
  it("sends a new secret and changed fields only", () => {
    expect(integrationBody(fields, { api_key: " xkeysib-new ", reply_to: "o@x.com" })).toEqual({
      values: { api_key: "xkeysib-new", reply_to: "o@x.com" },
    });
  });
});

describe("courier tracking links", () => {
  const PATHAO = "https://merchant.pathao.com/tracking?consignment_id={tracking_number}";
  it("an empty box means no link for that courier", () => {
    expect(couriersValue({ pathao: ` ${PATHAO} `, redx: "  " })).toEqual({
      tracking_url_templates: { pathao: PATHAO },
    });
    expect(courierErrors(couriersValue({ pathao: "", redx: "" }))).toEqual({});
  });
  it("accepts an https link with {tracking_number}", () => {
    expect(courierErrors(couriersValue({ pathao: PATHAO }))).toEqual({});
  });
  it("flags http links and links without {tracking_number}, per courier", () => {
    const v = couriersValue({
      pathao: PATHAO,
      redx: "http://redx.com.bd/track/{tracking_number}",
      steadfast: "https://steadfast.com.bd/t/",
    });
    expect(courierErrors(v)).toEqual({ redx: true, steadfast: true });
  });
  it("offers only couriers that can have a tracking link", () => {
    const list = [{ code: "pathao" }, { code: "redx" }, { code: "other" }];
    expect(trackableCouriers(list).map((c) => c.code)).toEqual(["pathao", "redx"]);
  });
});
