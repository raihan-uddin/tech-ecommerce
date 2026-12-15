import { cx } from "@technova/ui";
import { IconBolt, IconCalendar, IconChevronRight } from "@technova/ui/icons";

/** One offer on the hub: a live campaign or the flash deal (F-08 252:43475 offer cards). */
export interface Offer {
  kind: "flash" | "campaign";
  /** "Flash deal" / "Campaign". */
  type: string;
  title: string;
  text?: string | undefined;
  /** "Valid till 4 February". */
  valid: string;
  href: string;
  /** The link's accessible name: "View details: {title}". */
  linkLabel: string;
  linkText: string;
}

// Figma gives each offer type its own colour; the promo gradients are the theme's campaign
// colours (as the home promo banners).
const TONES = [
  "from-promo-teal-from to-promo-teal-to",
  "from-promo-purple-from to-promo-purple-to",
] as const;

export function OfferCard({ offer, index }: { offer: Offer; index: number }) {
  const Icon = offer.kind === "flash" ? IconBolt : IconCalendar;
  return (
    <article
      data-testid="offer-card"
      data-kind={offer.kind}
      className="flex flex-col overflow-hidden rounded-2xl border border-line-default bg-surface-card"
    >
      <div
        className={cx(
          "flex min-h-25 flex-col gap-1.5 bg-linear-to-r/srgb p-4 text-fg-inverse",
          offer.kind === "flash"
            ? "from-promo-orange-from to-promo-orange-to"
            : TONES[index % TONES.length],
        )}
      >
        <Icon size={22} />
        <p className="text-caption font-semibold uppercase">{offer.type}</p>
        <h3 className="text-h4">{offer.title}</h3>
      </div>
      <div className="flex flex-1 flex-col gap-3 p-4">
        {offer.text ? (
          <p className="line-clamp-3 text-body-sm text-fg-secondary">{offer.text}</p>
        ) : null}
        <div className="mt-auto flex flex-wrap items-center justify-between gap-2">
          <p className="text-caption text-fg-secondary">{offer.valid}</p>
          <a
            href={offer.href}
            aria-label={offer.linkLabel}
            className="tap-target inline-flex items-center gap-1 rounded-xs text-body-sm font-semibold text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
          >
            {offer.linkText}
            <IconChevronRight size={14} />
          </a>
        </div>
      </div>
    </article>
  );
}
