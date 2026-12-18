import { Logo, logoSetFrom } from "@technova/ui";
import { IconLock, IconPhone } from "@technova/ui/icons";
import type { Locale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { href } from "../../lib/catalog/categories.ts";
import { getBusinessSettings, getStorefrontSettings } from "../../lib/data/settings.ts";
import { routes } from "../../lib/routes.ts";
import { site } from "../../lib/site.ts";
import { themeLogoSets } from "../../lib/theme.ts";
import { currentTheme } from "../../lib/theme-preview.ts";
import { CheckoutSteps } from "../cart/CheckoutSteps.tsx";

const builtInLogo = logoSetFrom(site.logos, "/brand/", site.logo);

/**
 * Checkout header (T-07 Header / Checkout 198:7689): logo, "Secure checkout", the steps from
 * desktop up and the help phone. No menus, search or account links: the logo is the only way out.
 * Each page renders it with its own step (checkout 1, payment return 2), so the shared layout
 * never names a step the shopper is not on.
 */
export async function CheckoutHeader({ locale, step }: { locale: Locale; step: number }) {
  const [t, tCart, settings, storefront] = await Promise.all([
    getTranslations({ locale, namespace: "checkout" }),
    getTranslations({ locale, namespace: "cart" }),
    getBusinessSettings(),
    getStorefrontSettings(),
  ]);
  const hotline = settings?.hotline;
  // The uploaded logos (issue 357) as in the shop header, or the admin's draft in a preview.
  const logo = themeLogoSets(await currentTheme(storefront?.theme), builtInLogo).shell;
  return (
    <header className="bg-brand-primary-dark text-fg-inverse">
      <div className="mx-auto flex h-14 max-w-page items-center justify-between gap-4 px-gutter md:h-18">
        {/* min-w-0 lets a wide logo shrink beside the phone link. The link box stays 44px
            (h-11) so the target is still large when the image scales down. */}
        <div className="flex min-w-0 items-center gap-4">
          <a
            href={href(routes.home, locale)}
            className="tap-target inline-flex h-11 min-w-0 items-center overflow-hidden rounded-sm focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            <Logo logo={logo} name={site.name} surface="dark" height={32} className="max-h-full" />
          </a>
          <span className="flex items-center gap-1.5 text-body font-semibold max-md:sr-only">
            <IconLock size={16} />
            {t("secure")}
          </span>
        </div>
        <div className="hidden lg:block">
          <CheckoutSteps
            label={tCart("steps")}
            steps={[
              tCart("stepCart"),
              tCart("stepCheckout"),
              tCart("stepPayment"),
              tCart("stepDone"),
            ]}
            current={step}
            variant="header"
          />
        </div>
        {hotline ? (
          <a
            href={`tel:${hotline.replace(/[^\d+]/g, "")}`}
            className="tap-target flex min-h-11 shrink-0 items-center gap-1.5 rounded-sm text-body focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            <IconPhone size={16} />
            <span className="max-md:sr-only">{t("needHelp", { phone: hotline })}</span>
            <span className="md:hidden">{hotline}</span>
          </a>
        ) : null}
      </div>
    </header>
  );
}
