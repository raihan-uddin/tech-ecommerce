import { createHash } from "node:crypto";

/** 409 of `POST /admin/products/:id/attributes` with `expected_version` (issue 2347). */
export const ATTRIBUTES_CHANGED_MESSAGE =
  "This product's specifications changed while you were editing. Load them again, check and save again.";

/** A stored value of one attribute of a product, as the module lists it. */
export type StoredAttributeValue = {
  attribute_id: string;
  value_text: string | null;
  value_list: string[] | null;
  value_number: unknown;
  value_bool: boolean | null;
};

/**
 * The version of a product's stored attribute values (issue 2347): a hash of the whole set, so a
 * client sends back the version it read and the save is refused when the set has moved on since.
 * It depends only on the values (in attribute id order), not on row ids or times: a save that
 * writes the same values again leaves the version as it was.
 */
export function attributeValuesVersion(values: readonly StoredAttributeValue[]): string {
  const canonical = [...values]
    .sort((a, b) =>
      a.attribute_id < b.attribute_id ? -1 : a.attribute_id > b.attribute_id ? 1 : 0,
    )
    .map((v) => [
      v.attribute_id,
      v.value_text ?? null,
      v.value_list ?? null,
      v.value_number === null || v.value_number === undefined ? null : Number(v.value_number),
      v.value_bool ?? null,
    ]);
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex").slice(0, 32);
}
