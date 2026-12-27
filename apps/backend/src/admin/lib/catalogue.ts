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

/**
 * What staff can choose for an `enum`. A stored value that is not in the list is shown as an extra
 * entry, so they see what is refused (issue 1818). An attribute without a list takes any text.
 */
export function enumChoices(
  def: AttributeDef,
  field: FieldValue,
): { value: string; label: Text }[] {
  const options = def.options ?? [];
  if (typeof field !== "string" || !field || options.some((o) => o.value === field)) return options;
  const label = options.length
    ? { en: `${field} (not in the list)`, bn: `${field} (তালিকায় নেই)` }
    : { en: field, bn: field };
  return [...options, { value: field, label }];
}

/** Fields the server would refuse; shown next to the field before saving. */
export function fieldError(def: AttributeDef, field: FieldValue): Text | null {
  if (def.type === "number" && typeof field === "string" && field.trim() !== "") {
    return Number.isFinite(Number(field.trim()))
      ? null
      : { en: "Enter a number", bn: "একটি সংখ্যা লিখুন" };
  }
  // A value stored before the attribute had its list of options (issue 1818).
  if (def.type === "enum" && typeof field === "string" && def.options?.length) {
    if (!def.options.some((o) => o.value === field))
      return {
        en: `“${field}” is not in the list. Choose another option.`,
        bn: `“${field}” তালিকায় নেই। অন্য একটি অপশন বেছে নিন।`,
      };
  }
  return null;
}

/** Full-replace body for POST /admin/products/:id/attributes. */
export function attributesBody(defs: AttributeDef[], fields: Record<string, FieldValue>) {
  return {
    values: defs.map((d) => toValue(d, fields[d.id] ?? null)).filter((v) => v !== null),
  };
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
