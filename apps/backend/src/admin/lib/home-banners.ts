import type { Text } from "./i18n";

/**
 * The texts of a banner written in English with no Bangla (issue 329), by their labels: the
 * Bangla site shows the English text for them. The home banners screen warns; it never blocks.
 */
export function missingBangla(
  item: Record<string, unknown>,
  fields: readonly (readonly [string, Text, boolean])[],
): Text[] {
  return fields.flatMap(([field, label]) => {
    const text = item[field] as { en?: string; bn?: string } | undefined;
    return text?.en?.trim() && !text.bn?.trim() ? [label] : [];
  });
}
