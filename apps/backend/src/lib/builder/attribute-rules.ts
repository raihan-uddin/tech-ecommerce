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

export const BUILDER_NUMBER_RULES = contract.BUILDER_NUMBER_RULES;
export const ROLE_ATTRIBUTES = contract.ROLE_ATTRIBUTES;
