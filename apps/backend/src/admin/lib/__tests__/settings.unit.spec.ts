import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { defaultSettings } from "@technova/clients/settings";
import {
  feeValue,
  hasFee,
  limitValue,
  moveMethod,
  optionName,
  paymentsErrors,
  paymentsValue,
  addressPreview,
  blankDay,
  businessErrors,
  businessToSave,
  repeatedInStreet,
  CHECK_VALUE,
  courierErrors,
  couriersValue,
  fullWeek,
  clearingText,
  integrationBody,
  integrationLocked,
  issueText,
  keyRemovalText,
  orderAlertErrors,
  parseEmails,
  setPath,
  settingsAccess,
  stockErrors,
  deliveryErrors,
  freeOverValue,
  taxErrors,
  vatOnTopSaved,
  testModeAtCheckout,
  thresholdHelp,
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
    const e = businessErrors(setPath(bad, "highlights", Array(6).fill({ en: "x", bn: "" })));
    expect(e.whatsapp!.en).toMatch(/01XXXXXXXXX/);
    expect(Object.keys(e)).toEqual(
      expect.arrayContaining(["whatsapp", "emails.sales", "highlights"]),
    );
  });
  it("closing time must be after opening time", () => {
    const b = setPath(seeded(CLIENTS[0]!).business, "opening_hours", [
      { day: "fri", open: "20:00", close: "10:00", closed: false },
    ]);
    expect(businessErrors(b)["opening_hours.0"]).toEqual({
      en: "Closing time must be after opening time",
      bn: "বন্ধের সময় খোলার সময়ের পরে হতে হবে",
    });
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

  it("a day without times is known, so the form can say the shop leaves it out (issue 2141)", () => {
    const week = fullWeek([
      { day: "sat", open: "10:00", close: "20:00", closed: false },
      { day: "fri", open: null, close: null, closed: true },
    ]);
    expect(week.filter(blankDay).map((h) => h.day)).toEqual(["sun", "mon", "tue", "wed", "thu"]);
  });

  it("the address preview is the shop's line; parts that Street already says are named (issue 2141)", () => {
    const blank = {
      shop: "",
      floor: "",
      building: "",
      street: "",
      area: "",
      city: "",
      postcode: "",
    };
    const installed = {
      ...blank,
      street: "583 Sample Tower, 1st floor, Shop 243–245",
      city: "Dhaka",
    };
    expect(addressPreview(installed)).toBe("583 Sample Tower, 1st floor, Shop 243–245, Dhaka");
    expect(repeatedInStreet(installed)).toEqual([]);

    const doubled = {
      ...installed,
      shop: " shop 243–245 ",
      floor: "1st Floor",
      building: "Sample Tower",
    };
    expect(addressPreview(doubled)).toBe(
      "shop 243–245, 1st Floor, Sample Tower, 583 Sample Tower, 1st floor, Shop 243–245, Dhaka",
    );
    expect(repeatedInStreet(doubled)).toEqual(["shop 243–245", "1st Floor", "Sample Tower"]);

    // Whole words only: floor "1" is not the "1" of "12", and a bracket is plain text.
    const fine = { ...blank, shop: "Shop 2", floor: "1", building: "Tower (A)", street: "Road 12" };
    expect(repeatedInStreet(fine)).toEqual([]);
    // A Bangla vowel sign is part of its word.
    expect(repeatedInStreet({ ...blank, floor: "তল", street: "৩য় তলা, রোড ১২" })).toEqual([]);
    expect(repeatedInStreet({ ...blank, floor: "৩য় তলা", street: "৩য় তলা, রোড ১২" })).toEqual([
      "৩য় তলা",
    ]);
    expect(repeatedInStreet({ ...fine, street: "Tower (A), Road 12" })).toEqual(["Tower (A)"]);
    expect(repeatedInStreet(undefined)).toEqual([]);
    expect(addressPreview(undefined)).toBe("");
  });
});

