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
  /** Header logo option (client.json `theme.logo`). */
  logo: LogoOption;
  /** clients/<id>/brand/logos.json; the files are copied to public/brand/ at build. */
  logos: LogoManifest;
  /** Feature flags the pages read (builder button, installation wording, bulk prices). */
  features: Pick<Client["features"], "packageBuilder" | "installation" | "quantityPrices" | "emi">;
  /** Home promo banners (client.json `home.promoBanners`; no CMS at launch, issue 140). */
  promoBanners: Client["home"]["promoBanners"];
  /** Home hero slides and side banners (client.json `home`; Payload hero later, issue 574). */
  heroSlides: Client["home"]["heroSlides"];
  heroBanners: Client["home"]["heroBanners"];
  /** The sign-in panel's image (client.json `auth.panelImage`); the product photo grid without it. */
  authPanelImage: string | undefined;
  /** Mega menu promo tiles per top-level category (client.json `home.menuPromos`, F-07b). */
  menuPromos: Client["home"]["menuPromos"];
  /** Home guided shopping rows (client.json `home.shopByPlace` and `home.shopByNeed`, 198:173). */
  shopByPlace: Client["home"]["shopByPlace"];
  shopByNeed: Client["home"]["shopByNeed"];
  /** Showrooms from client.json `seed.showrooms` (first values; admin settings hold the live ones). For /llms.txt. */
  showrooms: { name: string; street: string; locality: string; phone?: string }[];
  /** Subtitle under "Featured Products" (client.json `home.featuredSubtitle`). */
  featuredSubtitle: Client["home"]["featuredSubtitle"];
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
    logo: client.theme.logo,
    logos,
    features: {
      packageBuilder: client.features.packageBuilder,
      installation: client.features.installation,
      quantityPrices: client.features.quantityPrices,
      emi: client.features.emi,
    },
    promoBanners: client.home.promoBanners,
    heroSlides: client.home.heroSlides,
    heroBanners: client.home.heroBanners,
    authPanelImage: client.auth.panelImage,
    menuPromos: client.home.menuPromos,
    shopByPlace: client.home.shopByPlace,
    shopByNeed: client.home.shopByNeed,
    showrooms: client.seed.showrooms.map((r) => ({
      name: r.name,
      street: r.address.street,
      locality: r.address.locality,
      ...(r.phone ? { phone: r.phone } : {}),
    })),
    featuredSubtitle: client.home.featuredSubtitle,
  };
}

/** The fields browser code reads (lib/site-browser.ts, issue 1449), as next.config inlines them. */
export function siteForBrowser(site: SiteConfig) {
  return {
    id: site.id,
    theme: site.theme,
    domains: site.domains,
    locales: site.locales,
    defaultLocale: site.defaultLocale,
    features: { packageBuilder: site.features.packageBuilder },
  };
}
