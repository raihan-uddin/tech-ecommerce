import { z } from "zod";

/**
 * Home "Shop by need" tiles edited in admin (issue 1271): the same fields as client.json
 * `home.shopByNeed`. Stored as the `shop_by_need` setting `{tiles}`. Without `tiles` (never saved,
 * or reset) the home page shows client.json's; a saved empty list hides the section.
 * The tile's photo always comes from its category.
 *
 * Shared by the setting's validation (backend), the admin form and the storefront.
 */

/** How many tiles the row has room for (Figma 198:194). */
export const NEED_TILES_MAX = 5;

const text = z.strictObject({
  en: z.string().trim().min(1).max(80),
  bn: z.string().trim().min(1).max(80).optional(),
});

export const needTileSchema = z.strictObject({
  /** An existing product category's handle; the backend checks it exists when saved. */
  category: z.string().regex(/^[a-z0-9-]+$/, "a category handle"),
  title: text,
  /** One short line under the title. */
  subtitle: text.optional(),
  /** A CategoryIcon name; the category's own icon when absent. */
  icon: z.string().min(1).max(40).optional(),
});

export const shopByNeedSchema = z.strictObject({
  tiles: z.array(needTileSchema).max(NEED_TILES_MAX).optional(),
});
export type ShopByNeed = z.output<typeof shopByNeedSchema>;
export type NeedTileSetting = z.output<typeof needTileSchema>;

/**
 * The tiles the home page shows: the setting's when it holds `tiles` (possibly none), else
 * client.json's. An invalid setting is ignored (`valid: false`), so it never breaks the page.
 */
export function effectiveShopByNeed<T extends object>(
  setting: unknown,
  fromClient: readonly T[],
): { tiles: readonly (T | NeedTileSetting)[]; valid: boolean } {
  const parsed = setting == null ? null : shopByNeedSchema.safeParse(setting);
  const tiles = parsed?.success ? parsed.data.tiles : undefined;
  return { tiles: tiles ?? fromClient, valid: parsed === null || parsed.success };
}
