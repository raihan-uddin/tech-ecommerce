import { clx } from "@medusajs/ui";
import type { ReactNode } from "react";
import { useLang } from "../lib/i18n";
import { NEW_ADMIN } from "../lib/new-admin";

/** A link to the new admin, in a new tab (issue 384). Without children: "Open in the new admin". */
export function NewAdminLink({
  href,
  className,
  children,
}: {
  href: string;
  className?: string;
  children?: ReactNode;
}) {
  const { t, lang } = useLang();
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className={clx("text-ui-fg-interactive-hover hover:underline", className)}
    >
      {children ?? <span lang={lang}>{t(NEW_ADMIN.open)}</span>}
      <span aria-hidden className="ml-0.5">
        ↗
      </span>
      <span lang={lang} className="sr-only">
        {t(NEW_ADMIN.note)}
      </span>
    </a>
  );
}
