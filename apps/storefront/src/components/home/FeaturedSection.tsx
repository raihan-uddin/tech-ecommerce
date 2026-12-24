import { SectionTitle } from "@technova/ui";
import type { ComponentProps, ReactNode } from "react";

/**
 * Featured products with the category tabs (198:217). Like every home section it is left out when
 * there is nothing to show (issue 136); `unavailable` = the products could not be read.
 * Phone (TM-01 198:10630): four featured cards, no category chips.
 */
export function FeaturedSection({
  unavailable,
  children,
  ...title
}: Pick<ComponentProps<typeof SectionTitle>, "title" | "subtitle" | "link"> & {
  unavailable?: string;
  /** The product tabs, or null without products. */
  children: ReactNode;
}) {
  if (!unavailable && !children) return null;
  return (
    <section
      aria-labelledby="home-featured"
      className="flex flex-col gap-5 max-md:[&_[data-testid=product-grid]>li:nth-child(n+5)]:hidden max-md:[&_[role=tablist]]:hidden"
    >
      <SectionTitle id="home-featured" {...title} />
      {unavailable ? (
        <p role="status" className="text-fg-secondary">
          {unavailable}
        </p>
      ) : (
        children
      )}
    </section>
  );
}
