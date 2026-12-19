// The CMS admin's look per client (issue 589), built by lib/site-load.ts `loadCmsAdmin` and
// inlined by next.config.ts as TN_CMS_ADMIN. Payload's CLI (migrations, import map) loads the
// config without it: then the admin keeps Payload's own look.

/** One image in a light and a dark version, as data: URLs; width and height of the light one. */
export interface CmsAdminImage {
  light: string;
  dark: string;
  width: number;
  height: number;
}

export interface CmsAdminTheme {
  /** client.json displayName: the page title suffix and the logo's alt text. */
  name: string;
  /** The default palette's Payload theme (packages/tokens dist/payload-admin/<palette>.css). */
  css: string;
  /** The header logo (login screen). */
  logo: CmsAdminImage;
  /** The icon-only logo (nav). */
  icon: CmsAdminImage;
  /** The favicon (SVG). */
  favicon: string;
}

export function cmsAdminTheme(raw = process.env.TN_CMS_ADMIN): CmsAdminTheme | null {
  if (!raw) return null;
  return JSON.parse(raw) as CmsAdminTheme;
}
