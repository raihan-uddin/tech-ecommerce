import type { Client } from "@technova/clients";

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
}

export function toSiteConfig(client: Client): SiteConfig {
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
  };
}
