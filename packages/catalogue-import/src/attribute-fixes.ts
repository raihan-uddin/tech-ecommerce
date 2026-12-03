/**
 * Reviewed corrections to the research attribute sheet (`clients/<id>/import/attribute-fixes.csv`).
 * The sheet itself is not in git (it carries ERP prices), so a correction lives here: a number (or,
 * for a text attribute, a value in its format) sets the value, `null` (an empty cell) removes one.
 */
export type AttributeFixes = Map<number, Record<string, number | string | null>>;

export class AttributeFixError extends Error {
  override name = "AttributeFixError";
}

/**
 * Parse attribute-fixes.csv (`erp_id,attribute,value,source`). Fails on anything it cannot apply
 * exactly: an ERP id not in the extract, an attribute that is neither a number attribute nor a text
 * attribute, a value that is not a number (or not in the text attribute's format), a pair given
 * twice, or a missing source (where the value comes from).
 */
export function loadAttributeFixes(
  rows: Record<string, string>[],
  numberAttributes: readonly string[],
  erpIds: Set<number>,
  textAttributes: Record<string, RegExp> = {},
): AttributeFixes {
  const out: AttributeFixes = new Map();
  rows.forEach((row, i) => {
    const where = `attribute-fixes.csv line ${i + 2}`;
    const id = Number(row.erp_id);
    const attribute = row.attribute?.trim() ?? "";
    const raw = row.value?.trim() ?? "";
    if (!Number.isInteger(id) || !erpIds.has(id))
      throw new AttributeFixError(`${where}: ERP id "${row.erp_id}" is not in the ERP extract`);
    const format = textAttributes[attribute];
    if (!format && !numberAttributes.includes(attribute))
      throw new AttributeFixError(`${where}: "${row.attribute}" is not a number attribute`);
    if (format && raw && !format.test(raw))
      throw new AttributeFixError(`${where}: "${raw}" is not a valid ${attribute}`);
    if (!format && raw && !Number.isFinite(Number(raw)))
      throw new AttributeFixError(`${where}: "${raw}" is not a number`);
    if (!row.source?.trim()) throw new AttributeFixError(`${where}: a source is required`);
    const fixes = out.get(id) ?? {};
    if (attribute in fixes)
      throw new AttributeFixError(`${where}: ${attribute} given twice for ${id}`);
    fixes[attribute] = !raw ? null : format ? raw : Number(raw);
    out.set(id, fixes);
  });
  return out;
}
