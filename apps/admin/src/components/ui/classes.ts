import { cx } from "@technova/ui";

/**
 * B · Modern's buttons (149:2608 Preview, 149:2610 Save): a pill, 13 px semibold. For links and
 * buttons alike: `<a className={pillClass("primary")}>`.
 */
export function pillClass(
  variant: "primary" | "secondary" | "ghost" = "secondary",
  className?: string,
) {
  return cx(
    "inline-flex min-h-10 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-4 py-2.5 text-body-sm font-semibold transition-[filter,background-color,border-color]",
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:cursor-not-allowed disabled:opacity-50",
    variant === "primary" && "bg-brand-primary text-brand-on-primary hover:brightness-95",
    variant === "secondary" &&
      "border border-line-default bg-surface-card text-fg-primary hover:border-line-strong hover:bg-surface-page",
    variant === "ghost" && "text-brand-primary-text hover:bg-brand-primary-soft",
    className,
  );
}

/** The B · Modern card (149:2614): 20 px radius, 22 px padding from md, the floating shadow. */
export const cardClass =
  "flex min-w-0 flex-col gap-3.5 rounded-3xl border border-line-default bg-surface-card p-4 shadow-float md:p-5.5";
