import {
  businessErrors,
  fullWeek,
  integrationBody,
  setPath,
  settingsAccess,
  taxErrors,
  type IntegrationField,
} from "../settings";

describe("businessErrors", () => {
  it("accepts good BD values", () => {
    expect(
      businessErrors({
        hotline: "01832-298761",
        whatsapp: "+8801832298761",
        emails: { info: "info@example.com" },
        social: { facebook: "https://facebook.com/x" },
        domain: "example.com",
        address: { lat: 23.75, lng: 90.39, maps_url: "https://maps.google.com/?q=1" },
        opening_hours: [{ day: "sat", open: "10:00", close: "20:00" }],
      }),
    ).toEqual({});
  });
  it("flags typos with plain messages", () => {
    const e = businessErrors({
      whatsapp: "1832298761",
      emails: { sales: "sales@" },
      social: { youtube: "youtube.com/x" },
      domain: "https://example.com",
      phones: [{ label: "Sales", number: "12" }],
      opening_hours: [{ day: "fri", open: "20:00", close: "10:00" }],
    });
    expect(Object.keys(e).sort()).toEqual([
      "domain",
      "emails.sales",
      "opening_hours.0",
      "phones.0.number",
      "social.youtube",
      "whatsapp",
    ]);
    expect(e.whatsapp).toMatch(/01XXXXXXXXX/);
  });
  it("closed days need no times", () => {
    expect(businessErrors({ opening_hours: [{ day: "fri", closed: true }] })).toEqual({});
  });
});

describe("form helpers", () => {
  it("fullWeek keeps saved days in BD week order", () => {
    const w = fullWeek([{ day: "fri", closed: true }]);
    expect(w.map((h) => h.day)).toEqual(["sat", "sun", "mon", "tue", "wed", "thu", "fri"]);
    expect(w[6]).toEqual({ day: "fri", closed: true });
  });
  it("setPath copies on write and clears empty strings", () => {
    const a = { address: { en: { city: "Dhaka" } } };
    const b = setPath(a, "address.en.street", "Elephant Road");
    expect(b.address.en).toEqual({ city: "Dhaka", street: "Elephant Road" });
    expect(a.address.en).toEqual({ city: "Dhaka" });
    expect(setPath({ hotline: "x" }, "hotline", "").hotline).toBeUndefined();
  });
  it("VAT rate must be 0–100", () => {
    expect(taxErrors({ vat_rate_pct: 7.5, prices_include_tax: true })).toEqual({});
    expect(taxErrors({ vat_rate_pct: 120, prices_include_tax: true })).toHaveProperty(
      "vat_rate_pct",
    );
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
      tax: false,
      integrations: true,
      integrationsEdit: false,
    });
  });
});

describe("integrationBody", () => {
  const fields: IntegrationField[] = [
    { key: "api_key", label: "API key", secret: true, required: true, value: "••••1234" },
    { key: "from_email", label: "Sender", secret: false, required: true, value: "a@x.com" },
    { key: "staff_recipients", label: "Alerts", secret: false, required: false, value: null },
  ];
  it("never sends a blank secret (keeps the stored key) or unchanged fields", () => {
    expect(integrationBody(fields, { api_key: "", from_email: "a@x.com" })).toBeNull();
  });
  it("sends a new secret and changed fields only", () => {
    expect(
      integrationBody(fields, { api_key: " xkeysib-new ", staff_recipients: "o@x.com" }),
    ).toEqual({ values: { api_key: "xkeysib-new", staff_recipients: "o@x.com" } });
  });
});
