import { cx } from "@technova/ui";
import { IconCamera } from "@technova/ui/icons";

/**
 * In place of a missing product photo (`needs_photo`, no thumbnail; issue 1310): the one placeholder
 * for cards, lists, the cart, search, checkout and order pages. It fills the box the photo would
 * have filled (same size and rounding, set by the caller), so nothing shifts when a photo arrives.
 * Hidden from assistive tech as a whole: the product's name next to it already says what it is,
 * so the "Photo coming soon" caption (`label`, only where there is room) would only be noise.
 */
export function NoPhoto({
  label,
  iconSize = 24,
  className,
}: {
  label?: string;
  iconSize?: 16 | 20 | 24;
  className?: string;
}) {
  return (
    <span
      data-testid="no-photo"
      aria-hidden="true"
      className={cx(
        "flex size-full flex-col items-center justify-center gap-2 bg-surface-page text-fg-muted",
        className,
      )}
    >
      <IconCamera size={iconSize} />
      {label ? <span className="text-caption">{label}</span> : null}
    </span>
  );
}
