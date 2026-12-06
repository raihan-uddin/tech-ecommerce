// Form ↔ API conversion for the catalogue widgets (#299, #300, #301, #302). The server validates
// every value again (typed columns, permission per field); this only shapes what is sent.

import type { Text } from "./i18n";

export type AttributeType = "enum" | "enum_multi" | "number" | "boolean" | "text";
export type AttributeDef = {
  id: string;
  key: string;
  label: Text;
  type: AttributeType;
  unit: string | null;
  options: { value: string; label: Text }[] | null;
};
export type AttributeValue = {
  attribute_id: string;
  value_text?: string | null;
  value_list?: string[] | null;
  value_number?: number | null;
  value_bool?: boolean | null;
};
/** What a form field holds: text inputs are strings, multi-select a list, yes/no a boolean. */
export type FieldValue = string | string[] | boolean | null;

export function toField(def: AttributeDef, v: AttributeValue | undefined): FieldValue {
  if (!v) return def.type === "enum_multi" ? [] : null;
  switch (def.type) {
    case "enum_multi":
      return v.value_list ?? [];
    case "number":
      return v.value_number === null || v.value_number === undefined
        ? null
        : String(v.value_number);
    case "boolean":
      return v.value_bool ?? null;
    default:
      return v.value_text ?? null;
  }
}

/** What POST /admin/products/:id/attributes takes per attribute (#693). */
export type ValueInput = { attribute_id: string; value: string | string[] | number | boolean };

/** One typed value, or null when the field is empty (the attribute is then cleared). */
export function toValue(def: AttributeDef, field: FieldValue): ValueInput | null {
  const attribute_id = def.id;
  switch (def.type) {
    case "enum_multi":
      return Array.isArray(field) && field.length ? { attribute_id, value: field } : null;
    case "number":
      return typeof field === "string" && field.trim() !== ""
        ? { attribute_id, value: Number(field.trim()) }
        : null;
    case "boolean":
      return typeof field === "boolean" ? { attribute_id, value: field } : null;
    default:
      return typeof field === "string" && field.trim()
        ? { attribute_id, value: field.trim() }
        : null;
  }
}

/** Fields the server would refuse; shown next to the field before saving. */
export function fieldError(def: AttributeDef, field: FieldValue): Text | null {
  if (def.type === "number" && typeof field === "string" && field.trim() !== "") {
    return Number.isFinite(Number(field.trim()))
      ? null
      : { en: "Enter a number", bn: "একটি সংখ্যা লিখুন" };
  }
  return null;
}

/** Full-replace body for POST /admin/products/:id/attributes. */
export function attributesBody(defs: AttributeDef[], fields: Record<string, FieldValue>) {
  return {
    values: defs.map((d) => toValue(d, fields[d.id] ?? null)).filter((v) => v !== null),
  };
}

// --- SEO fields (product metadata; the guard lets content editors save exactly these keys) ---

export type Seo = { seo_title: string; seo_description: string; seo_noindex: boolean };
export const SEO_LIMITS = { seo_title: 60, seo_description: 160 } as const;

export function seoFromMetadata(metadata: Record<string, unknown> | null | undefined): Seo {
  const m = metadata ?? {};
  return {
    seo_title: typeof m.seo_title === "string" ? m.seo_title : "",
    seo_description: typeof m.seo_description === "string" ? m.seo_description : "",
    seo_noindex: m.seo_noindex === true,
  };
}

/**
 * Only the changed SEO keys, so a Writer never sends `seo_noindex` (which also needs
 * `content.publish`). Medusa merges metadata keys; an empty string clears the text.
 */
export function seoPatch(before: Seo, after: Seo): Partial<Seo> | null {
  const patch: Partial<Seo> = {};
  if (after.seo_title.trim() !== before.seo_title) patch.seo_title = after.seo_title.trim();
  if (after.seo_description.trim() !== before.seo_description) {
    patch.seo_description = after.seo_description.trim();
  }
  if (after.seo_noindex !== before.seo_noindex) patch.seo_noindex = after.seo_noindex;
  return Object.keys(patch).length ? patch : null;
}

// --- Category header note (category metadata `note` / `note_bn`, issue 976) ---

export type CategoryNote = { note: string; note_bn: string };
export const CATEGORY_NOTE_MAX = 80;

/** Normalises a plain-text category note: single line, trimmed. */
export function cleanCategoryNote(input: string): string {
  return input.replace(/\s+/g, " ").trim();
}

export function categoryNoteFromMetadata(
  metadata: Record<string, unknown> | null | undefined,
): CategoryNote {
  const m = metadata ?? {};
  return {
    note: typeof m.note === "string" ? cleanCategoryNote(m.note) : "",
    note_bn: typeof m.note_bn === "string" ? cleanCategoryNote(m.note_bn) : "",
  };
}

/** Validation message when a note exceeds the 80-character limit, or null when valid. */
export function categoryNoteError(form: CategoryNote): Text | null {
  if (
    cleanCategoryNote(form.note).length > CATEGORY_NOTE_MAX ||
    cleanCategoryNote(form.note_bn).length > CATEGORY_NOTE_MAX
  ) {
    return {
      en: `Keep each note within ${CATEGORY_NOTE_MAX} characters`,
      bn: `প্রতিটি নোট ${CATEGORY_NOTE_MAX} অক্ষরের মধ্যে রাখুন`,
    };
  }
  return null;
}

/** Changed keys only (empty string clears a metadata key in Medusa); null when unchanged or invalid. */
export function categoryNotePatch(
  before: CategoryNote,
  after: CategoryNote,
): Partial<CategoryNote> | null {
  if (categoryNoteError(after)) return null;
  const patch: Partial<CategoryNote> = {};
  const en = cleanCategoryNote(after.note);
  const bn = cleanCategoryNote(after.note_bn);
  if (en !== before.note) patch.note = en;
  if (bn !== before.note_bn) patch.note_bn = bn;
  return Object.keys(patch).length ? patch : null;
}

// --- Price info ---

/** Whole taka from an input; null for empty; NaN-safe (undefined = invalid). */
export function parseTaka(input: string): number | null | undefined {
  const s = input.replace(/[,\s৳]/g, "");
  if (s === "") return null;
  return /^\d+$/.test(s) ? Number(s) : undefined;
}

// --- Brands ---

/** URL slug from a brand name: "TP-Link" → "tp-link". The server enforces uniqueness. */
export function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}
