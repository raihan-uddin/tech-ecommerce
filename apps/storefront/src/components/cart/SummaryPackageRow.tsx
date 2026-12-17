import { formatPrice } from "@technova/ui";
import { IconPackage } from "@technova/ui/icons";
import type { PackageGroup } from "../../lib/builder/cart-package.ts";

/**
 * One builder package as a single line in the Order Summary (cart sidebar and checkout,
 * P-09 243:13734, issue 1351): "CCTV package · <place> · N cameras (M items)" with the
 * package's live parts total. When `group.install === "phone"`, shows `installationPhone`
 * with no amount (issue 1328).
 */
export function SummaryPackageRow({
  group,
  text,
  installationPhone,
  showBadge = false,
}: {
  group: PackageGroup;
  /** Formatted "{label} ({count} items)" in the active locale. */
  text: string;
  /** Existing `builder.installationPhone` text, shown only when `group.install === "phone"`. */
  installationPhone?: string;
  /** Checkout summary shows the 52 px icon tile + quantity badge like ordinary item rows. */
  showBadge?: boolean;
}) {
  return (
    <div data-testid="summary-package" className="flex items-center gap-3">
      {showBadge ? (
        <div className="relative shrink-0">
          <span
            aria-hidden
            className="inline-flex size-13 items-center justify-center rounded-md bg-brand-primary-soft text-brand-primary-text"
          >
            <IconPackage size={20} />
          </span>
          <span
            data-testid="summary-quantity"
            className="absolute -top-1.5 -right-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-brand-primary px-1 text-micro text-brand-on-primary tabular-nums"
          >
            ×{group.count}
          </span>
        </div>
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-caption text-fg-primary">{text}</span>
        {group.install === "phone" && installationPhone ? (
          <span
            data-testid="summary-package-installation"
            className="text-caption text-fg-secondary"
          >
            {installationPhone}
          </span>
        ) : null}
      </div>
      <span className="shrink-0 text-body font-semibold tabular-nums text-fg-primary">
        {formatPrice(group.total)}
      </span>
    </div>
  );
}