describe("form errors in English and বাংলা (#773)", () => {
  const BANGLA = /[\u0980-\u09FF]/;
  /** One value that breaks every kind of rule in the business schema. */
  function broken() {
    let b = seeded(CLIENTS[0]!).business;
    const edits: Record<string, unknown> = {
      "trading_name.en": "x".repeat(121),
      legal_name: "",
      hotline: "12345",
      phones: [{ label: "sales", number: "abc" }],
      whatsapp: "1832298761",
      "emails.sales": "sales@",
      domain: "https://example.com",
      "address.country": "BGD",
      "address.lat": 91,
      "address.lng": -181,
      "address.maps_url": "maps",
      opening_hours: [
        { day: "sat", open: "10am", close: "20:00", closed: false },
        { day: "sun", open: null, close: "20:00", closed: false },
        { day: "mon", open: "20:00", close: "10:00", closed: false },
      ],
      "social.youtube": "youtube",
      "legal.tin": "123",
      "legal.bin": "123",
      highlights: Array(6).fill({ en: "x", bn: "" }),
    };
    for (const [path, v] of Object.entries(edits)) b = setPath(b, path, v);
    return { errors: businessErrors(b), paths: Object.keys(edits) };
  }

  it("every business form error has its own বাংলা text, never the schema's English", () => {
    const { errors, paths } = broken();
    const expected = paths
      .filter((p) => p !== "phones" && p !== "opening_hours")
      .concat("phones.0.number", "opening_hours.0.open", "opening_hours.1.open", "opening_hours.2");
    expect(Object.keys(errors).sort()).toEqual(expected.sort());
    for (const [path, text] of Object.entries(errors)) {
      expect([path, text.bn]).toEqual([path, expect.stringMatching(BANGLA)]);
      expect([path, text.en]).not.toEqual([path, expect.stringMatching(BANGLA)]);
      expect([path, text]).not.toEqual([path, CHECK_VALUE]);
      // Latin digits in Bangla text (docs/l10n/glossary.md rule 3).
      expect([path, text.bn]).not.toEqual([path, expect.stringMatching(/[০-৯]/)]);
    }
  });
  it("words the common rules plainly", () => {
    const { errors } = broken();
    expect(errors.legal_name).toEqual({ en: "This field is required", bn: "এই ঘরটি পূরণ করুন" });
    expect(errors["emails.sales"]!.bn).toBe("সঠিক ইমেইল ঠিকানা দিন");
    expect(errors["trading_name.en"]!.en).toBe("Too long: use up to 120 characters");
    expect(errors["address.lat"]!.bn).toBe("90 বা তার কম হতে হবে");
    expect(errors["address.lng"]!.en).toBe("Must be -180 or more");
    expect(errors["address.country"]!.en).toBe("Must be exactly 2 letters");
    expect(errors.highlights!.bn).toBe("সর্বোচ্চ 5টি দেওয়া যায়");
    expect(errors["opening_hours.1.open"]).toBe(errors["opening_hours.0.open"]);
  });
  it("VAT and order-alert errors are bilingual too", () => {
    expect(taxErrors({ vat_rate_pct: 120, prices_include_tax: true }).vat_rate_pct).toEqual({
      en: "Must be 100 or less",
      bn: "100 বা তার কম হতে হবে",
    });
    expect(orderAlertErrors({ emails: ["nope"] })!.bn).toBe("সঠিক ইমেইল ঠিকানা দিন");
    const eleven = Array.from({ length: 11 }, (_, i) => `a${i}@x.com`);
    expect(orderAlertErrors({ emails: eleven })!.bn).toBe("সর্বোচ্চ 10টি দেওয়া যায়");
  });
  it("a rule nobody has worded yet still shows in both languages", () => {
    expect(issueText({ path: ["x"], message: "Some new rule", code: "custom" })).toBe(CHECK_VALUE);
    expect(CHECK_VALUE.bn).toMatch(BANGLA);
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
  it("VAT on top of the prices: refused with a rate, warned about when it is already saved (#2122)", () => {
    const refused = taxErrors({ vat_rate_pct: 7.5, prices_include_tax: false });
    expect(Object.keys(refused)).toEqual(["prices_include_tax"]);
    expect(refused.prices_include_tax!.en).toMatch(/^VAT on top of the prices is not supported/);
    expect(refused.prices_include_tax!.bn).toContain("ভ্যাট");
    expect(taxErrors({ vat_rate_pct: 0, prices_include_tax: false })).toEqual({});
    const saved = (vat_rate_pct: number, prices_include_tax: boolean) =>
      vatOnTopSaved({ vat_rate_pct, prices_include_tax });
    expect([saved(7.5, false), saved(0, false), saved(7.5, true)]).toEqual([true, false, false]);
    expect(vatOnTopSaved(undefined)).toBe(false);
  });
  it("low-stock threshold: a whole number from 1, explained in both languages (#314)", () => {
    expect(stockErrors({ in_stock_min: 4 })).toEqual({});
    for (const bad of [0, 2.5, NaN, 1001]) {
      const e = stockErrors({ in_stock_min: bad });
      expect(e.in_stock_min?.bn).toBeTruthy();
      expect(e.in_stock_min?.bn).not.toBe(e.in_stock_min?.en);
    }
    expect(thresholdHelp(4).en).toBe("4 or more: In stock. 1 to 3: Low stock. 0: Out of stock.");
    expect(thresholdHelp(4).bn).toContain("1 থেকে 3: স্টক সীমিত");
    expect(thresholdHelp(1).en).toContain("Nothing shows as Low stock");
  });
  it("free delivery: empty = off, else a whole amount from 1 (issue 964)", () => {
    expect(freeOverValue("")).toEqual({ free_over: null });
    expect(freeOverValue("  ")).toEqual({ free_over: null });
    expect(freeOverValue("5000")).toEqual({ free_over: 5000 });
    expect(deliveryErrors({ free_over: null })).toEqual({});
    expect(deliveryErrors({ free_over: 5000 })).toEqual({});
    for (const bad of [0, -5, 99.5, NaN]) {
      expect(deliveryErrors({ free_over: bad }).free_over?.bn).toBeTruthy();
    }
  });
  it("order alert emails", () => {
    expect(parseEmails("a@x.com, b@x.com\nc@x.com")).toEqual(["a@x.com", "b@x.com", "c@x.com"]);
    expect(orderAlertErrors({ emails: ["a@x.com"] })).toBeNull();
    expect(orderAlertErrors({ emails: ["nope"] })).not.toBeNull();
  });
});

describe("settingsAccess", () => {
  it("tax and the minimum margin are Owner only; a Developer given settings and keys for a support access still cannot edit tax", () => {
    const dev = {
      role: "developer",
      permissions: [
        "settings.view",
        "settings.edit",
        "integrations.keys.edit",
        "integrations.keys.view_status",
      ],
    };
    expect(settingsAccess(dev)).toMatchObject({
      edit: true,
      tax: false,
      pricing: false,
      orderAlerts: false,
      couriers: false,
      integrationsEdit: true,
    });
    expect(settingsAccess({ role: "owner", permissions: [] })).toMatchObject({
      tax: true,
      pricing: true,
      orderAlerts: true,
      couriers: true,
    });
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
      pricing: false,
      orderAlerts: false,
      couriers: false,
      integrations: true,
      integrationsEdit: false,
    });
  });
  it("Content & SEO sees business details and edits highlights only", () => {
    const seo = { role: "content_seo", permissions: ["content.publish", "content.view"] };
    expect(settingsAccess(seo)).toMatchObject({ view: true, edit: false, highlightsOnly: true });
  });
});

