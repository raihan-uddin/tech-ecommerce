import { BUILDER_NUMBER_RULES } from "@technova/clients/builder";
import { CONTENT_LIMITS, productDetailsSchema } from "@technova/clients/content";
import { powerCutWordings, safetyWordings } from "@technova/clients/safety-wording";

/**
 * The product's specifications (issue 2316): the category's attribute values
 * (`GET/POST /admin/products/:id/attributes`) and the model, warranty and key specs
 * (`POST /admin/products/:id/details`). The same rules as the Medusa admin's cards; the API checks
 * every value again and decides the rights.
 */

// --- Attributes ---

export type AttributeType = "enum" | "enum_multi" | "number" | "boolean" | "text";
type Label = { en: string; bn?: string };
export type AttributeDef = {
  id: string;
  key: string;
  label: Label;
  type: AttributeType;
  unit: string | null;
  options: { value: string; label: Label }[] | null;
};
export type AttributeValue = {
  attribute_id: string;
  value_text?: string | null;
  value_list?: string[] | null;
  value_number?: number | null;
  value_bool?: boolean | null;
};
export type Attributes = {
  attributes: AttributeDef[];
  /** Door fields of a product that has none yet, offered to a role that may fill them in. */
  door_attributes: AttributeDef[];
  /**
   * A door product (issue 2400): it has a door value, or it is in one of the client's door
   * categories. Absent (an older API): treated as not one.
   */
  door_product?: boolean;
  /** Attribute ids this role may only look at. */
  read_only: string[];
  values: AttributeValue[];
  /**
   * The version of the stored values (issue 2347): sent back as `expected_version`, so a save over
   * values someone changed meanwhile is refused with 409 `attributes_changed`.
   */
  version?: string;
};

/** What a field holds: text and numbers as typed, a list, yes/no, or null for empty. */
export type FieldValue = string | string[] | boolean | null;

/**
 * The Security builder's door fields (issue 606), as `DOOR_ATTRIBUTES` in the backend's
 * `lib/builder/attribute-rules.ts` (a test keeps the two equal). They stay in the Medusa admin in
 * R1: this screen does not draw them, and sends their values back unchanged.
 */
export const DOOR_KEYS = [
  "door_part",
  "lock_fail_mode",
  "bracket_type",
  "terminal_functions",
  "door_relay",
] as const;
export const isDoorKey = (key: string) => (DOOR_KEYS as readonly string[]).includes(key);

export const attributesPath = (productId: string) =>
  `/admin/products/${productId}/attributes` as const;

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

export function fieldsOf(data: Attributes): Record<string, FieldValue> {
  const byId = new Map(data.values.map((v) => [v.attribute_id, v]));
  return Object.fromEntries(data.attributes.map((d) => [d.id, toField(d, byId.get(d.id))]));
}

export function isEmptyField(field: FieldValue): boolean {
  if (field === null) return true;
  if (typeof field === "string") return field.trim() === "";
  if (Array.isArray(field)) return field.length === 0;
  return false;
}

type ValueInput = { attribute_id: string; value: string | string[] | number | boolean };

/** One typed value, or null when the field is empty (the attribute is then cleared). */
export function toValue(def: AttributeDef, field: FieldValue): ValueInput | null {
  if (isEmptyField(field)) return null;
  const attribute_id = def.id;
  switch (def.type) {
    case "enum_multi":
      return Array.isArray(field) ? { attribute_id, value: field } : null;
    case "number":
      return typeof field === "string" ? { attribute_id, value: Number(field.trim()) } : null;
    case "boolean":
      return typeof field === "boolean" ? { attribute_id, value: field } : null;
    default:
      return typeof field === "string" ? { attribute_id, value: field.trim() } : null;
  }
}

/**
 * The save is a **full replace**: every attribute the API listed is sent, the door fields this
 * screen does not draw too, so nothing is cleared that nobody touched. With the `version` read,
 * values changed meanwhile are never written over (issue 2355).
 */
export function attributesBody(
  defs: AttributeDef[],
  fields: Record<string, FieldValue>,
  version?: string,
) {
  return {
    values: defs.map((d) => toValue(d, fields[d.id] ?? null)).filter((v) => v !== null),
    ...(version ? { expected_version: version } : {}),
  };
}

/** Values stored before the list had them (issue 1818): shown, marked, and refused on save. */
export function unlisted(def: AttributeDef, field: FieldValue): string[] {
  const options = def.options ?? [];
  if (!options.length) return [];
  const values = Array.isArray(field) ? field : typeof field === "string" && field ? [field] : [];
  return values.filter((v) => !options.some((o) => o.value === v));
}

/**
 * Values stored for a "from a list" attribute whose list is empty (issue 2400: IP rating on IP
 * cameras, stored `IP67`). Shown as "IP67 (not in the list)", sent back unchanged on save, and not
 * counted as filled in: the list needs its options first.
 */
