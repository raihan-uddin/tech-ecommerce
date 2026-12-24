import { validateContent } from "./page-content";

/** The product text keys of issue 303, saved by `POST /admin/products/:id/content`. */
export const PRODUCT_TEXT_KEYS = [
  "title_bn",
  "description_bn",
  "warranty_text",
  "warranty_text_bn",
  "content_status",
] as const;

/**
 * The same rules for every writer of those keys: a product write that carries them in its
 * `metadata` (core product routes, the batch route, Medusa's CSV import) is checked by the
 * content route's own schema (limits, plain text, composed Unicode) and the cleaned values are
 * written back in place. Returns the error text, or null when the write may go on.
 */
export function checkProductText(holder: { metadata?: unknown } | null | undefined): string | null {
  const meta = holder?.metadata;
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) return null;
  const rec = meta as Record<string, unknown>;
  const sent = Object.fromEntries(
    PRODUCT_TEXT_KEYS.filter((k) => k in rec).map((k) => [k, rec[k]]),
  );
  if (!Object.keys(sent).length) return null;
  const result = validateContent("product_content", sent);
  if (!result.ok) return result.error;
  Object.assign(rec, result.value);
  return null;
}

/**
 * A product whose description changes is no longer the text staff marked (issue 303). Returns
 * whether the stored mark is outdated: the write changes the description and sets no other mark.
 * A mark equal to the stored one says nothing about the new text, because an exported file
 * carries it in every row (issue 1739).
 */
export function descriptionOutdatesStatus(
  stored: { description?: string | null; metadata?: Record<string, unknown> | null } | undefined,
  body: { description?: unknown; metadata?: unknown } | null | undefined,
): boolean {
  const mark = stored?.metadata?.content_status;
  if (!mark || !body || !("description" in body)) return false;
  const meta = body.metadata;
  if (meta && typeof meta === "object" && "content_status" in meta && meta.content_status !== mark)
    return false;
  return (stored?.description ?? "") !== (body.description ?? "");
}
