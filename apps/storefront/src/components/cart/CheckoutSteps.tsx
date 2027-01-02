import { cx } from "@technova/ui";

/**
 * Step indicator Cart → Checkout → Payment → Done (T-06 198:6721, T-07 header 198:7689; #908, #913).
 * `default` renders 28 px circles with 100×2 px connectors on light surfaces; `header` renders
 * compact inverse steps inside the dark checkout header.
 */
export function CheckoutSteps({
  label,
  steps,
  current,
  variant = "default",
  mobileChips = false,
}: {
  label: string;
  steps: readonly string[];
  /** Index of the current step. */
  current: number;
  variant?: "default" | "header";
  /** Render compact 26 px pill chips below md (M08 checkout mobile, #914). */
  mobileChips?: boolean;
}) {
  const inHeader = variant === "header";
  return (
    <nav aria-label={label}>
      <ol
        className={cx(
          "flex items-center",
          inHeader
            ? "w-fit text-caption"
            : mobileChips
              ? "flex-wrap gap-1.5 text-caption md:w-fit md:flex-nowrap md:gap-0 md:text-body"
              : "w-full text-caption md:w-fit md:text-body",
        )}
      >
        {steps.map((s, i) => (
          <li
            key={s}
            aria-current={i === current ? "step" : undefined}
            className={cx(
              "flex items-center",
              inHeader || mobileChips ? "flex-none" : "flex-1 last:flex-none md:flex-none",
            )}
          >
            <span
              className={cx(
                "flex items-center",
                inHeader ? "gap-1.5" : "gap-1.5 md:gap-2",
                mobileChips &&
                  cx(
                    "max-md:h-6.5 large-text:h-auto! max-md:rounded-full max-md:px-2.5 max-md:text-caption",
                    i === current
                      ? "max-md:bg-brand-primary max-md:font-semibold max-md:text-brand-on-primary"
                      : i < current
                        ? "max-md:bg-brand-primary-soft max-md:font-medium max-md:text-brand-primary-text"
                        : "max-md:border max-md:border-line-default max-md:bg-surface-card max-md:text-fg-muted",
                  ),
              )}
            >
              <span
                aria-hidden
                className={cx(
                  "flex shrink-0 items-center justify-center rounded-full text-caption font-semibold",
                  mobileChips && "max-md:hidden",
                  inHeader ? "size-6" : "size-6 md:size-7",
                  inHeader
                    ? i <= current
                      ? "bg-brand-highlight text-brand-on-highlight"
                      : "border border-fg-inverse-subtle text-fg-inverse-muted"
                    : i <= current
                      ? "bg-brand-primary text-brand-on-primary"
                      : "border border-line-strong bg-surface-card text-fg-muted",
                )}
              >
                {i + 1}
              </span>
              <span
                className={cx(
                  "whitespace-nowrap",
                  mobileChips && "max-md:text-inherit",
                  inHeader
                    ? i === current
                      ? "font-semibold text-fg-inverse"
                      : "text-fg-inverse-muted"
                    : i === current
                      ? "font-semibold text-fg-primary"
                      : "text-fg-muted",
                )}
              >
                {s}
              </span>
            </span>
            {i < steps.length - 1 ? (
              <span
                aria-hidden
                className={cx(
                  "h-0.5",
                  mobileChips && "max-md:hidden",
                  inHeader
                    ? "mx-3 w-8 bg-fg-inverse-subtle"
                    : "mx-1 min-w-1.5 flex-1 bg-line-default md:mx-4 md:w-25 md:flex-none",
                )}
              />
            ) : null}
          </li>
        ))}
      </ol>
    </nav>
  );
}
