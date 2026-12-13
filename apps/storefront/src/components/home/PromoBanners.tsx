import { cx } from "@technova/ui";
import { IconChevronRight } from "@technova/ui/icons";
import Image from "next/image";
import type { ReactNode } from "react";

export type PromoTone = "orange" | "teal" | "purple";

export interface PromoBanner {
  eyebrow?: string | undefined;
  title: string;
  cta: { label: string; href: string };
  /** Figma's campaign gradient; by position when unset. */
  tone?: PromoTone | undefined;
  /** A product photo of the linked category, in the circle. */
  photo?: string | null | undefined;
  /** A photo uploaded in admin (issue 1081): fills the circle instead of the product photo. */
  image?: string | undefined;
  /** Shown in the circle when the category has no photo yet. */
  art: ReactNode;
}

// Figma 198:242 / 198:249 / 198:256: each banner in its own campaign gradient, left to right.
const TONES: Record<PromoTone, string> = {
  orange: "from-promo-orange-from to-promo-orange-to",
  teal: "from-promo-teal-from to-promo-teal-to",
  purple: "from-promo-purple-from to-promo-purple-to",
};
const ORDER: PromoTone[] = ["orange", "teal", "purple"];

/**
 * Promo banners (T-01 198:241): up to three 180 px banners in a row, stacked on phones (no mobile
 * frame: built from desktop). Text column 185 wide, a one-line white button, and a 140 px photo
 * circle on the right. The whole banner is one link. Content: admin → Home banners, else
 * client.json `home.promoBanners`.
 */
export function PromoBanners({ label, banners }: { label: string; banners: PromoBanner[] }) {
  if (!banners.length) return null;
  return (
    <section
      aria-label={label}
      // Not in the phone home (TM-01 198:10554): shown from tablet up.
      className="max-md:hidden"
    >
      <ul className="grid gap-4 md:grid-cols-3">
        {banners.map((b, i) => (
          <li
            key={b.cta.href}
            className={cx(
              "bg-linear-to-r/srgb text-fg-inverse",
              TONES[b.tone ?? ORDER[i % ORDER.length]!],
              "relative flex h-45 flex-col items-start justify-center gap-2 overflow-hidden rounded-2xl p-7",
              "has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-offset-2 has-[a:focus-visible]:outline-focus-ring",
            )}
          >
            {b.eyebrow ? (
              <p className="w-46.25 text-caption font-semibold uppercase opacity-80">{b.eyebrow}</p>
            ) : null}
            <h2 className="w-46.25 text-h2">{b.title}</h2>
            <a
              href={b.cta.href}
              // A flex item: z-1 lifts the button over the photo circle (as in Figma) without making it the
              // containing block, so its ::after still covers the whole banner.
              className="z-1 flex min-w-54 items-center justify-between gap-1 rounded-sm bg-surface-card px-3.5 py-2 text-body font-semibold whitespace-nowrap text-fg-primary outline-none after:absolute after:inset-0 after:rounded-2xl md:max-xl:min-w-0"
            >
              {b.cta.label}
              <IconChevronRight size={14} />
            </a>
            <span
              aria-hidden="true"
              className="absolute top-5 right-6 flex size-35 items-center justify-center overflow-hidden rounded-full border-6 border-fg-inverse/50 bg-surface-card bg-clip-padding text-brand-primary-text shadow-promo max-md:top-1/2 max-md:size-28 max-md:-translate-y-1/2 md:max-xl:hidden [&_svg]:size-14"
            >
              {b.image ? (
                <Image
                  src={b.image}
                  alt=""
                  width={280}
                  height={280}
                  sizes="(min-width: 80rem) 128px, 100px"
                  className="size-full object-cover"
                />
              ) : b.photo ? (
                <Image
                  src={b.photo}
                  alt=""
                  width={280}
                  height={280}
                  sizes="(min-width: 80rem) 128px, 100px"
                  unoptimized={b.photo.endsWith(".svg")}
                  className="size-full object-contain"
                />
              ) : (
                b.art
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
