import { cx } from "@technova/ui";
import { IconChevronRight } from "@technova/ui/icons";
import Image from "next/image";
import type { HeroSlide } from "./HeroParts.tsx";

/** Tiles in the Deals-first row (140:4610 shows three). */
export const CAMPAIGN_TILES = 3;

/**
 * Figma's tile colours by position (navy, brand, accent), each with its own text colour. Over a
 * banner photo the text is light on the dark shade, whatever the tile colour.
 */
const TONES = [
  "bg-brand-primary-dark text-fg-inverse",
  "bg-brand-primary text-brand-on-primary",
  "bg-brand-accent text-brand-on-accent",
] as const;
const ON_PHOTO = "bg-surface-dark text-fg-inverse";

/**
 * The Deals-first layout's campaign row in the hero's place (home layout C, Figma 140:4610,
 * issue 362): the shop's first three hero slides (Admin → Home banners, else client.json) as
 * compact tiles, each one link: its title and "Shop now", over the slide's banner photo or beside
 * its category's product photo. A finished artwork banner shows as it is (its words are in the
 * image; the link is named by the title). Phones scroll the row sideways.
 */
export function CampaignTiles({ label, slides }: { label: string; slides: HeroSlide[] }) {
  const tiles = slides.slice(0, CAMPAIGN_TILES);
  if (!tiles.length) return null;
  return (
    <section aria-label={label} data-testid="campaign-tiles">
      <ul className="flex gap-3 overflow-x-auto max-md:-mx-gutter max-md:px-gutter max-md:pb-1 md:grid md:grid-cols-3 md:gap-5 md:overflow-visible">
        {tiles.map((s, i) => (
          <li key={`${s.cta.href}-${i}`} className="w-72 shrink-0 md:w-auto">
            <a
              href={s.cta.href}
              className={cx(
                "group relative isolate flex h-36 flex-col justify-end overflow-hidden rounded-tile p-5 md:h-50 md:rounded-hero md:p-6",
                s.image ? ON_PHOTO : TONES[i % TONES.length],
                "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
              )}
            >
              {s.image ? (
                <span aria-hidden="true" className="absolute inset-0 -z-10">
                  <Image
                    src={s.image}
                    alt=""
                    fill
                    sizes="(min-width: 48rem) 33vw, 288px"
                    // The row is in the hero's place: its first photo is the page's largest paint.
                    {...(i === 0 ? { priority: true, fetchPriority: "high" as const } : {})}
                    className="object-cover"
                  />
                  {/* A dark shade from the bottom, under the text, as on the category tiles:
                      the words stay readable on a bright photo. */}
                  {s.artwork ? null : (
                    <span className="absolute inset-0 bg-linear-to-t from-surface-dark via-surface-dark/70 via-45% to-transparent" />
                  )}
                </span>
              ) : s.photo ? (
                <span aria-hidden="true" className="absolute inset-y-3 end-3 -z-10 w-2/5">
                  <Image
                    src={s.photo}
                    alt=""
                    fill
                    sizes="128px"
                    {...(i === 0 ? { priority: true, fetchPriority: "high" as const } : {})}
                    unoptimized={s.photo.endsWith(".svg")}
                    className="object-contain"
                  />
                </span>
              ) : null}
              {s.image && s.artwork ? (
                <span className="sr-only">{s.title}</span>
              ) : (
                <span className="flex max-w-3/5 flex-col gap-1 md:gap-2">
                  <span className="text-h4 font-bold md:text-h2 md:font-extrabold">{s.title}</span>
                  <span className="inline-flex items-center gap-1 text-caption font-semibold group-hover:underline md:text-body">
                    {s.cta.label}
                    <IconChevronRight size={14} aria-hidden="true" />
                  </span>
                </span>
              )}
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
