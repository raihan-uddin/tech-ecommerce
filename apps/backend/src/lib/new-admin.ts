/** Where the new admin (`apps/admin`) is, for the links to it in Medusa's admin (issue 384). */
export type NewAdmin = {
  /** `https://panel.<domain>`, without a slash at the end. */
  url: string;
  /** `admin.catalogue.modern`: product links prefer the new admin. Never closes a Medusa page. */
  catalogue_modern: boolean;
};

/**
 * The new admin of this installation, or null when it is switched off (the default), so no link
 * can lead nowhere. It is on when COMPOSE_PROFILES, the value that starts its container, names
 * `admin` (infra/compose.prod.yaml); its address follows from the shop's own (`STOREFRONT_URL`).
 */
export function newAdmin(env: Record<string, string | undefined> = process.env): NewAdmin | null {
  const profiles = (env.COMPOSE_PROFILES ?? "").split(",").map((p) => p.trim());
  if (!profiles.includes("admin")) return null;
  try {
    const shop = new URL(env.STOREFRONT_URL ?? "");
    if (shop.protocol !== "https:") return null;
    return {
      url: `https://panel.${shop.host}`,
      catalogue_modern: env.ADMIN_CATALOGUE_MODERN === "on",
    };
  } catch {
    return null;
  }
}
