import { cx, SectionTitle } from "@technova/ui";
import { IconChevronRight } from "@technova/ui/icons";
import Image from "next/image";
import type { ReactNode } from "react";

export interface PlaceTile {
  id: string;
  title: string;
  subtitle?: string | undefined;
  href: string;
  icon: ReactNode;
}

export interface NeedTile {
  id: string;
  title: string;
  subtitle?: string | undefined;
  href: string;
  photo: string | null;
  art: ReactNode;
}

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/**
 * Shop by place (T-01 198:178; M-06 on phones): up to 4 cards (2x2 on phones/tablets, 4 columns
 * on desktop). While the package builder is on, one card per builder place opening the builder
 * with that place answered (issue 848); else client.json `home.shopByPlace` category tiles.
 * Hidden when there are none.
 */
export function ShopByPlace({ title, items }: { title: string; items: PlaceTile[] }) {
  if (!items.length) return null;
  return (
    <section aria-labelledby="home-shop-by-place" className="flex flex-col gap-4">
      <SectionTitle id="home-shop-by-place" title={title} />
      <ul className="grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-4">
        {items.map((item) => (
          <li key={item.id}>
            <a
              href={item.href}
              className={cx(
                "group flex h-full min-h-24 items-center gap-3.5 rounded-card border border-line-default bg-surface-card p-4 transition-colors md:p-5",
                "hover:border-brand-primary hover:shadow-card",
                focus,
              )}
            >
              <span
                aria-hidden="true"
                className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-brand-primary-soft text-brand-primary-text"
              >
                {item.icon}
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-body font-semibold text-fg-primary group-hover:text-brand-primary-text md:text-h3">
                  {item.title}
                </span>
                {item.subtitle ? (
                  <span className="text-caption text-fg-secondary md:text-body-sm">
                    {item.subtitle}
                  </span>
                ) : null}
              </span>
              <IconChevronRight
                size={16}
                className="shrink-0 text-brand-primary-text max-md:hidden"
              />
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

// One theme gradient per tile, in order (the promo banner colours plus the brand blue and the
// dark surface). Only the photo disc sits on the colour; the text stays on the white card (AA).
const NEED_TONES = [
  "from-promo-teal-from to-promo-teal-to",
  "from-brand-primary to-brand-primary-dark",
  "from-promo-purple-from to-promo-purple-to",
  "from-promo-orange-from to-promo-orange-to",
  "from-surface-dark to-surface-dark-2",
] as const;

/**
 * Shop by need (T-01 198:194; colour tiles, owner 15 Dec 2026): up to 5 tiles, each with a theme
 * gradient band holding the category photo in a white disc, then the title, an optional one-line
 * subtitle and "→". Photos come from the linked category (falling back to the category icon).
 * Hidden when empty.
 */
export function ShopByNeed({ title, items }: { title: string; items: NeedTile[] }) {
  if (!items.length) return null;
  return (
    <section aria-labelledby="home-shop-by-need" className="flex flex-col gap-4">
      <SectionTitle id="home-shop-by-need" title={title} />
      <ul className="grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-4 lg:grid-cols-5">
        {items.map((item, i) => (
          <li key={item.id}>
            <a
              href={item.href}
              className={cx(
                "group flex h-full flex-col overflow-hidden rounded-card border border-line-default bg-surface-card transition-shadow",
                "hover:shadow-card",
                focus,
              )}
            >
              <span
                aria-hidden="true"
                className={cx(
                  "relative flex h-32 w-full items-center justify-center overflow-hidden bg-linear-to-br/srgb md:h-36",
                  NEED_TONES[i % NEED_TONES.length],
                )}
              >
                <span className="absolute -top-10 -right-8 size-28 rounded-full bg-fg-inverse/10" />
                <span className="absolute -bottom-12 -left-6 size-24 rounded-full bg-fg-inverse/10" />
                <span className="relative flex size-24 items-center justify-center overflow-hidden rounded-full border-4 border-fg-inverse/40 bg-surface-card bg-clip-padding p-3 text-brand-primary-text shadow-promo [&>svg]:size-10 transition-transform group-hover:scale-105 md:size-28">
                  {item.photo ? (
                    <Image
                      src={item.photo}
                      alt=""
                      width={160}
                      height={160}
                      sizes="112px"
                      unoptimized={item.photo.endsWith(".svg")}
                      className="size-full object-contain"
                    />
                  ) : (
                    item.art
                  )}
                </span>
              </span>
              <span className="flex flex-1 items-center justify-between gap-2 px-4 py-3">
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-body-sm font-semibold text-fg-primary group-hover:text-brand-primary-text md:text-body">
                    {item.title}
                  </span>
                  {item.subtitle ? (
                    <span className="text-caption text-fg-secondary">{item.subtitle}</span>
                  ) : null}
                </span>
                <IconChevronRight size={16} className="shrink-0 text-brand-primary-text" />
              </span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
