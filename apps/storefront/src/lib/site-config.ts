import type { Client } from "@technova/clients";
import type { LogoManifest, LogoOption } from "@technova/ui";

/** The part of clients/<id>/client.json the storefront may ship in its bundle. */
export interface SiteConfig {
  id: string;
  name: string;
  /** Canonical (first) production domain. */
  domain: string;
  /** Every production domain from client.json. */
  domains: string[];
  locales: Client["locales"];
  defaultLocale: Client["defaultLocale"];
  theme: string;
  appearance: Client["theme"]["appearance"];
  /** Header logo option. Becomes client.json `theme.logo` once issue 653 lands; "A" until then. */
  logo: LogoOption;
  /** clients/<id>/brand/logos.json; the files are copied to public/brand/ at build. */
  logos: LogoManifest;
  /** Feature flags the shell reads (builder button, installation wording). */
  features: Pick<Client["features"], "packageBuilder" | "installation">;
}

export function toSiteConfig(client: Client, logos: LogoManifest): SiteConfig {
  const domain = client.domains[0];
  if (!domain) throw new Error(`client ${client.id} has no domain`);
  return {
    id: client.id,
    name: client.displayName,
    domain,
    domains: client.domains,
    locales: client.features.bangla ? client.locales : ["en"],
    defaultLocale: client.defaultLocale,
    theme: client.theme.preset,
    // Dark mode for shoppers is off at launch (HANDOFF §2): only the darkMode flag allows it.
    appearance: client.features.darkMode ? client.theme.appearance : "light",
    logo: "A",
    logos,
    features: {
      packageBuilder: client.features.packageBuilder,
      installation: client.features.installation,
    },
  };
}
