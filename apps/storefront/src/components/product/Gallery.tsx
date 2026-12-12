"use client";

import { cx, Modal } from "@technova/ui";
import { IconChevronLeft, IconChevronRight, IconSearch } from "@technova/ui/icons";
import Image from "next/image";
import { Fragment, useRef, useState, type ReactNode } from "react";
import { STAGE } from "./stage.ts";

export interface GalleryLabels {
  region: string;
  /** Alt text per photo: product title + view ("…, photo 2 of 4"). */
  alts: readonly string[];
  /** Thumbnail button names per photo ("Show photo 2"). */
  show: readonly string[];
  zoom: string;
  /**
   * Chip text where the pointer can hover and motion is allowed ("Hover to zoom"): the photo
   * magnifies under it. The button's accessible name stays `zoom` on every device.
   */
  zoomHover: string;
  close: string;
  previous: string;
  next: string;
  /** Viewer on phones, per photo: "2 of 4". */
  counts: readonly string[];
}

/** The product video (issue 907): played in a dialog, in YouTube's privacy mode. */
export interface GalleryVideo {
  /** YouTube video id, already validated (`youtubeVideoId`). */
  id: string;
  /** Name of the play buttons: "Play the video of <product>". */
  label: string;
  /** Visible text of the button below desktop ("Video"). */
  short: string;
  /** Title of the dialog and of the player frame: "<product> video". */
  title: string;
  /** Link for when the frame is blocked: "Watch on YouTube". */
  watch: string;
  /** "opens in a new tab" */
  newTab: string;
  close: string;
}

const VIDEO_TEXT =
  "inline-flex min-h-11 w-fit items-center gap-1.5 rounded-xs text-caption font-semibold text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/**
 * Play button for the product video (issue 907). Nothing of YouTube's loads before the tap: the
 * player frame (youtube-nocookie.com) exists only while the dialog is open, so closing it stops
 * playback. With `children` they are the button's face (the gallery's thumbnail); without, the
 * "▶ Video" text.
 */
export function VideoButton({
  video,
  className,
  children,
  ...rest
}: {
  video: GalleryVideo;
  className?: string;
  children?: ReactNode;
  "data-testid"?: string;
}) {
  // The player's address while the dialog is open.
  const [src, setSrc] = useState<string | null>(null);
  // Only a real video id reaches the addresses below, whatever the caller passes.
  if (!/^[A-Za-z0-9_-]{11}$/.test(video.id)) return null;
  return (
    <>
      <button
        type="button"
        aria-label={video.label}
        onClick={() => {
          // People who asked for reduced motion press play inside the player themselves.
          const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
          setSrc(
            `https://www.youtube-nocookie.com/embed/${video.id}?${still ? "" : "autoplay=1&"}rel=0`,
          );
        }}
        className={cx(children ? null : VIDEO_TEXT, className)}
        {...rest}
      >
        {children ?? (
          <>
            <span aria-hidden="true">▶</span>
            {video.short}
          </>
        )}
      </button>
      <Modal
        open={src !== null}
        onClose={() => setSrc(null)}
        title={video.title}
        closeLabel={video.close}
        fullscreen
        className="md:max-w-240"
      >
        {src ? (
          // 16:9, and no wider than the screen's height allows next to the title row and the
          // link (a phone on its side), so the close button never scrolls away.
          <div className="mx-auto video-fit w-full md:video-fit-card">
            <iframe
              src={src}
              title={video.title}
              allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
              className="aspect-video w-full border-0 bg-surface-dark"
            />
          </div>
        ) : null}
        <a
          href={`https://www.youtube.com/watch?v=${video.id}`}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-2 inline-flex min-h-11 w-fit items-center rounded-xs text-caption text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring max-md:mx-4"
        >
          {video.watch}
          <span className="sr-only"> ({video.newTab})</span>
        </a>
      </Modal>
    </>
  );
}

// Main image: 500 px in the fixed gallery column from 1280 (T-03 198:3339), half of the card
// between 1024 and 1279, 340 px on tablets (TT-03 255:33046), full width on phones.
const MAIN_SIZES =
  "(min-width: 80rem) 500px, (min-width: 64rem) 50vw, (min-width: 48rem) 340px, 100vw";

const svg = (src: string) => src.endsWith(".svg");

// Sideways only: a mostly vertical drag is the page scrolling.
const isSwipe = (dx: number, dy: number) => Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy);

