import { cx } from "@technova/ui";

/**
 * Step indicator Cart → Checkout → Done (T-06 / T-07). At launch payment (COD or pay at showroom)
 * is chosen on the checkout page, so the designed separate Payment step is folded into Checkout.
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
      <ol className="flex items-center gap-2 text-body">
        {steps.map((s, i) => (
          <li
            key={s}
            aria-current={i === current ? "step" : undefined}
            className="flex flex-1 items-center gap-2 last:flex-none"
          >
            <span
              aria-hidden
              className={cx(
                "flex size-6 shrink-0 items-center justify-center rounded-full text-caption font-semibold",
                i <= current
                  ? "bg-brand-primary text-brand-on-primary"
                  : "border border-line-strong text-fg-secondary",
              )}
            >
              {i + 1}
            </span>
            <span
              className={cx(
                "whitespace-nowrap",
                i === current ? "font-semibold text-fg-primary" : "text-fg-secondary",
              )}
            >
              {s}
            </span>
            {i < steps.length - 1 ? (
              <span aria-hidden className="h-px min-w-4 flex-1 bg-line-default" />
            ) : null}
          </li>
        ))}
      </ol>
    </nav>
  );
}
