"use client";

import { ButtonLink } from "@technova/ui";
import { IconPhone } from "@technova/ui/icons";
import { useTranslations } from "next-intl";

/** The shop's hotline for a call: the number to show and its `tel:` link. */
export type InstallCall = { number: string; href: string };

/**
 * Where a customer asks for the installation call while installation is priced over the phone
 * (issue 1328, owner 16 Dec 2026): the shop's hotline (a `tel:` link) and a WhatsApp button, both
 * from the business details in admin settings (#367). Each one is left out when the shop has no
 * number for it; with neither, nothing is drawn. Needs the "builder" messages.
 */
export function InstallationCall({
  call,
  whatsapp,
  className,
}: {
  call: InstallCall | null | undefined;
  /** https://wa.me/… without text, or null. */
  whatsapp: string | null | undefined;
  className?: string | undefined;
}) {
  const t = useTranslations("builder");
  if (!call && !whatsapp) return null;
  return (
    <div
      className={className ?? "flex flex-wrap gap-2"}
      role="group"
      aria-label={t("installationAsk")}
      data-testid="installation-call"
    >
      {call ? (
        <ButtonLink
          href={call.href}
          variant="secondary"
          icon={<IconPhone size={16} />}
          data-testid="installation-call-tel"
        >
          {t("installationCall", { number: call.number })}
        </ButtonLink>
      ) : null}
      {whatsapp ? (
        <ButtonLink
          href={whatsapp}
          variant="secondary"
          target="_blank"
          rel="noopener"
          data-testid="installation-call-whatsapp"
        >
          {t("installationWhatsapp")}
        </ButtonLink>
      ) : null}
    </div>
  );
}
