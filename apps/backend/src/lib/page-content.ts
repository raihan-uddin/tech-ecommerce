/**
 * The shared content schemas from `@technova/clients/content` (TypeScript ESM, required by a
 * non-literal specifier like lib/settings/schemas.ts). The storefront reads these metadata keys
 * with the same rules, so a value the shop would not show is refused here.
 */
export type ContentKind =
  | "product_seo"
  | "product_content"
  | "product_details"
  | "category_content"
  | "brand_content"
  | "filter_page";

type Validation = { ok: true; value: Record<string, unknown> } | { ok: false; error: string };

const specifier: string = "@technova/clients/content";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const pkg = require(specifier) as {
  validateContent(kind: ContentKind, value: unknown): Validation;
};

/** The cleaned patch (only the keys sent; "" or [] clears a key), or readable errors. */
export const validateContent = pkg.validateContent;

/** "", [] and {} mean "not written": the key is removed, and the audit entry shows null. */
export const isCleared = (v: unknown) =>
  v === "" || (!!v && typeof v === "object" && Object.keys(v).length === 0);

/**
 * `key_specs` as an audit entry shows it: the audit log masks the value of every key with the
 * word "key" in it (and of spec names such as "PIN lock") as a secret, so the rows are recorded
 * as "Name: value" lines under `spec_rows`.
 */
const specRows = (v: unknown) =>
  v && typeof v === "object" ? Object.entries(v).map(([name, value]) => `${name}: ${value}`) : v;

/** The values of `keys` as an audit entry shows them: null for a key that is not written. */
export function contentSnapshot(source: Record<string, unknown>, keys: string[]) {
  return Object.fromEntries(
    keys.map((k) => {
      const value = source[k] === undefined || isCleared(source[k]) ? null : source[k];
      return k === "key_specs" ? ["spec_rows", specRows(value)] : [k, value];
    }),
  );
}
