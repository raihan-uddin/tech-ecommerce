import { Logo, logoSetFrom } from "@technova/ui";
import { IconLock, IconPhone } from "@technova/ui/icons";
import type { Locale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { href } from "../../lib/catalog/categories.ts";
import { getBusinessSettings } from "../../lib/data/settings.ts";
import { routes } from "../../lib/routes.ts";
import { site } from "../../lib/site.ts";
import { CheckoutSteps } from "../cart/CheckoutSteps.tsx";

const logo = logoSetFrom(site.logos, "/brand/", site.logo);

/**
 * Checkout header (T-07 Header / Checkout 198:7689): logo, "Secure checkout", the steps from
 * desktop up and the help phone. No menus, search or account links: the logo is the only way out.
 * Each page renders it with its own step (checkout 1, payment return 2), so the shared layout
 * never names a step the shopper is not on.
 */
export async function CheckoutHeader({ locale, step }: { locale: Locale; step: number }) {
  const [t, tCart, settings] = await Promise.all([
    getTranslations({ locale, namespace: "checkout" }),
    getTranslations({ locale, namespace: "cart" }),
    getBusinessSettings(),
  ]);
  const hotline = settings?.hotline;
  return (
    <header className="bg-brand-primary-dark text-fg-inverse">
      <div className="mx-auto flex h-14 max-w-page items-center justify-between gap-4 px-gutter md:h-18">
        <div className="flex items-center gap-4">
          <a
            href={href(routes.home, locale)}
            className="tap-target shrink-0 rounded-sm focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            <Logo logo={logo} name={site.name} surface="dark" height={32} />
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
            className="tap-target flex shrink-0 items-center gap-1.5 rounded-sm text-body focus-visible:outline-2 focus-visible:outline-focus-ring"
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
