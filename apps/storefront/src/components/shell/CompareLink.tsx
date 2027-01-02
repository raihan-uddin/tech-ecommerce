"use client";

import { cx } from "@technova/ui";
import { useTranslations } from "next-intl";
import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { comparePath } from "../../lib/compare.ts";
import { getCompare, loadCompare, subscribeCompare } from "../../lib/compare-store.ts";

/**
 * The header's compare link with the number of products chosen (issue 193; Header actions
 * 45:16779). The list lives in the browser, so the server renders the plain link to the empty
 * page and the count and the link's `?ids=` come after hydration. Needs the "header" messages.
 */
export function CompareLink({
  prefix,
  className,
  badgeClassName,
  icon,
}: {
  /** The compare page in this locale ("/compare" or "/bn/compare"), without the query. */
  prefix: string;
  className: string;
  badgeClassName: string;
  icon: ReactNode;
}) {
  const t = useTranslations("header");
  useEffect(() => {
    loadCompare();
  }, []);
  const ids = useSyncExternalStore(subscribeCompare, getCompare, () => null) ?? [];
  const count = ids.length;
  const n = String(count);
  return (
    <a
      href={`${prefix}${comparePath(ids).replace(/^\/compare/, "")}`}
      aria-label={
        count ? t(count === 1 ? "compareCountOne" : "compareCountMany", { n }) : t("compare")
      }
      title={t("compare")}
      className={cx("relative", className)}
    >
      {icon}
      {count ? (
        <span
          aria-hidden="true"
          data-testid="compare-count"
          data-count={count}
          className={cx(
            "absolute flex h-4.5 min-w-4.5 large-text:h-auto large-text:text-capped items-center justify-center rounded-full border-2 bg-brand-highlight px-0.5 text-micro font-semibold text-brand-on-highlight tabular-nums after:content-[attr(data-count)]",
            badgeClassName,
          )}
        />
      ) : null}
    </a>
  );
}
