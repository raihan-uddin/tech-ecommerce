import { cx } from "@technova/ui";
import { IconChevronDown, IconChevronRight } from "@technova/ui/icons";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

export interface HomeFaqItem {
  question: string;
  answerHtml: string;
}

/**
 * About + FAQ block (T-01 198:369, #145): client-written company paragraph on the left and a
 * 4-question native <details>/<summary> accordion on the right (reusing the client's FAQ Markdown
 * with settings placeholders filled). Hidden when neither About nor FAQ content exists.
 */
export function AboutFaqSection({
  aboutTitle,
  aboutParagraphs,
  aboutLink,
  faqTitle,
  faqItems,
  faqLink,
}: {
  aboutTitle: string;
  aboutParagraphs: string[];
  aboutLink?: { href: string; label: string } | undefined;
  faqTitle: string;
  faqItems: HomeFaqItem[];
  faqLink?: { href: string; label: string } | undefined;
}) {
  const hasAbout = aboutParagraphs.length > 0;
  const hasFaq = faqItems.length > 0;
  if (!hasAbout && !hasFaq) return null;

  return (
    <section
      aria-labelledby={hasAbout ? "home-about" : "home-faq"}
      className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12"
    >
      {hasAbout ? (
        <div
          className={cx(
            "flex flex-col gap-4 rounded-card border border-line-default bg-surface-card p-6",
            hasFaq ? "lg:col-span-5" : "lg:col-span-12",
          )}
        >
          <h2 id="home-about" className="text-h2 text-fg-primary">
            {aboutTitle}
          </h2>
          <div className="flex flex-col gap-3 text-body text-fg-secondary">
            {aboutParagraphs.map((p, i) => (
              <p key={i}>{p}</p>
            ))}
          </div>
          {aboutLink ? (
            <a
              href={aboutLink.href}
              className={cx(
                "inline-flex min-h-11 w-fit items-center gap-1.5 rounded-xs text-body font-semibold text-brand-primary-text hover:underline",
                focus,
              )}
            >
              {aboutLink.label}
              <IconChevronRight size={16} />
            </a>
          ) : null}
        </div>
      ) : null}

      {hasFaq ? (
        <div className={cx("flex flex-col gap-4", hasAbout ? "lg:col-span-7" : "lg:col-span-12")}>
          <div className="flex items-end justify-between gap-4">
            <h2 id="home-faq" className="text-h2 text-fg-primary">
              {faqTitle}
            </h2>
            {faqLink ? (
              <a
                href={faqLink.href}
                className={cx(
                  "tap-target inline-flex shrink-0 items-center gap-1.5 rounded-xs text-body font-semibold text-brand-primary-text hover:underline",
                  focus,
                )}
              >
                {faqLink.label}
                <IconChevronRight size={16} />
              </a>
            ) : null}
          </div>
          <div className="flex flex-col gap-2.5">
            {faqItems.map((item) => (
              <details
                key={item.question}
                className="group rounded-card border border-line-default bg-surface-card"
              >
                <summary
                  className={cx(
                    "flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-card px-5 py-3.5 text-body font-semibold text-fg-primary",
                    "[&::-webkit-details-marker]:hidden",
                    focus,
                  )}
                >
                  <span>{item.question}</span>
                  <IconChevronDown
                    size={18}
                    className="shrink-0 text-fg-secondary transition-transform group-open:rotate-180"
                  />
                </summary>
                <div
                  className={cx(
                    "flex flex-col gap-2 border-t border-line-default px-5 py-4 text-body text-fg-secondary",
                    "[&_a]:text-brand-primary-text [&_a]:underline [&_strong]:font-semibold [&_strong]:text-fg-primary [&_ul]:list-disc [&_ul]:ps-5",
                  )}
                  // Client-authored Markdown from repo; business setting placeholders are escaped.
                  dangerouslySetInnerHTML={{ __html: item.answerHtml }}
                />
              </details>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}
