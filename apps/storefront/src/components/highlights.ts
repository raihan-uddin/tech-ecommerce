import { IconHeadset, IconRefresh, IconShield, IconTruck, IconWrench } from "@technova/ui/icons";
import type { Locale } from "next-intl";
import type { getTranslations } from "next-intl/server";
import {
  pickL10n,
  type BusinessSettings,
  type L10n,
  type ServiceHighlight,
} from "../lib/data/settings.ts";

// Service highlights ("Official warranty", "Nationwide delivery"…) for the footer band and the
// home trust strip (issue 140). The store edits these claims in Admin → Settings → Business
// (up to 5 short claims, EN + বাংলা); until it saves any, the catalogue's default copy shows.

type FooterT = Awaited<ReturnType<typeof getTranslations<"footer">>>;

const ICONS = {
  delivery: IconTruck,
  warranty: IconShield,
  returns: IconRefresh,
  installation: IconWrench,
  support: IconHeadset,
};

// The five of the master footer (3:154): delivery, warranty, returns, installation, support.
const DEFAULT_KINDS = ["delivery", "warranty", "returns", "installation", "support"] as const;

/**
 * The highlights to show in `locale`. Admin saves each claim as `{ en, bn }` (settings schema):
 * a title only. Installation wording shows only for clients that install; the returns claim
 * only when the shop has a return policy summary.
 */
export function serviceHighlights(
  settings: BusinessSettings | null,
  locale: Locale,
  installation: boolean,
  t: FooterT,
) {
  const source: readonly (ServiceHighlight | L10n)[] = settings?.highlights?.length
    ? settings.highlights
    : DEFAULT_KINDS.map((kind) => ({
        kind,
        title: { [locale]: t(`${kind === "installation" ? "install" : kind}Title`) },
        text: { [locale]: t(`${kind === "installation" ? "install" : kind}Text`) },
      }));
  // Returns are mentioned only when the shop has a return policy (admin: Support).
  const returns = !!pickL10n(settings?.support?.return_policy_summary, locale)?.trim();
  return source
    .map((h): ServiceHighlight => ("title" in h ? h : { title: h }))
    .filter((h) => installation || h.kind !== "installation")
    .filter((h) => returns || h.kind !== "returns")
    .map((h) => ({
      Icon: ICONS[h.kind ?? "warranty"],
      title: pickL10n(h.title, locale) ?? "",
      text: pickL10n(h.text, locale),
    }))
    .filter((h) => h.title);
}
