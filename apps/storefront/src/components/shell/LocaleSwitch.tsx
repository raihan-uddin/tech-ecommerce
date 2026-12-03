"use client";

import { cx } from "@technova/ui";
import type { Locale } from "next-intl";
import { Link, usePathname } from "../../i18n/navigation.ts";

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
                href={pathname}
                locale={l}
                lang={l}
                hrefLang={l}
                aria-current={active ? "true" : undefined}
                className={cx(
                  "flex items-center text-caption font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
                  variant === "segment"
                    ? "px-2 py-0.5"
                    : "min-h-11 rounded-full border px-3 md:min-h-8",
                  active
                    ? "border-brand-primary bg-brand-primary text-brand-on-primary"
                    : "border-line-default bg-surface-card text-fg-secondary hover:text-brand-primary-text",
                )}
              >
                <abbr title={NAMES[l].long} className="no-underline">
                  {NAMES[l].short}
                </abbr>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
