"use client";

import { cx, Modal } from "@technova/ui";
import { IconChevronLeft, IconChevronRight, IconSearch } from "@technova/ui/icons";
import Image from "next/image";
import { useState } from "react";

export interface GalleryLabels {
  region: string;
  /** Alt text per photo: product title + view ("…, photo 2 of 4"). */
  alts: readonly string[];
  /** Thumbnail button names per photo ("Show photo 2"). */
  show: readonly string[];
  zoom: string;
  close: string;
  previous: string;
  next: string;
}

// Main image: half of the desktop card (T-03): about 560 px at 1200 content, 680 px at 1440 on wide
// screens (issue 870); full width on phones.
const MAIN_SIZES = "(min-width: 105rem) 680px, (min-width: 64rem) 560px, 100vw";
const svg = (src: string) => src.endsWith(".svg");

/**
 * Product photos (T-03 198:3338, M06 30:14923): main image (the LCP image, preloaded),
 * thumbnails, and a lightbox for zoom with arrow keys and Esc (Modal). Video and 360 are
 * post-launch.
 */
export function Gallery({ images, labels }: { images: readonly string[]; labels: GalleryLabels }) {
  const [current, setCurrent] = useState(0);
  const [open, setOpen] = useState(false);
  const total = images.length;
  const go = (step: number) => setCurrent((i) => (i + step + total) % total);
  const src = images[current]!;

  return (
    <section aria-label={labels.region} className="flex min-w-0 flex-col gap-3">
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="group relative aspect-101/85 w-full overflow-hidden rounded-card bg-surface-card focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
      >
        <Image
          src={src}
          alt={labels.alts[current] ?? ""}
          width={1000}
          height={840}
          sizes={MAIN_SIZES}
          priority={current === 0}
          unoptimized={svg(src)}
          className="size-full object-contain"
        />
        <span className="absolute top-3 left-3 inline-flex items-center gap-1.5 rounded-badge bg-surface-card px-2 py-1 text-caption text-fg-secondary">
          <IconSearch size={16} />
          {labels.zoom}
        </span>
      </button>

      {total > 1 ? (
        <ul className="grid grid-cols-5 gap-2.5 sm:grid-cols-6">
          {images.map((img, i) => (
            <li key={img}>
              <button
                type="button"
                aria-label={labels.show[i]}
                aria-current={i === current ? "true" : undefined}
                onClick={() => setCurrent(i)}
                className={cx(
                  "aspect-91/80 w-full overflow-hidden rounded-md border bg-surface-card p-1",
                  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
                  i === current ? "border-2 border-brand-primary" : "border-line-default",
                )}
              >
                <Image
                  src={img}
                  alt=""
                  width={182}
                  height={160}
                  sizes="91px"
                  unoptimized={svg(img)}
                  className="size-full object-contain"
                />
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={labels.alts[current] ?? ""}
        closeLabel={labels.close}
        className="md:max-w-page"
      >
        <div
          className="flex items-center gap-2"
          onKeyDown={(e) => {
            if (e.key === "ArrowRight") go(1);
            if (e.key === "ArrowLeft") go(-1);
          }}
        >
          {total > 1 ? (
            <button
              type="button"
              aria-label={labels.previous}
              onClick={() => go(-1)}
              className="inline-flex size-11 shrink-0 items-center justify-center rounded-full border border-line-default text-fg-secondary hover:text-fg-primary focus-visible:outline-2 focus-visible:outline-focus-ring"
            >
              <IconChevronLeft size={20} />
            </button>
          ) : null}
          <Image
            src={src}
            alt=""
            width={1600}
            height={1344}
            sizes="(min-width: 80rem) min(1400px, 90vw), 100vw"
            unoptimized={svg(src)}
            className="aspect-101/85 min-w-0 flex-1 object-contain"
          />
          {total > 1 ? (
            <button
              type="button"
              aria-label={labels.next}
              onClick={() => go(1)}
              className="inline-flex size-11 shrink-0 items-center justify-center rounded-full border border-line-default text-fg-secondary hover:text-fg-primary focus-visible:outline-2 focus-visible:outline-focus-ring"
            >
              <IconChevronRight size={20} />
            </button>
          ) : null}
        </div>
      </Modal>
    </section>
  );
}
