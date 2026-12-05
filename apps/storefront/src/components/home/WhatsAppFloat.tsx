import { cx } from "@technova/ui";
import { IconChat } from "@technova/ui/icons";
import { whatsappHref } from "../../lib/home-sections.ts";

/**
 * Floating WhatsApp button (T-01 198:387, issue 883): round green button pinned bottom-right
 * (above the mobile bottom bar on phones so tap targets never overlap). Number comes strictly from
 * admin business settings; omitted when unset or invalid.
 */
export function WhatsAppFloat({
  phone,
  label,
}: {
  phone: string | undefined | null;
  label: string;
}) {
  const url = whatsappHref(phone);
  if (!url) return null;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={label}
      data-testid="whatsapp-float"
      className={cx(
        "fixed end-4 bottom-20 z-30 flex size-13 items-center justify-center rounded-full bg-status-success text-status-on-success shadow-overlay transition-transform md:end-6 md:bottom-6",
        "hover:scale-105 hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
      )}
    >
      <IconChat size={24} />
    </a>
  );
}
