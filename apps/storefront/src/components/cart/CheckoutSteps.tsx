import { cx } from "@technova/ui";

/**
 * Step indicator Cart → Checkout → Payment → Done (T-06 198:6721; #908).
 * Desktop renders 28 px circles with 100×2 px connectors, left-aligned (732 px for 4 steps).
 */
export function CheckoutSteps({
  label,
  steps,
  current,
}: {
  label: string;
  steps: readonly string[];
  /** Index of the current step. */
  current: number;
}) {
  return (
    <nav aria-label={label}>
      <ol className="flex w-full items-center text-caption md:w-fit md:text-body">
        {steps.map((s, i) => (
          <li
            key={s}
            aria-current={i === current ? "step" : undefined}
            className="flex flex-1 items-center last:flex-none md:flex-none"
          >
            <span className="flex items-center gap-1.5 md:gap-2">
              <span
                aria-hidden
                className={cx(
                  "flex size-6 shrink-0 items-center justify-center rounded-full text-caption font-semibold md:size-7",
                  i <= current
                    ? "bg-brand-primary text-brand-on-primary"
                    : "border border-line-strong bg-surface-card text-fg-muted",
                )}
              >
                {i + 1}
              </span>
              <span
                className={cx(
                  "whitespace-nowrap",
                  i === current ? "font-semibold text-fg-primary" : "text-fg-muted",
                )}
              >
                {s}
              </span>
            </span>
            {i < steps.length - 1 ? (
              <span
                aria-hidden
                className="mx-1 h-0.5 min-w-1.5 flex-1 bg-line-default md:mx-4 md:w-25 md:flex-none"
              />
            ) : null}
          </li>
        ))}
      </ol>
    </nav>
  );
}