export function storedWithoutList(def: AttributeDef, field: FieldValue): string[] {
  if (def.type !== "enum" && def.type !== "enum_multi") return [];
  if ((def.options ?? []).length) return [];
  return Array.isArray(field) ? field : typeof field === "string" && field ? [field] : [];
}

/** Empty, or only holding values its list does not have yet. */
export const isUnfilled = (def: AttributeDef, field: FieldValue) =>
  isEmptyField(field) || storedWithoutList(def, field).length > 0;

export type FieldError =
  | { kind: "number" }
  | { kind: "rule"; hint: string }
  | { kind: "not_in_list"; values: string[] }
  | { kind: "refused" };

/** What the server's `toTypedValue` would refuse, found before sending. */
export function fieldError(def: AttributeDef, field: FieldValue): FieldError | null {
  if (def.type === "number" && typeof field === "string" && field.trim() !== "") {
    const n = Number(field.trim());
    if (!Number.isFinite(n)) return { kind: "number" };
    const rule = BUILDER_NUMBER_RULES[def.key];
    if (rule && !rule.allowed(n)) return { kind: "rule", hint: rule.hint };
  }
  if (def.type === "enum" || def.type === "enum_multi") {
    const values = unlisted(def, field);
    if (values.length) return { kind: "not_in_list", values };
  }
  return null;
}

/**
 * The attribute a 400 from the attributes route is about: its message names the key
 * (`Attribute "poe_ports" (number): …`, `uplink_ports must be …`). Only used to place our own
 * sentence next to that field; the API's text is never shown.
 */
export function refusedAttribute(message: string | null, defs: AttributeDef[]): string | null {
  if (!message) return null;
  const key =
    /^Attribute "([^"]+)"/.exec(message)?.[1] ?? /^([a-z0-9_]+) must be /.exec(message)?.[1];
  return defs.find((d) => d.key === key)?.id ?? null;
}

/**
 * Whether this role may fill in door fields of this door product, as the API answers it: it
 * offers the door fields of a product that has none, and marks them read-only for a role that may
 * not. Other products say nothing about door fields (issue 2400).
 */
export function mayEditDoorFields(data: Attributes): boolean {
  if (!data.door_product) return false;
  if (data.door_attributes.length) return true;
  const door = data.attributes.filter((d) => isDoorKey(d.key));
  return door.length > 0 && !door.some((d) => data.read_only.includes(d.id));
}

// --- Model, warranty and key specs ---

export type DetailsForm = {
  model_number: string;
  mpn: string;
  warranty: string;
  features: string;
  key_specs: string;
  needs_photo: boolean;
  featured: boolean;
};
export type DetailsKey = keyof DetailsForm;

export const DETAILS_LIMITS = {
  model: CONTENT_LIMITS.model,
  mpn: CONTENT_LIMITS.mpn,
  warranty: CONTENT_LIMITS.warranty_months,
  features: CONTENT_LIMITS.list_items,
  line: CONTENT_LIMITS.list_item,
  specs: CONTENT_LIMITS.key_specs,
  specName: CONTENT_LIMITS.spec_label,
} as const;

export const detailsPath = (productId: string) => `/admin/products/${productId}/details` as const;

const str = (v: unknown) => (typeof v === "string" ? v : "");
export const linesOf = (text: string) =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

/** The form from the product's metadata, as the Medusa card reads it. */
export function detailsFormFrom(metadata: Record<string, unknown> | null | undefined): DetailsForm {
  const m = metadata ?? {};
  const specs = m.key_specs && typeof m.key_specs === "object" ? m.key_specs : {};
  return {
    model_number: str(m.model_number),
    mpn: str(m.mpn),
    warranty: typeof m.warranty === "number" && m.warranty > 0 ? String(m.warranty) : "",
    features: (Array.isArray(m.features) ? m.features : [])
      .filter((x) => typeof x === "string")
      .join("\n"),
    // What the product page prints: text and number values only.
    key_specs: Object.entries(specs as Record<string, unknown>)
      .filter(([, v]) => typeof v === "string" || typeof v === "number")
      .map(([k, v]) => specLine(k, String(v)))
      .join("\n"),
    needs_photo: m.needs_photo === true,
    featured: m.featured === true,
  };
}

/**
 * The form holds the spec rows as "name<TAB>value" lines. A tab, not a colon: a name may have one
 * ("Ratio 16:9"), and a tab cannot be typed in a one-line field (review of #2409). The product
 * itself stores an object, `{name: value}`.
 */
const SPEC_SEP = "\t";
const untab = (text: string) => text.replace(/\t/g, " ").trim();
export const specLine = (name: string, value: string) => `${untab(name)}${SPEC_SEP}${untab(value)}`;

/** One form line as name and value; a line without a value keeps it empty (an error). */
export function splitSpecLine(line: string): { name: string; value: string } {
  const at = line.indexOf(SPEC_SEP);
  // Only a value: the tab is its first character.
  return at < 0
    ? { name: line.trim(), value: "" }
    : { name: line.slice(0, at).trim(), value: line.slice(at + 1).trim() };
}

