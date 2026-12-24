import { describe, expect, expectTypeOf, it } from "vitest";
import { DEFAULT_BUILDER_SETTINGS, type BuilderSettings } from "../src/builder.ts";
import {
  DOOR_TYPES,
  type RequestedItem,
  type SecurityAnswers,
  type SecurityResult,
  type SecuritySettings,
} from "../src/builder-security.ts";
import { builderSettingsSchema } from "../src/builder-settings.ts";
import { listClients, loadClient } from "../src/index.ts";
import { defaultSettings } from "../src/settings.ts";

// The Security builder's part of the `builder` setting and its contract (issue 606).

const VARIANT = "variant_01JABCDEFGH123456789";
const withSecurity = (change: (s: SecuritySettings) => unknown) => {
  const value = structuredClone(DEFAULT_BUILDER_SETTINGS);
  return { ...value, security: change(value.security) };
};
const ok = (change: (s: SecuritySettings) => unknown) =>
  builderSettingsSchema.safeParse(withSecurity(change)).success;

describe("security part of the builder setting (issue 606)", () => {
  it("starts with nothing chosen or priced, for every client", () => {
    for (const id of listClients()) {
      const { security } = defaultSettings(loadClient(id)).builder;
      expect(Object.keys(security.doors)).toEqual([...DOOR_TYPES]);
      for (const door of DOOR_TYPES) {
        expect(security.doors[door]).toEqual({ lock: null, bracket: null });
      }
      expect(Object.values(security.accessories)).toEqual([null, null, null]);
      expect(security.cable_m_per_door).toBeNull();
      expect(security.installation_per_door).toBeNull();
    }
  });

  it("a value saved before it is still valid and gets its own copy of the empty one", () => {
    const old: Partial<BuilderSettings> = structuredClone(DEFAULT_BUILDER_SETTINGS);
    delete old.security;
    const first = builderSettingsSchema.parse(old);
    first.security.doors.glass.lock = VARIANT;
    expect(builderSettingsSchema.parse(old).security).toEqual(DEFAULT_BUILDER_SETTINGS.security);
    expect(DEFAULT_BUILDER_SETTINGS.security.doors.glass.lock).toBeNull();
  });

  it("takes products per door type, accessories, cable and a price per door", () => {
    const value = builderSettingsSchema.parse(
      withSecurity((s) => ({
        doors: { ...s.doors, glass: { lock: VARIANT, bracket: VARIANT } },
        accessories: { ...s.accessories, exit_button: VARIANT },
        cable_m_per_door: 20,
        installation_per_door: 1500,
      })),
    );
    expect(value.security.doors.glass).toEqual({ lock: VARIANT, bracket: VARIANT });
    expect(value.security.installation_per_door).toBe(1500);
  });

  it.each<[string, (s: SecuritySettings) => unknown]>([
    [
      "not a variant",
      (s) => ({ ...s, doors: { ...s.doors, metal: { lock: "x", bracket: null } } }),
    ],
    ["an unknown door type", (s) => ({ ...s, doors: { ...s.doors, gate: s.doors.glass } })],
    ["a missing door type", (s) => ({ ...s, doors: { glass: s.doors.glass } })],
    ["an unknown key", (s) => ({ ...s, requested_is_charged: true })],
    ["cable of 0 m", (s) => ({ ...s, cable_m_per_door: 0 })],
    ["cable over 500 m", (s) => ({ ...s, cable_m_per_door: 501 })],
    ["a negative price", (s) => ({ ...s, installation_per_door: -1 })],
    ["a price that is not whole taka", (s) => ({ ...s, installation_per_door: 99.5 })],
  ])("refuses %s", (_name, change) => {
    expect(ok(change)).toBe(false);
  });
});

describe("security contract (issue 606)", () => {
  it("doors cannot be sent without the fire or escape door answer", () => {
    const doors = [{ type: "metal" as const, count: 1 }];
    const base = { place: "office" as const, purpose: "access" as const, doors };
    expectTypeOf<typeof base>().not.toExtend<SecurityAnswers>();
    expectTypeOf({ ...base, escape_door: false }).toExtend<SecurityAnswers>();
    expectTypeOf<{ place: "office"; purpose: "attendance" }>().toExtend<SecurityAnswers>();
  });

  it("a requested item cannot carry a price, and is not a line", () => {
    expectTypeOf<RequestedItem>().not.toHaveProperty("unit_price");
    expectTypeOf<RequestedItem>().not.toHaveProperty("total");
    expectTypeOf<SecurityResult["requested"]>().toEqualTypeOf<RequestedItem[]>();
    expectTypeOf<RequestedItem>().not.toExtend<SecurityResult["lines"][number]>();
  });
});
