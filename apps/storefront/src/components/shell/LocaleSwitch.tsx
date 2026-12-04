"use client";

import { cx } from "@technova/ui";
import type { Locale } from "next-intl";
import Link from "next/link";
import { localePath } from "../../i18n/alternates.ts";
import { usePathname } from "../../i18n/navigation.ts";

const NAMES: Record<Locale, { short: string; long: string }> = {
  en: { short: "EN", long: "English" },
  bn: { short: "বাং", long: "বাংলা" },
};

/**
 * EN | বাং toggle (Figma utility strip 45:16756, drawer 27:15011). Links to the same page in the
 * other locale. `variant` = the strip's joined segment or the drawer's pills.
 */
export function LocaleSwitch({
  locales,
  current,
  label,
  variant = "segment",
}: {
  locales: readonly Locale[];
  current: Locale;
  label: string;
  variant?: "segment" | "pills";
}) {
  const pathname = usePathname();
  if (locales.length < 2) return null;
  return (
    <nav aria-label={label}>
      <ul
        className={cx(
          "flex",
          variant === "segment"
            ? "overflow-hidden rounded-sm border border-line-strong"
            : "gap-2.5",
        )}
      >
        {locales.map((l) => {
          const active = l === current;
          return (
            <li key={l}>
              <Link
                // The final URL: English has no prefix (next-intl's Link goes through /en/…,
                // which answers with a redirect).
                href={localePath(pathname, l)}
                lang={l}
                hrefLang={l}
                aria-current={active ? "true" : undefined}
                // The visible text first (WCAG 2.5.3, label in name), then the full name.
                aria-label={`${NAMES[l].short} (${NAMES[l].long})`}
                className={cx(
                  "flex items-center text-caption focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
                  // SemiBold as in Figma. The Bangla label uses the tiny "Hind Siliguri UI"
                  // subset (tokens, issue 40), so English pages never load the full Bengali file.
                  "font-semibold",
                  l === "bn" && "font-bangla-ui",
                  variant === "segment"
                    ? // One line height for both labels: the strip is 36 px in either language.
                      "px-2 py-0.5 leading-4"
                    : "min-h-11 min-w-11 justify-center rounded-full border px-3 md:min-h-8 md:min-w-0",
                  active
                    ? "border-brand-primary bg-brand-primary text-brand-on-primary"
                    : "border-line-default bg-surface-card text-fg-secondary hover:text-brand-primary-text",
                )}
              >
                {NAMES[l].short}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
