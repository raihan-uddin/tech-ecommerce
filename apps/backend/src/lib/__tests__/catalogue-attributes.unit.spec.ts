import type * as Security from "@technova/clients/builder-security" with {
  "resolution-mode": "import",
};
import { DOOR_PART_NAMES } from "../builder-settings";
import { CATALOGUE_ATTRIBUTES } from "../catalogue-attributes";
import { toAttributeInput } from "../import-catalogue";

// TypeScript ESM, loaded by Node's type stripping (a non-literal specifier keeps tsc out).
const contract: string = "@technova/clients/builder-security";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { DOOR_RELAY, SECURITY_ATTRIBUTE_VALUES } = require(contract) as typeof Security;

describe("door access attributes (issue 606)", () => {
  const find = (key: string) => CATALOGUE_ATTRIBUTES.find((a) => a.key === key);

  it("have the contract's values, a Bangla label, and are not storefront filters", () => {
    for (const [key, values] of Object.entries(SECURITY_ATTRIBUTE_VALUES)) {
      expect([key, find(key)?.options?.map((o) => o.value)]).toEqual([key, [...values]]);
    }
    expect(find(DOOR_RELAY)?.type).toBe("boolean");
    for (const key of [DOOR_RELAY, ...Object.keys(SECURITY_ATTRIBUTE_VALUES)]) {
      expect(find(key)).toMatchObject({ is_filter: false, is_builder_attr: true });
      expect(find(key)!.label.bn).not.toBe("");
    }
  });

  it("the save check names the parts as the attribute does", () => {
    const labels = find("door_part")!.options!.map((o) => [o.value, o.label.en]);
    expect(DOOR_PART_NAMES).toEqual(Object.fromEntries(labels));
  });

  it("the import stores a terminal's functions as a list", () => {
    expect(toAttributeInput({ terminal_functions: "access/attendance", door_relay: true })).toEqual(
      { terminal_functions: ["access", "attendance"], door_relay: true },
    );
  });
});