describe("integrationLocked", () => {
  it("locks only a card whose extra permission the role lacks", () => {
    const dev = { role: "developer", permissions: ["integrations.keys.edit"] };
    const owner = { role: "owner", permissions: ["integrations.keys.edit", "staff.manage"] };
    expect(integrationLocked(dev, { edit_requires: "staff.manage" })).toBe(true);
    expect(integrationLocked(undefined, { edit_requires: "staff.manage" })).toBe(true);
    expect(integrationLocked(owner, { edit_requires: "staff.manage" })).toBe(false);
    expect(integrationLocked(dev, { edit_requires: null })).toBe(false);
    expect(integrationLocked(dev, {})).toBe(false);
  });
});

describe("testModeAtCheckout", () => {
  const card = (enabled: string | null, mode: string | null, over: object = {}) => ({
    category: "payments",
    configured: true,
    fields: Object.entries({ enabled, mode }).map(([key, value]) => ({
      key,
      label: key,
      secret: false,
      required: false,
      value,
    })),
    ...over,
  });
  it("is a payment gateway shown at checkout with sandbox saved", () => {
    expect(testModeAtCheckout(card("on", "sandbox"))).toBe(true);
    expect(testModeAtCheckout(card("on", "live"))).toBe(false);
    expect(testModeAtCheckout(card("off", "sandbox"))).toBe(false);
    expect(testModeAtCheckout(card(null, "sandbox"))).toBe(false);
    // Without all its keys, checkout does not show it.
    expect(testModeAtCheckout(card("on", "sandbox", { configured: false }))).toBe(false);
    expect(testModeAtCheckout(card("on", "sandbox", { category: "couriers" }))).toBe(false);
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
  it("a field with one allowed value (the provider) goes with the first real change", () => {
    const fixed = (key: string, value: string | null, options: string[]): IntegrationField => ({
      key,
      label: key,
      secret: false,
      required: true,
      value,
      options,
    });
    const mode = fixed("mode", null, ["sandbox", "live"]);
    const unset = [fixed("provider", null, ["brevo"]), mode, ...fields];
    expect(integrationBody(unset, {})).toBeNull();
    expect(integrationBody(unset, { mode: "live" })).toEqual({
      values: { mode: "live", provider: "brevo" },
    });
    const set = [fixed("provider", "brevo", ["brevo"]), mode, ...fields];
    expect(integrationBody(set, { mode: "live" })).toEqual({ values: { mode: "live" } });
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
    const link = expect.objectContaining({
      en: "Use an https link that contains {tracking_number}.",
    });
    expect(courierErrors(v)).toEqual({ redx: link, steadfast: link });
  });
  it("a saved link that the rules refuse today is no error until it changes", () => {
    const old = couriersValue({ pathao: "https://pathao.com@example.com/{tracking_number}" });
    expect(courierErrors(old, old)).toEqual({});
    const next = couriersValue({ ...old.tracking_url_templates, redx: "http://redx.com.bd/" });
    expect(Object.keys(courierErrors(next, old))).toEqual(["redx"]);
    const { business } = seeded(CLIENTS[0]!);
    const saved = setPath(business, "social.facebook", "ftp://example.com/shop");
    expect(businessErrors(saved, saved)).toEqual({});
    expect(businessErrors(setPath(saved, "hotline", "x"), saved)).toHaveProperty("hotline");
    const moved = setPath(saved, "social.facebook", "ftp://example.com/other");
    expect(Object.keys(businessErrors(moved, saved))).toEqual(["social.facebook"]);
  });
  it("says what is wrong with a name in a link, and with one that is too long", () => {
    const v = couriersValue({
      pathao: "https://pathao.com@example.com/{tracking_number}",
      redx: `${PATHAO}${"a".repeat(500)}`,
    });
    const { pathao, redx } = courierErrors(v);
    expect(pathao!.en).toMatch(/^There is an @ before the website/);
    expect(redx!.en).toBe("Too long: use up to 500 characters");
  });
  it("offers only couriers that can have a tracking link", () => {
    const list = [{ code: "pathao" }, { code: "redx" }, { code: "other" }];
    expect(trackableCouriers(list).map((c) => c.code)).toEqual(["pathao", "redx"]);
  });
});

describe("Admin → Payments (#494)", () => {
  it("lists every method, saved ones first in their order", () => {
    expect(paymentsValue(null).methods.map((m) => m.code)).toEqual([
      "cod",
      "showroom",
      "sslcommerz",
      "bkash",
      "nagad",
    ]);
    const saved = paymentsValue(null);
    const bkashFirst = { methods: [saved.methods[3]!, saved.methods[0]!] };
    expect(paymentsValue(bkashFirst).methods.map((m) => m.code)).toEqual([
      "bkash",
      "cod",
      "showroom",
      "sslcommerz",
      "nagad",
    ]);
  });

  it("the pickup hold time: none until saved, 1 to 720 whole hours (issue 524)", () => {
    expect(paymentsValue(null).pickup_hold_hours).toBeNull();
    const saved = { ...paymentsValue(null), pickup_hold_hours: 24 };
    expect(paymentsValue(saved).pickup_hold_hours).toBe(24);
    expect(paymentsErrors(saved)).toEqual({});
    for (const bad of [0, 1.5, 721]) {
      expect(Object.keys(paymentsErrors({ ...saved, pickup_hold_hours: bad }))).toEqual([
        "pickup_hold_hours",
      ]);
    }
  });

  it("moves a method one place and stops at the ends", () => {
    expect(moveMethod(["a", "b", "c"], 2, -1)).toEqual(["a", "c", "b"]);
    expect(moveMethod(["a", "b", "c"], 0, -1)).toEqual(["a", "b", "c"]);
    expect(moveMethod(["a", "b", "c"], 2, 1)).toEqual(["a", "b", "c"]);
  });

  it("reads an empty limit as no limit and refuses min above max, 0 and fractions", () => {
    expect(limitValue(" ")).toBeNull();
    expect(limitValue("5000")).toBe(5000);
    const value = paymentsValue(null);
    expect(paymentsErrors(value)).toEqual({});
    const cod = (patch: object) => ({ methods: [{ ...value.methods[0]!, ...patch }] });
    expect(Object.keys(paymentsErrors(cod({ min_order: 9000, max_order: 5000 })))).toEqual([
      "methods.0.max_order",
    ]);
    expect(Object.keys(paymentsErrors(cod({ max_order: 0 })))).toEqual(["methods.0.max_order"]);
    expect(Object.keys(paymentsErrors(cod({ min_order: 10.5 })))).toEqual(["methods.0.min_order"]);
    expect(Object.keys(paymentsErrors(cod({ name: { en: " ", bn: "" } })))).toEqual([
      "methods.0.name.en",
    ]);
    expect(paymentsErrors({ methods: [value.methods[0]!, value.methods[0]!] })).not.toEqual({});
  });

  it("takes a fee of 0 to 10 % on the online methods only (issue 494)", () => {
    expect(["cod", "showroom", "sslcommerz", "bkash"].map(hasFee)).toEqual([
      false,
      false,
      true,
      true,
    ]);
    expect(feeValue(" ")).toBe(0);
    expect(feeValue("1.75")).toBe(1.75);
    const value = paymentsValue(null);
    const at = (i: number, fee_percent: number) => ({
      methods: [{ ...value.methods[i]!, fee_percent }],
    });
    expect(paymentsErrors(at(3, 2.5))).toEqual({});
    expect(paymentsErrors(at(3, 10.5))["methods.0.fee_percent"]?.en).toBe("Must be 10 or less");
    expect(paymentsErrors(at(2, 1.234))["methods.0.fee_percent"]?.en).toBe(
      "Use at most 2 decimals, like 1.75",
    );
    expect(paymentsErrors(at(0, 1))["methods.0.fee_percent"]?.en).toBe(
      "Only online payment methods can carry a fee",
    );
  });
});

describe("optionName", () => {
  it("payment and courier sandbox say what a test does; email keeps its own wording", () => {
    expect(optionName("payments", "mode", "sandbox")!.en).toBe(
      "Sandbox (test payments, no real money)",
    );
    expect(optionName("payments", "refund_api", "off")!.en).toBe("Off (staff send it)");
    expect(optionName("payments", "refund_api", "on")!.en).toBe("On (the shop sends it)");
    expect(optionName("couriers", "mode", "sandbox")!.en).toBe(
      "Sandbox (test bookings, no real parcels)",
    );
    expect(optionName("messaging", "mode", "sandbox")!.en).toBe("Sandbox (test, nothing is sent)");
    expect(optionName(undefined, "mode", "sandbox")!.en).toBe("Sandbox (test, nothing is sent)");
    for (const c of ["payments", "couriers"])
      expect(optionName(c, "mode", "sandbox")!.bn).toMatch(/^স্যান্ডবক্স/);
  });
  it("other values keep their shared names; a field's own name wins", () => {
    expect(optionName("couriers", "mode", "off")!.en).toBe("Off (book by hand)");
    expect(optionName("payments", "enabled", "off")!.en).toBe("Off (hidden at checkout)");
    expect(optionName("payments", "mode", "live")!.en).toBe("Live");
    expect(optionName("payments", "mode", "nope")).toBeUndefined();
  });
});

describe("clearingText", () => {
  const sender: IntegrationField = {
    key: "from_email",
    label: "Sender email",
    label_bn: "প্রেরকের ইমেইল",
    secret: false,
    required: true,
    value: "shop@example.test",
  };
  const email = { name: "Email", category: "messaging", configured: true, fields: [sender] };
  it("warns before a required box of a working connection is emptied", () => {
    const text = clearingText(email, { from_email: "" })!;
    expect(text.title.en).toBe('Email: save without "Sender email"?');
    expect(text.title.bn).toContain("প্রেরকের ইমেইল");
    expect(text.description.en).toContain("sends no email");
  });
  it("says nothing for a changed or optional box, or a connection that is not working yet", () => {
    expect(clearingText(email, { from_email: "new@example.test" })).toBeNull();
    expect(clearingText({ ...email, configured: false }, { from_email: "" })).toBeNull();
    const fields = [{ ...sender, required: false }];
    expect(clearingText({ ...email, fields }, { from_email: "" })).toBeNull();
  });
});

describe("keyRemovalText", () => {
  const key: IntegrationField = {
    key: "api_key",
    label: "API key",
    label_bn: "API কী",
    secret: true,
    required: true,
    value: "••••1234",
  };
  it("names the key, says what stops and to cancel it at the provider, in both languages", () => {
    const seen = new Set<string>();
    for (const category of ["payments", "couriers", "messaging", "security", "analytics", "new"]) {
      const { title, description } = keyRemovalText({ name: "Shop X", category }, key);
      expect(title).toEqual({
        en: 'Shop X: remove "API key"?',
        bn: 'Shop X: "API কী" মুছবেন?',
      });
      expect(description.en).toContain("Cancel the key at the provider too");
      expect(description.bn).toContain("প্রোভাইডারের কাছেও");
      seen.add(description.en).add(description.bn);
    }
    expect(seen.size).toBe(12); // each kind says its own thing
  });
  it("an optional key: the connection keeps working", () => {
    const text = keyRemovalText(
      { name: "Meta", category: "analytics" },
      { ...key, required: false },
    );
    expect(text.description.en).toContain("keeps working without it");
  });
});
