import { cx } from "@technova/ui";
import { IconChevronRight } from "@technova/ui/icons";
import Image from "next/image";
import type { StripCategory } from "./CategoryStrip.tsx";

/** Tiles in the Editorial row (140:3368 shows five). */
export const CATEGORY_TILES = 5;

/**
 * The Editorial layout's category row (home layout B, Figma 140:3368, issue 362): five large
 * photo tiles, the category name over a dark shade at the bottom. Categories with a product photo
 * come first; one without shows its icon. Phones scroll the row sideways.
 */
export function CategoryTiles({
  title,
  categories,
}: {
  title: string;
  categories: StripCategory[];
}) {
  const tiles = [...categories.filter((c) => c.photo), ...categories.filter((c) => !c.photo)].slice(
    0,
    CATEGORY_TILES,
  );
  if (!tiles.length) return null;
  return (
    <section aria-labelledby="home-categories" className="flex flex-col gap-4">
      <h2 id="home-categories" className="sr-only">
        {title}
      </h2>
      <ul
        data-testid="category-tiles"
        className="flex gap-3 overflow-x-auto max-md:-mx-gutter max-md:px-gutter max-md:pb-1 md:grid md:grid-cols-5 md:gap-5 md:overflow-visible"
      >
        {tiles.map((c) => (
          <li key={c.id} className="w-40 shrink-0 md:w-auto">
            <a
              href={c.href}
              className={cx(
                "group relative flex aspect-6/7 items-center justify-center overflow-hidden rounded-tile bg-surface-page text-brand-primary md:aspect-56/65 md:rounded-3xl",
                "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
              )}
            >
              {c.photo ? (
                <Image
                  src={c.photo}
                  alt=""
                  fill
                  sizes="(min-width: 48rem) 20vw, 160px"
                  unoptimized={c.photo.endsWith(".svg")}
                  className="object-contain p-4 motion-safe:transition-transform motion-safe:group-hover:scale-105"
                />
              ) : (
                <span aria-hidden="true">{c.icon}</span>
              )}
              <span className="absolute inset-x-0 bottom-0 flex items-center gap-1.5 bg-linear-to-t from-surface-dark to-transparent px-4 pt-10 pb-4 text-body-lg font-semibold text-fg-inverse md:px-5 md:pb-5 md:text-hero-sm md:font-bold">
                <span className="min-w-0 truncate">{c.name}</span>
                <IconChevronRight size={18} aria-hidden="true" className="shrink-0" />
              </span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
