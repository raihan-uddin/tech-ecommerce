import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { AuthShell } from "../../../../../components/auth/AuthShell.tsx";
import { href } from "../../../../../lib/catalog/categories.ts";
import { routes } from "../../../../../lib/routes.ts";

// Facebook data deletion status /account/facebook/deletion (#920). Meta's data-deletion callback
// (backend POST /hooks/facebook/data-deletion) removes the Facebook login at once and answers with
// this page's address and a confirmation code; the page says what was deleted and what stays.
// Also the "data deletion instructions" a person can read without a request.

export const dynamic = "force-dynamic";

type Props = PageProps<"/[locale]/account/facebook/deletion">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "auth" });
  return { title: t("fbDeletionTitle"), robots: { index: false, follow: false } };
}

export default async function FacebookDeletionPage({ params, searchParams }: Props) {
  const [{ locale: raw }, query] = await Promise.all([params, searchParams]);
  const locale = raw as Locale;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "auth" });
  const code =
    typeof query.code === "string" && /^[0-9a-f]{16}$/.test(query.code) ? query.code : null;
  return (
    <AuthShell
      locale={locale}
      crumb={t("fbDeletionTitle")}
      heading={t("fbDeletionTitle")}
      intro={code ? t("fbDeletionDone") : t("fbDeletionHow")}
      aside={
        <a
          href={href(routes.privacy, locale)}
          className="font-semibold text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring"
        >
          {t("fbDeletionPrivacy")}
        </a>
      }
    >
      {code ? (
        <p className="text-body text-fg-primary">
          {t("fbDeletionCode")} <code className="font-semibold">{code}</code>
        </p>
      ) : null}
      <p className="text-body text-fg-secondary">{t("fbDeletionKept")}</p>
    </AuthShell>
  );
}
