"use client";

import { cx, IconButton, useOptionalToast } from "@technova/ui";
import { IconCompare } from "@technova/ui/icons";
import { useEffect, useSyncExternalStore } from "react";
import { comparePath } from "../../lib/compare.ts";
import {
  getCompare,
  loadCompare,
  subscribeCompare,
  toggleCompareItem,
} from "../../lib/compare-store.ts";

export interface CompareLabels {
  /** Icon variant: "Compare {title}", filled. A toggle: chosen reads as pressed. */
  toggle: string;
  /** Icon variant: the short tooltip ("Compare"). */
  tooltip?: string;
  /** Link variant: its text ("Add to Compare"). */
  text?: string;
  /** "You can compare up to 4 products…". */
  full: string;
  /** Toast after an add, and its link to the page. */
  added: string;
  view: string;
}

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/**
 * Add to / remove from the comparison (issue 193). `icon`: the 40 px square of product cards
 * (T-01 card 198:231); `link`: the buy box's "Add to Compare" (T-03); `plus`: "+ Compare" on the
 * similar-products list (198:3847). After an add, a toast links to the compare page.
 */
export function CompareButton({
  productId,
  labels,
  comparePrefix,
  variant = "icon",
  className,
}: {
  productId: string;
  labels: CompareLabels;
  /** The compare page in this locale ("/compare" or "/bn/compare"), without the query. */
  comparePrefix: string;
  /** `plus`: the text link on the similar-products list (Figma 198:3847). */
  variant?: "icon" | "link" | "plus";
  className?: string;
}) {
  const list = useSyncExternalStore(subscribeCompare, getCompare, () => null);
  const chosen = list?.includes(productId) ?? false;
  const toast = useOptionalToast();

  useEffect(() => {
    if (getCompare() === null) loadCompare();
  }, []);

  function onClick() {
    const outcome = toggleCompareItem(productId);
    if (outcome === "full") {
      toast?.({ variant: "error", message: labels.full });
    } else if (outcome === "added" && !document.querySelector("[data-compare-tray-host]")) {
      // Listing pages have the compare tray (issue 152), which shows the add: no toast there.
      const query = comparePath(getCompare() ?? []).replace(/^\/compare/, "");
      toast?.({
        variant: "success",
        tone: "dark",
        message: labels.added,
        action: (
          <a
            href={`${comparePrefix}${query}`}
            className={cx("rounded-xs font-semibold underline", focus)}
          >
            {labels.view}
          </a>
        ),
      });
    }
  }

  const icon = <IconCompare size={variant === "icon" ? 18 : 16} />;
  // "+ Compare" on the similar-products list: the plus is the label, so there is no second icon.
  if (variant === "plus") {
    return (
      <button
        type="button"
        aria-pressed={chosen}
        aria-label={labels.toggle}
        onClick={onClick}
        data-testid="compare-toggle"
        className={cx(
          "tap-target shrink-0 rounded-xs text-caption font-semibold text-brand-primary-text hover:underline aria-pressed:underline",
          focus,
          className,
        )}
      >
        {labels.text}
      </button>
    );
  }
  if (variant === "icon") {
    return (
      <IconButton
        label={labels.toggle}
        title={labels.tooltip ?? labels.toggle}
        icon={icon}
        pressed={chosen}
        onClick={onClick}
        data-testid="compare-toggle"
        className={cx(
          "aria-pressed:border-brand-primary aria-pressed:bg-brand-primary aria-pressed:text-brand-on-primary! aria-pressed:hover:bg-brand-primary-dark",
          className,
        )}
      />
    );
  }
  return (
    <button
      type="button"
      aria-pressed={chosen}
      onClick={onClick}
      data-testid="compare-toggle"
      className={cx(
        "tap-target flex w-fit items-center gap-1.5 rounded-xs text-body font-medium text-fg-secondary hover:text-fg-primary aria-pressed:text-brand-primary-text",
        focus,
        className,
      )}
    >
      {icon}
      {labels.text}
    </button>
  );
}
