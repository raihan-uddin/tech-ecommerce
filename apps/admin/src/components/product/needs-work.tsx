"use client";

import { cx } from "@technova/ui";
import { IconCheck } from "@technova/ui/icons";
import { keepPreviousData, useIsMutating, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { ApiError } from "../../lib/api-state.ts";
import { PRODUCT, PRODUCTS } from "../../lib/messages.ts";
import { readOverviewRow } from "../../lib/overview-row.ts";
import { SECTION } from "../../lib/product.ts";
import { workOf, type Work } from "../../lib/products-list.ts";
import { readAgain } from "../../lib/read-again.ts";
import { useProduct } from "./context.ts";

const T = PRODUCT.work;
const CHIP = "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-body-sm font-semibold";

/**
 * What the product still needs (issue 2370), in the meta line in place of a score: the same flags
 * and names as the products list's "Needs work" chips, each a link to the card that fixes it. Read
 * again after every save on the screen, so an item goes away once it is fixed.
 */
export function NeedsWork({ oldAdmin }: { oldAdmin: string | null }) {
  const { product, rights } = useProduct();
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ["product-work", product.id, product.updated_at],
    queryFn: async () => workOf(await readOverviewRow(product.id)),
    placeholderData: keepPreviousData,
  });
  // A price, stock or data check save leaves the product itself as it was: read again after those.
  const saving = useIsMutating() > 0;
  const saved = useRef(false);
  useEffect(() => {
    if (saved.current && !saving) void readAgain(client, ["product-work", product.id]);
    saved.current = saving;
  }, [saving, client, product.id]);

  if (query.isPending) {
    return (
      <span role="status">
        <span className="sr-only">{T.loading}</span>
        <span
          aria-hidden
          className="inline-block h-5 w-24 rounded-full bg-line-default align-middle motion-safe:animate-pulse"
        />
      </span>
    );
  }
  // The page is already leaving for the sign-in page.
  if (query.error instanceof ApiError && query.error.state === "session") return null;
  if (query.isError || query.data === null) {
    return (
      <span className="inline-flex flex-wrap items-center gap-x-2">
        {T.unknown}
        <button
          type="button"
          className="rounded-md font-semibold text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring max-md:min-h-11"
          onClick={() => void query.refetch()}
        >
          {T.retry}
        </button>
      </span>
    );
  }
  if (!query.data.length) {
    return (
      <span className={cx(CHIP, "bg-status-success-soft text-status-success-text")}>
        <IconCheck size={14} aria-hidden />
        {T.nothing}
      </span>
    );
  }

  // Where each is fixed; null when the role does not see that card.
  const hrefs: Record<Work, string | null> = {
    no_price: rights.price.view ? `#${SECTION.prices}` : null,
    no_category: `#${SECTION.categories}`,
    needs_photo: `#${SECTION.photos}`,
    missing_content: `#${SECTION.basics}`,
    needs_check: `#${SECTION.checks}`,
    possible_duplicates: `#${SECTION.checks}`,
    noindex: `#${SECTION.seoAdvanced}`,
    // "Our own text" is still marked in the old admin.
    distributor_copy: oldAdmin,
    stock_not_counted: rights.stockView ? `#${SECTION.stock}` : null,
  };
  return (
    // Spans: the meta line is a paragraph, which holds no <ul>.
    <span
      role="list"
      aria-label={PRODUCTS.needs.label}
      className="inline-flex flex-wrap items-center gap-1.5"
    >
      {query.data.map((work) => {
        const href = hrefs[work];
        const look = cx(CHIP, "bg-status-warning-soft text-status-warning-text max-md:min-h-11");
        const outside = href !== null && !href.startsWith("#");
        return (
          <span key={work} role="listitem" className="inline-flex">
            {href ? (
              <a
                href={href}
                title={T.help[work]}
                {...(outside ? { target: "_blank", rel: "noreferrer" } : {})}
                className={cx(
                  look,
                  "hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
                )}
              >
                {T.items[work]}
                {outside ? <span className="sr-only">{T.inOldAdmin}</span> : null}
              </a>
            ) : (
              <span title={T.help[work]} className={look}>
                {T.items[work]}
              </span>
            )}
          </span>
        );
      })}
    </span>
  );
}
