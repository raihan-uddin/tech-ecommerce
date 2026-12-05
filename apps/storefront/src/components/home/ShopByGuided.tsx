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
  href: string;
  photo: string | null;
  art: ReactNode;
}

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/**
 * Shop by place (T-01 198:178; M-06 on phones): up to 4 cards (2x2 on phones/tablets, 4 columns
 * on desktop). Content comes from client.json `home.shopByPlace` and every tile links to a real
 * category in the catalogue; hidden when unconfigured.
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

/**
 * Shop by need (T-01 198:194): up to 5 photo tiles with "… →" labels. Product photos come from
 * the linked category (falling back to the category icon when no photo exists). Hidden when empty.
 */
export function ShopByNeed({ title, items }: { title: string; items: NeedTile[] }) {
  if (!items.length) return null;
  return (
    <section aria-labelledby="home-shop-by-need" className="flex flex-col gap-4">
      <SectionTitle id="home-shop-by-need" title={title} />
      <ul className="grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-4 lg:grid-cols-5">
        {items.map((item) => (
          <li key={item.id}>
            <a
              href={item.href}
              className={cx(
                "group flex h-full flex-col overflow-hidden rounded-card border border-line-default bg-surface-card transition-colors",
                "hover:border-brand-primary hover:shadow-card",
                focus,
              )}
            >
              <span
                aria-hidden="true"
                className="flex h-28 w-full items-center justify-center overflow-hidden bg-surface-page p-4 text-brand-primary-text"
              >
                {item.photo ? (
                  <Image
                    src={item.photo}
                    alt=""
                    width={240}
                    height={160}
                    sizes="(min-width: 64rem) 220px, 45vw"
                    unoptimized={item.photo.endsWith(".svg")}
                    className="size-full object-contain transition-transform group-hover:scale-105"
                  />
                ) : (
                  <span className="flex size-14 items-center justify-center rounded-full bg-brand-primary-soft">
                    {item.art}
                  </span>
                )}
              </span>
              <span className="flex min-h-11 flex-1 items-center justify-between gap-2 px-4 py-3">
                <span className="text-body-sm font-semibold text-fg-primary group-hover:text-brand-primary-text md:text-body">
                  {item.title}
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