// Viewer arrows. Phones: laid over the photo's sides, so the photo keeps the full width.
const ARROW =
  "inline-flex size-11 shrink-0 items-center justify-center rounded-full border border-line-default text-fg-secondary hover:text-fg-primary focus-visible:outline-2 focus-visible:outline-focus-ring " +
  "max-md:absolute max-md:top-1/2 max-md:z-10 max-md:-translate-y-1/2 max-md:bg-surface-card";

/**
 * Product photos (T-03 198:3338, M06 30:14923): main image (the LCP image, preloaded),
 * thumbnails, and a lightbox for zoom with arrow keys and Esc (Modal). With a mouse the photo
 * also magnifies under the pointer. With a video (issue 907): a play thumbnail second in the
 * row (198:3349), and below desktop a "Video" button under the photo (M26 137:1542). Both open
 * the player in a dialog (VideoButton). 360° is not built (no data).
 */
export function Gallery({
  images,
  labels,
  video,
  className,
}: {
  images: readonly string[];
  labels: GalleryLabels;
  video?: GalleryVideo;
  className?: string;
}) {
  const [current, setCurrent] = useState(0);
  // Phones: a sideways swipe on the photo shows the next or previous one.
  const touch = useRef<{ x: number; y: number } | null>(null);
  const [open, setOpen] = useState(false);
  // The viewer: where a touch or pen swipe started, and its title, which takes the focus when
  // the viewer was opened by tap or click (no focus ring on the close button then).
  const drag = useRef<{ x: number; y: number } | null>(null);
  const viewerTitle = useRef<HTMLSpanElement>(null);
  const [byKeyboard, setByKeyboard] = useState(false);
  const total = images.length;
  const go = (step: number) => setCurrent((i) => (i + step + total) % total);
  const src = images[current]!;

  return (
    <section
      aria-label={labels.region}
      className={cx("flex min-w-0 flex-col gap-3.5", className)}
      // The viewer is a portal, but its key presses bubble here through React: Left and Right
      // change the photo from anywhere inside it (close button, title, arrows).
      onKeyDown={(e) => {
        if (!open) return;
        if (e.key === "ArrowRight") go(1);
        if (e.key === "ArrowLeft") go(-1);
      }}
    >
      <button
        type="button"
        onClick={(e) => {
          // A click from Enter or Space has no click count.
          setByKeyboard(e.detail === 0);
          setOpen(true);
        }}
        // Hover zoom: the point under the pointer stays put while the photo scales. Set on the
        // element, so moving the mouse does not re-render the gallery.
        onMouseMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const x = ((e.clientX - box.left) / box.width) * 100;
          const y = ((e.clientY - box.top) / box.height) * 100;
          e.currentTarget.style.setProperty("--zoom-origin", `${x}% ${y}%`);
        }}
        onTouchStart={(e) => {
          const t = e.touches[0];
          touch.current = t ? { x: t.clientX, y: t.clientY } : null;
        }}
        onTouchEnd={(e) => {
          const [from, to] = [touch.current, e.changedTouches[0]];
          touch.current = null;
          if (!from || !to || total < 2) return;
          const [dx, dy] = [to.clientX - from.x, to.clientY - from.y];
          if (isSwipe(dx, dy)) go(dx < 0 ? 1 : -1);
        }}
        className={cx(
          STAGE,
          "group relative bg-surface-card focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
        )}
      >
        <Image
          src={src}
          alt={labels.alts[current] ?? ""}
          width={1000}
          height={840}
          sizes={MAIN_SIZES}
          priority={current === 0}
          fetchPriority={current === 0 ? "high" : undefined}
          unoptimized={svg(src)}
          // No magnifying for people who asked for reduced motion: they click for the lightbox.
          className="size-full origin-(--zoom-origin) object-contain transition-transform group-hover:scale-200 motion-reduce:transition-none motion-reduce:group-hover:scale-100"
        />
        {/* No chip on phones (TM-03); its text still names the button. */}
        <span className="absolute top-3 left-3 inline-flex items-center gap-1.5 rounded-sm bg-surface-card px-2.5 py-1.5 text-caption text-fg-secondary max-md:sr-only">
          <IconSearch size={14} />
          {/* The chip says what this device does; the button's name is always the action. */}
          <span
            aria-hidden="true"
            className="[@media(hover:hover)_and_(prefers-reduced-motion:no-preference)]:hidden"
          >
            {labels.zoom}
          </span>
          <span
            aria-hidden="true"
            className="hidden [@media(hover:hover)_and_(prefers-reduced-motion:no-preference)]:inline"
          >
            {labels.zoomHover}
          </span>
          <span className="sr-only">{labels.zoom}</span>
        </span>
      </button>

      {/* Phones: a dot pager (TM-03 198:10980), the wide dot is the photo on show. It only
          indicates; photos change by swipe and in the lightbox. */}
      {total > 1 ? (
        <div aria-hidden="true" data-gallery-dots className="flex gap-1.5 md:hidden">
          {images.map((img, i) => (
            <span
              key={img}
              className={cx(
                "h-1.5 rounded-full",
                i === current ? "w-4.5 bg-brand-primary" : "w-1.5 bg-line-strong",
              )}
            />
          ))}
        </div>
      ) : null}

      {video ? <VideoButton video={video} className="lg:hidden" /> : null}

      {/* Thumbnails: desktop only (the tablet frame TT-03 has none; the lightbox has them all). */}
      {total > 1 || video ? (
        <ul className="hidden grid-cols-6 gap-2.5 lg:grid xl:flex xl:flex-wrap">
          {images.map((img, i) => (
            <Fragment key={img}>
              <li>
                <button
                  type="button"
                  aria-label={labels.show[i]}
                  aria-current={i === current ? "true" : undefined}
                  onClick={() => setCurrent(i)}
                  className={cx(
                    "block aspect-91/80 w-full overflow-hidden rounded-md border bg-surface-card p-1 xl:w-22.75",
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
              {/* The video thumb: second, as drawn; the first photo under a play mark. */}
              {video && i === 0 ? (
                <li>
                  <VideoButton
                    video={video}
                    data-testid="video-thumb"
                    className="relative flex aspect-91/80 w-full items-center justify-center overflow-hidden rounded-md border border-line-default bg-surface-card p-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring xl:w-22.75"
                  >
                    <Image
                      src={img}
                      alt=""
                      width={182}
                      height={160}
                      sizes="91px"
                      unoptimized={svg(img)}
                      className="absolute inset-0 size-full object-contain p-1"
                    />
                    {/* Figma's play mark (198:3349), drawn in theme tokens. */}
                    <svg
                      aria-hidden="true"
                      width="32"
                      height="32"
                      viewBox="0 0 32 32"
                      className="relative"
                    >
                      <circle cx="16" cy="16" r="16" className="fill-overlay" />
                      <path d="M13 10.5V21.5L22 16L13 10.5Z" className="fill-fg-inverse" />
                    </svg>
                  </VideoButton>
                </li>
              ) : null}
            </Fragment>
          ))}
        </ul>
      ) : null}

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={
          <span ref={viewerTitle} tabIndex={-1} className="outline-none">
            <span className="max-md:sr-only">{labels.alts[current] ?? ""}</span>
            <span aria-hidden="true" className="text-body text-fg-secondary md:hidden">
              {labels.counts[current]}
            </span>
          </span>
        }
        closeLabel={labels.close}
        fullscreen
        {...(byKeyboard ? {} : { initialFocus: viewerTitle })}
        className="md:max-w-page"
      >
        <div
          // md and up: the row is as tall as the dialog has room for, and the photo fits inside.
          className="relative flex touch-pan-y items-center gap-2 md:min-h-0"
          // Touch and pen: a sideways swipe shows the next or previous photo.
          onPointerDown={(e) => {
            drag.current = e.pointerType === "mouse" ? null : { x: e.clientX, y: e.clientY };
          }}
          onPointerUp={(e) => {
            const from = drag.current;
            drag.current = null;
            if (!from || total < 2) return;
            const [dx, dy] = [e.clientX - from.x, e.clientY - from.y];
            if (isSwipe(dx, dy)) go(dx < 0 ? 1 : -1);
          }}
          onPointerCancel={() => {
            drag.current = null;
          }}
        >
          {total > 1 ? (
            <button
              type="button"
              aria-label={labels.previous}
              onClick={() => go(-1)}
              className={cx(ARROW, "max-md:left-2")}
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
            draggable={false}
            className="aspect-101/85 min-w-0 flex-1 object-contain md:min-h-0 md:self-stretch"
          />
          {total > 1 ? (
            <button
              type="button"
              aria-label={labels.next}
              onClick={() => go(1)}
              className={cx(ARROW, "max-md:right-2")}
            >
              <IconChevronRight size={20} />
            </button>
          ) : null}
        </div>
      </Modal>
    </section>
  );
}
