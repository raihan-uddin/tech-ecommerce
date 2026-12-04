import { formatPrice } from "@technova/ui";
import {
  IconHeadset,
  IconMapPin,
  IconRefresh,
  IconShield,
  IconTruck,
  IconWrench,
} from "@technova/ui/icons";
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

type Kind = NonNullable<ServiceHighlight["kind"]>;

const ICONS: Record<Kind, typeof IconTruck> = {
  delivery: IconTruck,
  freeDelivery: IconTruck,
  warranty: IconShield,
  genuine: IconShield,
  returns: IconRefresh,
  replacement: IconRefresh,
  installation: IconWrench,
  survey: IconMapPin,
  support: IconHeadset,
};

/** Message key prefix of each kind's default copy (`<prefix>Title`, `<prefix>Text`). */
const PREFIX = {
  delivery: "delivery",
  freeDelivery: "freeDelivery",
  warranty: "warranty",
  genuine: "genuine",
  returns: "returns",
  replacement: "replacement",
  installation: "install",
  survey: "survey",
  support: "support",
} as const satisfies Record<Kind, string>;

/** Only for clients that install (client.json `features.installation`). */
const INSTALLER_ONLY: ReadonlySet<Kind> = new Set(["installation", "survey"]);

// The five of the master footer (3:154): delivery, warranty, returns, installation, support.
export const FOOTER_KINDS: readonly Kind[] = [
  "delivery",
  "warranty",
  "returns",
  "installation",
  "support",
];
// The five of the home trust strip (198:91).
export const TRUST_KINDS: readonly Kind[] = [
  "freeDelivery",
  "genuine",
  "installation",
  "replacement",
  "survey",
];

/**
 * The highlights to show in `locale`. Admin saves each claim as `{ en, bn }` (settings schema):
 * a title only, used by both strips. Until it saves any, `kinds` picks the default copy: the
 * footer's five or the trust strip's. "Free delivery over ৳X" needs the shop's threshold
 * (`freeOver`, storefront settings); without it the plain delivery claim shows. Installation
 * wording shows only for clients that install; the returns claim only when the shop has a
 * return policy summary.
 */
export function serviceHighlights(
  settings: BusinessSettings | null,
  locale: Locale,
  installation: boolean,
  t: FooterT,
  {
    kinds = FOOTER_KINDS,
    freeOver,
  }: { kinds?: readonly Kind[]; freeOver?: number | undefined } = {},
) {
  const source: readonly (ServiceHighlight | L10n)[] = settings?.highlights?.length
    ? settings.highlights
    : kinds
        .map((kind): Kind => (kind === "freeDelivery" && !freeOver ? "delivery" : kind))
        .map((kind) => ({
          kind,
          title: { [locale]: t(`${PREFIX[kind]}Title`) },
          text: {
            [locale]:
              kind === "freeDelivery" && freeOver
                ? t("freeDeliveryText", { amount: formatPrice(freeOver) })
                : t(`${PREFIX[kind]}Text`),
          },
        }));
  // Returns are mentioned only when the shop has a return policy (admin: Support).
  const returns = !!pickL10n(settings?.support?.return_policy_summary, locale)?.trim();
  return source
    .map((h): ServiceHighlight => ("title" in h ? h : { title: h }))
    .filter((h) => installation || !h.kind || !INSTALLER_ONLY.has(h.kind))
    .filter((h) => returns || h.kind !== "returns")
    .map((h) => ({
      Icon: ICONS[h.kind ?? "warranty"],
      title: pickL10n(h.title, locale) ?? "",
      text: pickL10n(h.text, locale),
    }))
    .filter((h) => h.title);
}
