import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { loadClient } from "../../../lib/client";
import { staffLoginSettings } from "../../../lib/staff/login-settings";

// Read before sign-in, so the login page shows the shop instead of Medusa's own branding
// (widgets/login-brand.tsx). Listed in PUBLIC_ADMIN_PATHS (lib/rbac/guard.ts). It answers only
// what the shop itself shows on every page, the display name and the logo's public URL, and the
// shortest staff password, which the invite and reset pages show as a rule (issue 2137).
export const AUTHENTICATE = false;

/**
 * The storefront's logo file for a theme's logo variant (client.json `theme.logo`: A–D). `dark`
 * gives the version drawn for dark backgrounds (`logo-<v>-dark.svg`, shipped next to each logo).
 */
export function logoUrl(
  storefront: string | undefined,
  variant: unknown,
  dark = false,
): string | null {
  if (!storefront) return null;
  const v = typeof variant === "string" && /^[A-Da-d]$/.test(variant) ? variant.toLowerCase() : "a";
  try {
    return new URL(`/brand/logo-${v}${dark ? "-dark" : ""}.svg`, storefront).toString();
  } catch {
    return null;
  }
}

/** GET /admin/login-brand (no sign-in): `{ name, logo_url, logo_dark_url, password_min_length }`. */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const client = (await loadClient()) as unknown as {
    displayName?: string;
    theme?: { logo?: unknown };
  };
  res.set("Cache-Control", "public, max-age=300");
  res.json({
    name: client.displayName ?? null,
    logo_url: logoUrl(process.env.STOREFRONT_URL, client.theme?.logo),
    logo_dark_url: logoUrl(process.env.STOREFRONT_URL, client.theme?.logo, true),
    password_min_length: (await staffLoginSettings(req.scope)).password_min_length,
  });
}
