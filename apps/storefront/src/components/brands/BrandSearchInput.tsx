"use client";

import { cx, formatNumber } from "@technova/ui";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/**
 * The All Brands search field (issue 1279). With JS the list narrows as you type: the server
 * markup carries `data-brand-name` on each brand, `data-brand-group` on each letter section and
 * `data-brand-letter` on each jump link, and this field hides what does not match. Without JS the
 * surrounding GET form still submits `?q=` to the server (noindex, rendered per request). The
 * number of matches is announced through a polite live region.
 */
export function BrandSearchInput({ defaultValue, label }: { defaultValue: string; label: string }) {
  const t = useTranslations("brand");
  const [query, setQuery] = useState(defaultValue);
  const [found, setFound] = useState<number | null>(null);
  const first = useRef(true);

  useEffect(() => {
    // The server already filtered a `?q=` page; the first run only has to leave it alone.
    if (first.current) {
      first.current = false;
      if (defaultValue) return;
    }
    const clean = query.replace(/\s+/g, " ").trim();
    const q = clean.toLocaleLowerCase("en");
    const root = document.getElementById("main");
    if (!root) return;
    let count = 0;
    const visible = new Set<string>();
    root.querySelectorAll<HTMLElement>("[data-brand-name]").forEach((el) => {
      const show = !q || (el.dataset.brandName ?? "").toLocaleLowerCase("en").includes(q);
      el.hidden = !show;
      if (show) {
        count += 1;
        const group = el.closest<HTMLElement>("[data-brand-group]")?.dataset.brandGroup;
        if (group) visible.add(group);
      }
    });
    root.querySelectorAll<HTMLElement>("[data-brand-group]").forEach((el) => {
      el.hidden = !visible.has(el.dataset.brandGroup ?? "");
    });
    root.querySelectorAll<HTMLElement>("[data-brand-letter]").forEach((el) => {
      // A letter with no match keeps no jump link: it would point at a hidden group.
      el.hidden = !!q && !visible.has(el.dataset.brandLetter ?? "");
    });
    const empty = document.getElementById("brand-empty");
    if (empty) {
      empty.hidden = !q || count > 0;
      empty.textContent = t("noBrandMatch", { query: clean });
    }
    setFound(q ? count : null);
  }, [query, defaultValue, t]);

  return (
    <>
      <input
        id="brand-search"
        name="q"
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={label}
        className={cx(
          "h-11 min-w-0 flex-1 rounded-l-lg border border-line-default bg-surface-card px-4 text-body text-fg-primary",
          focusRing,
        )}
      />
      <span role="status" aria-live="polite" className="sr-only">
        {found === null ? "" : t("brandsFound", { count: found, n: formatNumber(found) })}
      </span>
    </>
  );
}
