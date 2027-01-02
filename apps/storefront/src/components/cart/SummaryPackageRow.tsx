import { formatPrice } from "@technova/ui";
import { IconPackage } from "@technova/ui/icons";
import type { PackageGroup } from "../../lib/builder/cart-package.ts";

/**
 * One builder package as a single line in the Order Summary (cart sidebar and checkout,
 * P-09 243:13734, issue 1351): "CCTV package · <place> · N cameras (M items)" with the
 * package's live parts total. When `group.install === "phone"`, shows `installationPhone`
 * with no amount (issue 1328). When it is `"band"` and the page has the engine's amount
 * (`installation`, issue 592), says the amount, that it is paid at installation and not part of
 * this order, and the "package with installation" figure; the row's own amount stays the parts.
 */
export function SummaryPackageRow({
  group,
  text,
  installationPhone,
  installation,
  showBadge = false,
  quotePdf,
}: {
  group: PackageGroup;
  /** Formatted "{label} ({count} items)" in the active locale. */
  text: string;
  /** Existing `builder.installationPhone` text, shown only when `group.install === "phone"`. */
  installationPhone?: string;
  /** The engine's band amount (taka) and the `cart.packageInstallation*` texts; information only. */
  installation?: { amount: number; label: string; note: string; withLabel: string };
  /** Checkout summary shows the 52 px icon tile + quantity badge like ordinary item rows. */
  showBadge?: boolean;
  /** The package's PDF quotation link (issue 1564); the cart passes it while the builder is on. */
  quotePdf?: { href: string; label: string; ariaLabel: string };
}) {
  return (
    <div data-testid="summary-package" className="flex items-center gap-3 large-text:flex-wrap">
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
            className="absolute -top-1.5 -right-1.5 flex h-5 large-text:h-auto min-w-5 items-center justify-center rounded-full bg-brand-primary px-1 text-micro text-brand-on-primary tabular-nums"
          >
            ×{group.count}
          </span>
        </div>
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5 large-text:basis-2/3">
        <span className="text-caption text-fg-primary">{text}</span>
        {group.install === "phone" && installationPhone ? (
          <span
            data-testid="summary-package-installation"
            className="text-caption text-fg-secondary"
          >
            {installationPhone}
          </span>
        ) : null}
        {(group.install === "band" || group.install === "per_door") && installation ? (
          <span
            data-testid="summary-package-installation"
            className="flex flex-col gap-0.5 text-caption text-fg-secondary"
          >
            <span>
              {installation.label}{" "}
              <span className="tabular-nums">{formatPrice(installation.amount)}</span>
            </span>
            <span>{installation.note}</span>
            <span data-testid="summary-package-with-installation">
              {installation.withLabel}{" "}
              <span className="tabular-nums">{formatPrice(group.total + installation.amount)}</span>
            </span>
          </span>
        ) : null}
        {quotePdf ? (
          <a
            href={quotePdf.href}
            download
            aria-label={quotePdf.ariaLabel}
            data-testid="summary-package-pdf"
            className="inline-flex min-h-11 items-center self-start text-caption font-semibold text-brand-primary-text underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
          >
            {quotePdf.label}
          </a>
        ) : null}
      </div>
      <span
        data-testid="summary-package-amount"
        className="shrink-0 text-body font-semibold tabular-nums text-fg-primary large-text:ms-auto"
      >
        {formatPrice(group.total)}
      </span>
    </div>
  );
}
