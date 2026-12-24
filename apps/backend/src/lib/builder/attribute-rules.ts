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

export const BUILDER_NUMBER_RULES = contract.BUILDER_NUMBER_RULES;
export const ROLE_ATTRIBUTES = contract.ROLE_ATTRIBUTES;
