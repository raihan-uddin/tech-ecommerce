/**
 * The shared content schemas from `@technova/clients/content` (TypeScript ESM, required by a
 * non-literal specifier like lib/settings/schemas.ts). The storefront reads these metadata keys
 * with the same rules, so a value the shop would not show is refused here.
 */
export type ContentKind = "product_seo" | "product_content" | "category_content";

type Validation = { ok: true; value: Record<string, unknown> } | { ok: false; error: string };

const specifier: string = "@technova/clients/content";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const pkg = require(specifier) as {
  validateContent(kind: ContentKind, value: unknown): Validation;
};

/** The cleaned patch (only the keys sent; "" or [] clears a key), or readable errors. */
export const validateContent = pkg.validateContent;

/** "" and [] mean "not written": the key is removed, and the audit entry shows null. */
export const isCleared = (v: unknown) => v === "" || (Array.isArray(v) && v.length === 0);

/** The values of `keys` as an audit entry shows them: null for a key that is not written. */
export function contentSnapshot(source: Record<string, unknown>, keys: string[]) {
  return Object.fromEntries(
    keys.map((k) => [k, source[k] === undefined || isCleared(source[k]) ? null : source[k]]),
  );
}