/** The form's spec lines; not trimmed, so a row with only a value keeps its tab. */
export const specLinesOf = (text: string) => text.split("\n").filter((l) => l.trim());

/**
 * What the shop's schema cannot see once the rows are an object: a row with a value and no name,
 * and two rows with the same name (the second would silently replace the first).
 */
export function specRowsError(text: string): DetailsError | null {
  const seen = new Set<string>();
  for (const line of specLinesOf(text)) {
    const { name, value } = splitSpecLine(line);
    if (!name) return { kind: "spec_no_name", value };
    const key = name.toLowerCase();
    if (seen.has(key)) return { kind: "spec_duplicate", name };
    seen.add(key);
  }
  return null;
}

/** The form's spec lines as the object the product stores. */
export function specsOf(text: string): Record<string, string> {
  return Object.fromEntries(
    specLinesOf(text).map((l) => {
      const { name, value } = splitSpecLine(l);
      return [name, value];
    }),
  );
}

const sendable = (f: DetailsForm) => ({
  model_number: f.model_number.trim(),
  mpn: f.mpn.trim(),
  warranty: /^\d+$/.test(f.warranty.trim()) ? Number(f.warranty) : f.warranty.trim(),
  features: linesOf(f.features),
  key_specs: specsOf(f.key_specs),
  needs_photo: f.needs_photo,
  featured: f.featured,
});

/**
 * Only the keys that changed are sent: the route asks `catalogue.edit` only when the warranty or
 * the featured switch is in the body. Null when nothing changed.
 */
export function detailsPatch(
  saved: DetailsForm,
  form: DetailsForm,
): Record<string, unknown> | null {
  const before = sendable(saved);
  const after = sendable(form);
  const patch: Record<string, unknown> = {};
  for (const k of Object.keys(after) as DetailsKey[]) {
    if (JSON.stringify(after[k]) !== JSON.stringify(before[k])) patch[k] = after[k];
  }
  return Object.keys(patch).length ? patch : null;
}

export type DetailsError =
  | { kind: "too_long"; max: number }
  | { kind: "html" }
  | { kind: "warranty" }
  | { kind: "too_many"; max: number }
  | { kind: "line_too_long"; line: string; max: number }
  | { kind: "spec_name"; name: string }
  | { kind: "spec_value"; name: string }
  | { kind: "mpn" }
  | { kind: "spec_no_name"; value: string }
  | { kind: "spec_duplicate"; name: string }
  | { kind: "check" };

/** Errors per form field, checked with the schema the server uses on save. */
export function detailsErrors(
  patch: Record<string, unknown> | null,
): Partial<Record<DetailsKey, DetailsError>> {
  if (!patch) return {};
  const result = productDetailsSchema.safeParse(patch);
  if (result.success) return {};
  const out: Partial<Record<DetailsKey, DetailsError>> = {};
  for (const issue of result.error.issues) {
    const [field, sub] = issue.path.map(String) as [DetailsKey, string | undefined];
    if (!field || out[field]) continue;
    out[field] = errorOf(issue, field, sub, patch);
  }
  return out;
}

type Issue = { code: string; message: string; maximum?: unknown };

function errorOf(
  issue: Issue,
  field: DetailsKey,
  sub: string | undefined,
  patch: Record<string, unknown>,
): DetailsError {
  if (field === "warranty") return { kind: "warranty" };
  if (issue.message === "plain text only, no HTML tags") return { kind: "html" };
  if (field === "key_specs") {
    if (sub === undefined) return { kind: "too_many", max: DETAILS_LIMITS.specs };
    if (issue.code === "too_small") return { kind: "spec_value", name: sub };
    if (issue.code === "too_big") {
      return { kind: "line_too_long", line: sub, max: DETAILS_LIMITS.line };
    }
    return { kind: "spec_name", name: sub };
  }
  if (field === "features") {
    if (sub === undefined) return { kind: "too_many", max: DETAILS_LIMITS.features };
    const line = (patch.features as string[])[Number(sub)] ?? "";
    return { kind: "line_too_long", line, max: DETAILS_LIMITS.line };
  }
  if (issue.code === "too_big") {
    return { kind: "too_long", max: field === "mpn" ? DETAILS_LIMITS.mpn : DETAILS_LIMITS.model };
  }
  if (field === "mpn") return { kind: "mpn" };
  return { kind: "check" };
}

// --- Safety wording ---

/** Links and page paths are not text a customer reads. */
const LINK = /(^|\s)\/\S*|https?:\/\/\S*/g;

/**
 * The safety words in a text (issue 1881), from the one shared list the import and the Medusa
 * admin use (`@technova/clients/safety-wording`). A warning only: the save goes ahead.
 */
export function safetyWords(text: string): string[] {
  const read = text.replace(LINK, "$1 ");
  return [...safetyWordings(read), ...powerCutWordings(read)];
}
