import { cx } from "@technova/ui";
import Image from "next/image";
import type { CSSProperties, ReactNode } from "react";

export interface StripCategory {
  id: string;
  name: string;
  href: string;
  /** The category's icon (desktop circle). */
  icon: ReactNode;
  /** A product photo of the category (phone and tablet tiles); the icon shows without one. */
  photo: string | null;
}

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/**
 * Home category strip, per frame:
 * - desktop (198:42): one white card, the tiles in equal-width columns that fill its whole width
 *   whatever their number (a row too long for the card wraps), a 52 px soft-blue
 *   circle with the category icon and a one-line 12/16 label; no visible heading.
 * - tablet (TT-01 255:32842): "Shop by category" and four columns of photo cards (150x80 photo).
 * - phone (TM-01 198:10565): one row of 52 px photo tiles with 11 px labels, scrolling sideways.
 */
export function CategoryStrip({
  title,
  categories,
}: {
  title: string;
  categories: StripCategory[];
}) {
  if (!categories.length) return null;
  return (
    <section aria-labelledby="home-categories" className="flex flex-col gap-4.5">
      <h2 id="home-categories" className="sr-only text-h4 text-fg-primary md:max-lg:not-sr-only">
        {title}
      </h2>
      <ul
        data-testid="category-strip"
        // At most this many columns, known before the tiles arrive: `auto-fit` alone would size the
        // columns by the tiles received so far, and they would jump while the page still loads.
        style={{ "--tiles": categories.length } as CSSProperties}
        className={cx(
          "flex gap-2.5 overflow-x-auto max-md:-mx-gutter max-md:px-gutter max-md:pb-1",
          "md:grid md:grid-cols-4 md:gap-3 md:overflow-visible",
          "lg:grid lg:grid-cols-[repeat(auto-fill,minmax(max(7rem,calc(100%/var(--tiles)-0.5rem)),1fr))] lg:gap-x-2 lg:gap-y-4 lg:overflow-visible lg:rounded-tile lg:border lg:border-line-default lg:bg-surface-card lg:px-2 lg:py-4.5",
        )}
      >
        {categories.map((c) => (
          <li key={c.id} className="w-16 shrink-0 large-text:w-36 md:w-auto">
            <a
              href={c.href}
              className={cx(
                "group flex flex-col items-center gap-1.5 rounded-tile text-center text-fg-primary",
                "md:max-lg:rounded-xl md:max-lg:border md:max-lg:border-line-default md:max-lg:bg-surface-card md:max-lg:p-2.5",
                "lg:gap-2",
                focus,
              )}
            >
              {/* Phone and tablet: the photo tile (icon when the category has no photo yet). */}
              <span
                aria-hidden="true"
                className={cx(
                  "flex size-13 items-center justify-center overflow-hidden rounded-tile border border-line-default bg-surface-card text-brand-primary",
                  "md:h-20 md:w-full md:max-w-37.5 md:rounded-md md:border-0",
                  "lg:hidden",
                )}
              >
                {c.photo ? (
                  <Image
                    src={c.photo}
                    alt=""
                    width={300}
                    height={160}
                    sizes="(min-width: 48rem) 150px, 52px"
                    unoptimized={c.photo.endsWith(".svg")}
                    className="size-full object-contain"
                  />
                ) : (
                  c.icon
                )}
              </span>
              {/* Desktop: the icon circle. */}
              <span
                aria-hidden="true"
                className="hidden size-13 items-center justify-center rounded-full bg-brand-primary-soft text-brand-primary group-hover:bg-brand-primary group-hover:text-brand-on-primary lg:flex"
              >
                {c.icon}
              </span>
              <span className="line-clamp-2 text-micro font-medium md:text-body-sm md:font-semibold lg:line-clamp-none lg:text-caption lg:font-semibold lg:whitespace-nowrap">
                {c.name}
              </span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
