import type {
  BUILDER_NUMBER_RULES as Rules,
  ROLE_ATTRIBUTES as Roles,
} from "@technova/clients/builder" with { "resolution-mode": "import" };

/**
 * The shared builder attribute rules (issue 1518) from `@technova/clients/builder`: the values a
 * builder number attribute may take, and the attributes a PoE switch has beyond its category's.
 */
// TypeScript ESM, loaded by Node's type stripping (a non-literal specifier keeps tsc out).
const contractSpecifier: string = "@technova/clients/builder";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const contract = require(contractSpecifier) as {
  BUILDER_NUMBER_RULES: typeof Rules;
  ROLE_ATTRIBUTES: typeof Roles;
};

/** The Security builder's facts about a door product (issue 606), in the order staff fill them. */
export const DOOR_ATTRIBUTES = [
  "door_part",
  "lock_fail_mode",
  "bracket_type",
  "terminal_functions",
  "door_relay",
] as const;
export const isDoorAttribute = (key: string) =>
  (DOOR_ATTRIBUTES as readonly string[]).includes(key);

/**
 * The Security builder's safety rules rest on these facts, so only whoever may change the Builder
 * rules (`builder.edit`) may change them: 403 for a content writer.
 */
export const DOOR_FACTS_MESSAGE =
  "Only staff who may change the Builder rules can change the door fields of a product.";

/** Whether a product's door facts differ between two sets of values (a list in any order). */
export function doorFactsChanged(
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
): boolean {
  const norm = (v: unknown) => JSON.stringify(Array.isArray(v) ? [...v].sort() : (v ?? null));
  return DOOR_ATTRIBUTES.some((key) => norm(before[key]) !== norm(after[key]));
}

export const BUILDER_NUMBER_RULES = contract.BUILDER_NUMBER_RULES;
export const ROLE_ATTRIBUTES = contract.ROLE_ATTRIBUTES;
