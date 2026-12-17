import { cx, formatPrice } from "@technova/ui";
import Image from "next/image";
import { CompareButton, type CompareLabels } from "../compare/CompareButton.tsx";
import type { CardProduct } from "../../lib/catalog/products.ts";
import { NoPhoto } from "./NoPhoto.tsx";

/**
 * Similar Products in the desktop side column (T-03 198:3847, issue 907): more in-stock products
 * of the same category, after the ones in the related grid below the page. "+ Compare" adds that
 * product to the compare list (issue 192).
 */
export function SimilarSideList({
  title,
  products,
  hrefOf,
  perMetre,
  compare,
  className,
}: {
  title: string;
  products: readonly CardProduct[];
  hrefOf: (path: string) => string;
  perMetre: string;
  /** The compare page in this locale, and the labels for each row's "+ Compare". */
  compare?: {
    prefix: string;
    /** Accessible name for one row, including that product's title. */
    toggle: (title: string) => string;
    labels: Omit<CompareLabels, "toggle">;
  };
  className?: string;
}) {
  if (!products.length) return null;
  return (
    <section
      aria-labelledby="similar-side-title"
      data-testid="similar-side"
      className={cx(
        "flex flex-col gap-3.5 rounded-card border border-line-default bg-surface-card p-4.5",
        className,
      )}
    >
      <h2 id="similar-side-title" className="text-h3 text-fg-primary">
        {title}
      </h2>
      <ul className="flex flex-col gap-3.5">
        {products.map((s) => (
          <li key={s.id} className="flex items-center gap-2">
            <a
              href={hrefOf(s.path)}
              className="group flex min-w-0 flex-1 items-center gap-2.5 rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
            >
              <span className="size-12 shrink-0 overflow-hidden rounded-md bg-surface-card">
                {s.image ? (
                  <Image
                    src={s.image}
                    alt=""
                    width={96}
                    height={96}
                    sizes="48px"
                    unoptimized={s.image.endsWith(".svg")}
                    className="size-full object-contain"
                  />
                ) : (
                  <NoPhoto iconSize={20} />
                )}
              </span>
              <span className="flex min-w-0 flex-col gap-0.5">
                <span
                  lang="en"
                  className="line-clamp-2 text-caption font-semibold text-fg-primary group-hover:text-brand-primary-text"
                >
                  {s.title}
                </span>
                {s.price !== null ? (
                  <span className="text-body font-semibold text-brand-accent-text tabular-nums">
                    {formatPrice(s.price)}
                    {s.perMetre ? (
                      <span className="text-caption font-normal text-fg-secondary">
                        {" "}
                        {perMetre}
                      </span>
                    ) : null}
                  </span>
                ) : null}
              </span>
            </a>
            {compare ? (
              <CompareButton
                productId={s.id}
                variant="plus"
                comparePrefix={compare.prefix}
                labels={{ ...compare.labels, toggle: compare.toggle(s.title) }}
              />
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
