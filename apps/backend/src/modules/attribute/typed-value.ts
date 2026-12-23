import { MedusaError } from "@medusajs/framework/utils";
import { BUILDER_NUMBER_RULES } from "../../lib/builder/attribute-rules";
import type { AttributeType } from "./models/attribute";

export type AttributeDef = {
  key: string;
  type: AttributeType;
  options?: { value: string }[] | null;
};

export type TypedValue = {
  value_text: string | null;
  value_list: string[] | null;
  value_number: number | null;
  value_bool: boolean | null;
};

const empty: TypedValue = {
  value_text: null,
  value_list: null,
  value_number: null,
  value_bool: null,
};

function invalid(attr: AttributeDef, raw: unknown, why: string): never {
  throw new MedusaError(
    MedusaError.Types.INVALID_DATA,
    `Attribute "${attr.key}" (${attr.type}): ${JSON.stringify(raw)} ${why}`,
  );
}

function checkOption(attr: AttributeDef, value: string, raw: unknown): string {
  if (attr.options?.length && !attr.options.some((o) => o.value === value)) {
    invalid(attr, raw, `is not one of ${attr.options.map((o) => o.value).join(", ")}`);
  }
  return value;
}

/** Validates a raw value against the attribute's type and puts it in the right typed column. */
export function toTypedValue(attr: AttributeDef, raw: unknown): TypedValue {
  switch (attr.type) {
    case "enum":
      if (typeof raw !== "string" || !raw) invalid(attr, raw, "must be a non-empty string");
      return { ...empty, value_text: checkOption(attr, raw, raw) };
    case "enum_multi": {
      const list = typeof raw === "string" ? [raw] : raw;
      if (!Array.isArray(list) || !list.length || !list.every((v) => typeof v === "string" && v)) {
        invalid(attr, raw, "must be a non-empty list of strings");
      }
      return { ...empty, value_list: [...new Set(list.map((v) => checkOption(attr, v, raw)))] };
    }
    case "number": {
      const n = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : raw;
      if (typeof n !== "number" || !Number.isFinite(n)) invalid(attr, raw, "must be a number");
      // Builder number rules (issue 1518), the same as the catalogue import: every writer (admin
      // editor, spec CSV import, catalogue loader) goes through here.
      const rule = BUILDER_NUMBER_RULES[attr.key];
      if (rule && !rule.allowed(n)) {
        throw new MedusaError(
          MedusaError.Types.INVALID_DATA,
          `${attr.key} must be ${rule.hint}; got ${n}`,
        );
      }
      return { ...empty, value_number: n };
    }
    case "boolean":
      if (typeof raw !== "boolean") invalid(attr, raw, "must be true or false");
      return { ...empty, value_bool: raw };
    case "text":
      if (typeof raw !== "string" || !raw) invalid(attr, raw, "must be a non-empty string");
      return { ...empty, value_text: raw };
  }
}
