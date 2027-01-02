import { cx } from "@technova/ui";
import { IconChat } from "@technova/ui/icons";
import { whatsappFloatHref } from "../../lib/home-sections.ts";

/**
 * Floating WhatsApp button (T-01 198:387, issue 883): round green button pinned bottom-right
 * (above the mobile bottom bar on phones so tap targets never overlap). Number comes strictly from
 * admin business settings; omitted when unset or invalid.
 */
export function WhatsAppFloat({
  phone,
  label,
  text,
}: {
  phone: string | undefined | null;
  label: string;
  /** Prefilled chat message. Encoded into the wa.me link. No message, no button. */
  text: string;
}) {
  const url = whatsappFloatHref(phone, text);
  if (!url) return null;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={label}
      data-testid="whatsapp-float"
      className={cx(
        "fixed end-4 bottom-20 z-30 flex size-13 items-center justify-center rounded-full bg-status-success text-status-on-success shadow-overlay transition-transform max-md:[body:has([data-builder-phone-bar])_&]:bottom-36 large-text:bottom-44! md:end-6 md:bottom-6 md:max-lg:[body:has([data-sticky-oos])_&]:bottom-24",
        "hover:scale-105 hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
      )}
    >
      <IconChat size={24} />
    </a>
  );
}
