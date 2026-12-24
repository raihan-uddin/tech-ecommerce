import { AddPackageBody } from "../cart-package";
import { SecurityEvaluateBody } from "../security";

// The request bodies of the Security builder (issue 606).

const door = { type: "wooden", count: 1 };
const access = { place: "office", purpose: "access", doors: [door], escape_door: false };
const ok = (answers: object, extra: object = {}) =>
  SecurityEvaluateBody.safeParse({ answers, ...extra }).success;

describe("SecurityEvaluateBody", () => {
  it("takes doors with their questions answered, or attendance without doors", () => {
    expect(ok(access)).toBe(true);
    expect(ok({ ...access, purpose: "access_attendance", backup_power: true })).toBe(true);
    expect(ok({ place: "office", purpose: "attendance" })).toBe(true);
    expect(ok(access, { picks: { terminal: { variant_id: "variant_a" } } })).toBe(true);
    expect(ok({ ...access, installation: { choice: "install", outside_dhaka: true } })).toBe(true);
  });

  it.each(["access", "access_attendance"])(
    "%s: the escape door question is required",
    (purpose) => {
      const unanswered = { ...access, purpose, escape_door: undefined };
      expect(ok(unanswered)).toBe(false);
      expect(ok({ ...unanswered, escape_door: null })).toBe(false);
      expect(ok({ ...unanswered, escape_door: "no" })).toBe(false);
    },
  );

  it("refuses impossible doors", () => {
    for (const doors of [
      undefined,
      [],
      [{ type: "wooden", count: 0 }],
      [{ type: "wooden", count: -2 }],
      [{ type: "wooden", count: 1.5 }],
      [{ type: "curtain", count: 1 }],
      [door, door],
    ]) {
      expect([doors, ok({ ...access, doors })]).toEqual([doors, false]);
    }
    expect(ok({ place: "office", purpose: "attendance", doors: [door] })).toBe(false);
  });

  it("takes no price, lock or quantity from the customer", () => {
    expect(ok({ ...access, price: 1 })).toBe(false);
    expect(ok({ ...access, doors: [{ ...door, lock: "variant_a" }] })).toBe(false);
    expect(ok(access, { total: 1 })).toBe(false);
    expect(ok(access, { picks: { lock: { variant_id: "variant_a" } } })).toBe(false);
    const terminal = { variant_id: "variant_a", quantity: 1 };
    expect(ok(access, { picks: { terminal } })).toBe(false);
  });
});

describe("AddPackageBody for a Security package", () => {
  const body = (source: object) => AddPackageBody.safeParse({ source });
  const request = { answers: access };

  it("stores the mobile in one form, and refuses what is not a Bangladeshi mobile or a name", () => {
    const add = (contact: object) => body({ kind: "security", request, contact });
    expect(add({ name: " Asha ", phone: "+880 1700-000000" }).data?.source).toMatchObject({
      contact: { name: "Asha", phone: "01700000000", locale: "en" },
    });
    expect(add({ name: "Asha", phone: "০১৭০০০০০০০০" }).success).toBe(true);
    for (const bad of [
      { name: "Asha" },
      { phone: "01700000000" },
      { name: " ", phone: "01700000000" },
      { name: "Asha", phone: "0212345678" },
      { name: "Asha", phone: "01700000000", note: "x" },
    ]) {
      expect([bad, add(bad).success]).toEqual([bad, false]);
    }
    expect(body({ kind: "security", request }).success).toBe(true);
  });

  it("a CCTV package takes no contact", () => {
    const cctv = { answers: { place: "home", cameras: { indoor: 1, outdoor: 0 } } };
    const contact = { name: "Asha", phone: "01700000000" };
    expect(body({ kind: "evaluate", request: cctv }).success).toBe(true);
    expect(body({ kind: "evaluate", request: cctv, contact }).success).toBe(false);
  });
});
