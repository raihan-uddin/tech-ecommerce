import "server-only";
import type { Locale } from "next-intl";
import { notFound } from "next/navigation";
import { localePath } from "../../i18n/alternates.ts";
import { getBusinessSettings } from "../data/settings.ts";
import { whatsappHref } from "../home-sections.ts";
import { routes } from "../routes.ts";
import { telHref } from "../showrooms.ts";
import { builderOn } from "./server.ts";

// What every package builder page needs: the gate (404 while the builder is off, issue 582) and
// the shop's ways to reach an engineer, from admin business settings (#367), never hard-coded.

export const builderPaths = {
  hub: routes.builder,
  quick: `${routes.builder}/quick-quote`,
  cctv: `${routes.builder}/cctv`,
} as const;

/** 404 unless the package builder is switched on for this shop. */
export async function requireBuilder(): Promise<void> {
  if (!(await builderOn())) notFound();
}

export async function builderContact(locale: Locale) {
  const business = await getBusinessSettings();
  const hotline = business?.hotline?.trim() || null;
  return {
    hotline,
    /** "Talk to an engineer": a call when the shop has a hotline, else the contact page. */
    contact: hotline ? telHref(hotline) : localePath(routes.contact, locale),
    /** The hotline to show and dial for the installation call (null: the shop has none). */
    call: hotline ? { number: hotline, href: telHref(hotline) } : null,
    /** The shop's WhatsApp link without text (the builder adds the package). */
    whatsapp: whatsappHref(business?.whatsapp),
  };
}
