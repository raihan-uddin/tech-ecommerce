import { getLocale, getTranslations } from "next-intl/server";
import {
  statusPrimaryLink,
  statusSecondaryLink,
} from "../../../../components/status/StatusPage.tsx";
import { builderContact } from "../../../../lib/builder/page.ts";
import { builderOn } from "../../../../lib/builder/server.ts";
import { href } from "../../../../lib/catalog/categories.ts";
import { routes } from "../../../../lib/routes.ts";

// A shared package link that does not open (issue 1786): withdrawn by staff, ended or mistyped.
// They cannot be told apart, so one text fits all; status 404. Without the 404 log's reporter:
// whoever has a code can open its package, and an ended one may work again.
export default async function DeadShareLink() {
  const locale = await getLocale();
  const [t, contact, builder] = await Promise.all([
    getTranslations("sharedPackage"),
    builderContact(locale),
    builderOn(),
  ]);
  const quotations = href(routes.accountQuotations, locale);
  return (
    <main
      id="main"
      className="mx-auto flex w-full max-w-page flex-col items-center px-gutter pb-16 pt-10 md:pb-24 md:pt-24"
    >
      <h1 className="text-center text-h2 text-fg-primary md:text-h1">{t("deadTitle")}</h1>
      <p className="mt-3 max-w-search text-center text-body-lg text-fg-secondary">
        {t("deadText")}
      </p>
      {contact.hotline ? (
        <a
          href={contact.contact}
          className="mt-3 inline-flex min-h-11 items-center text-body-lg font-semibold text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
        >
          {contact.hotline}
        </a>
      ) : null}
      <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
        {builder ? (
          <>
            {statusPrimaryLink(href(routes.builder, locale), t("deadBuild"))}
            {statusSecondaryLink(quotations, t("deadQuotations"))}
          </>
        ) : (
          statusPrimaryLink(quotations, t("deadQuotations"))
        )}
      </div>
    </main>
  );
}
