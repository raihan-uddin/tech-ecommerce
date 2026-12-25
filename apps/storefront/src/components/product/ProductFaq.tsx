import { cx } from "@technova/ui";
import { IconMinus, IconPlus } from "@technova/ui/icons";
import type { Locale } from "next-intl";
import { getTranslations } from "next-intl/server";
import type { FaqEntry } from "../../lib/reviews.ts";

// Product FAQ (issue 327): the answered questions staff marked "Show in product FAQ". Server
// rendered from the cached list, so the HTML is the same for every visitor (ADR 0006). The text is
// typed by a customer and by staff: it is printed as text, never as HTML. The FAQPage JSON-LD is
// built from the same entries (`productFaqJsonLd`), so it says exactly what this block shows.
// Native <details>, as the /faq page: it works without JavaScript and every answer is in the HTML.

const summary = cx(
  "flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-5 py-4",
  "[&::-webkit-details-marker]:hidden",
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
);

export async function ProductFaq({
  entries,
  locale,
  className,
}: {
  entries: FaqEntry[];
  locale: Locale;
  className?: string;
}) {
  if (!entries.length) return null;
  const t = await getTranslations({ locale, namespace: "reviews" });
  return (
    <section
      aria-labelledby="product-faq-title"
      data-testid="product-faq"
      className={cx("flex flex-col gap-3", className)}
    >
      <h2 id="product-faq-title" className="text-h3 text-fg-primary md:text-h2">
        {t("faqTitle")}
      </h2>
      <div className="overflow-hidden rounded-card border border-line-default bg-surface-card">
        {entries.map((entry) => (
          <details
            key={entry.id}
            className="group border-b border-line-default last:border-b-0"
            data-testid="product-faq-item"
          >
            <summary className={summary}>
              <span
                className="text-body font-semibold wrap-anywhere whitespace-pre-line text-fg-primary group-open:text-brand-primary-text"
                data-testid="product-faq-question"
              >
                {entry.question}
              </span>
              <span aria-hidden className="relative size-5 shrink-0 text-fg-secondary">
                <IconPlus size={20} className="group-open:hidden" />
                <IconMinus size={20} className="hidden group-open:block" />
              </span>
            </summary>
            <div className="flex flex-col gap-2 px-5 pb-4">
              <p
                className="text-body wrap-anywhere whitespace-pre-line text-fg-secondary"
                data-testid="product-faq-answer"
              >
                {entry.answer}
              </p>
              <p className="text-caption text-fg-secondary">
                {t("answeredBy", { name: entry.answeredBy })}
              </p>
            </div>
          </details>
        ))}
      </div>
    </section>
  );
}
