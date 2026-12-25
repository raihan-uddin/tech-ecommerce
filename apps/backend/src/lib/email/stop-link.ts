import type { MedusaContainer } from "@medusajs/framework/types";
import { linkLocale } from "../bangla-site";
import { sendableStopToken, type StopRef } from "../email-opt-out";
import { storeInfo } from "./order-emails";
import type { Locale } from "./templates";

/** The storefront page the link opens (its lib/routes.ts). */
const STOP_PAGE = "/email-preferences";

/**
 * The stop link of the email to `to` about `ref` `id` (issues 1738, 1718). Read last, right
 * before the email goes out: throws EmailStopped when that address stopped these emails, another
 * error when that cannot be read.
 */
export async function stopLink(
  container: MedusaContainer,
  { ref, id, to, locale }: { ref: StopRef; id: string; to: string; locale: Locale },
) {
  const { url } = await storeInfo(container, locale);
  const base = `${url}${(await linkLocale(container, locale)) === "bn" ? "/bn" : ""}`;
  const token = await sendableStopToken(container, ref, id, to);
  return {
    // After `#`: the browser does not send it, so it is in no log on the way.
    href: `${base}${STOP_PAGE}#token=${token}`,
    unsubscribe: { store_url: url, token },
  };
}
