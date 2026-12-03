"use client";

import { useTranslations } from "next-intl";

// 500 / 503 state for any page under a locale. Medusa outages surface here as
// MedusaUnavailableError (lib/data/store.ts).
export default function ErrorPage({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useTranslations("error");
  return (
    <main id="main" className="mx-auto max-w-page px-gutter py-16">
      <h1 className="text-h1">{t("title")}</h1>
      <p className="mt-4 text-fg-secondary">{t("body")}</p>
      <button
        type="button"
        onClick={reset}
        className="mt-6 rounded-button bg-brand-primary px-4 py-2 text-brand-on-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
      >
        {t("retry")}
      </button>
    </main>
  );
}
