import { getTranslations } from "next-intl/server";
import { Link } from "../../i18n/navigation.ts";

export default async function NotFound() {
  const t = await getTranslations("notFound");
  return (
    <main id="main" className="mx-auto max-w-page px-gutter py-16">
      <h1 className="text-h1">{t("title")}</h1>
      <p className="mt-4 text-fg-secondary">{t("body")}</p>
      <Link
        href="/"
        className="tap-target mt-6 inline-block text-brand-primary-text underline focus-visible:outline-2 focus-visible:outline-focus-ring"
      >
        {t("back")}
      </Link>
    </main>
  );
}
