import { cx } from "./cx.ts";
import { formatNumber } from "./format.ts";
import { IconStar } from "./icons/generated.tsx";

// Read-only star rating (issue 1074). No Figma frame: the stars use the `rating` token
// (packages/tokens), the count uses fg-secondary as the token's "rating count" use says.
// No rating input here: reviews are issue 190.

export type RatingSize = "sm" | "md" | "lg";

const sizes: Record<RatingSize, { star: 14 | 16 | 20; text: string }> = {
  sm: { star: 14, text: "text-caption" },
  md: { star: 16, text: "text-body-sm" },
  lg: { star: 20, text: "text-body" },
};

export interface RatingProps {
  /** Average rating, 0 to 5. Clamped; the stars round to the nearest half. */
  value: number;
  /**
   * Accessible name, e.g. "Rated 4.5 out of 5" / "5-এর মধ্যে 4.5 রেটিং". Required: no English
   * defaults. The whole component is one image for screen readers, so when `count` or
   * `showValue` is set, say it here too ("Rated 4.5 out of 5, 12 reviews"). Never empty: an
   * image without a name fails axe.
   */
  label: string;
  size?: RatingSize;
  /**
   * Show the number next to the stars, one decimal: "4.5". Latin digits on both locales. On by
   * default: the `rating` token is below 3:1 on light surfaces, so the stars alone fail WCAG
   * 1.4.11. Turn it off only where the rating is written out in visible text nearby.
   */
  showValue?: boolean;
  /** Number of reviews, shown as "(12)". Latin digits on both locales. */
  count?: number;
  className?: string;
}

/** Five stars with half steps. Filled and empty stars differ by shape (fill), not only colour. */
export function Rating({
  value,
  label,
  size = "md",
  showValue = true,
  count,
  className,
}: RatingProps) {
  // NaN (no reviews: 0 / 0) shows as 0, never "NaN".
  const clamped = Number.isFinite(value) ? Math.min(5, Math.max(0, value)) : value > 0 ? 5 : 0;
  const shownCount =
    count !== undefined && Number.isFinite(count) && count >= 0 ? Math.round(count) : null;
  const halves = Math.round(clamped * 2);
  const { star, text } = sizes[size];
  return (
    <span
      role="img"
      aria-label={label}
      className={cx("inline-flex items-center gap-1.5", text, className)}
    >
      <span className="inline-flex gap-0.5 text-rating">
        {[0, 1, 2, 3, 4].map((i) => {
          const fill = Math.min(2, Math.max(0, halves - i * 2)); // 0 empty, 1 half, 2 full
          return (
            <span key={i} className="relative inline-flex" data-star={fill}>
              <IconStar size={star} {...(fill === 2 ? { fill: "currentColor" } : {})} />
              {fill === 1 ? (
                <span className="absolute inset-y-0 start-0 flex w-1/2 overflow-hidden">
                  <IconStar size={star} fill="currentColor" />
                </span>
              ) : null}
            </span>
          );
        })}
      </span>
      {showValue ? (
        <span className="font-semibold text-fg-primary">{clamped.toFixed(1)}</span>
      ) : null}
      {shownCount !== null ? (
        <span className="text-fg-secondary">({formatNumber(shownCount)})</span>
      ) : null}
    </span>
  );
}
