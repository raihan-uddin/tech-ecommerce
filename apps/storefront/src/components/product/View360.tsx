"use client";

import { cx, Modal } from "@technova/ui";
import { IconChevronLeft, IconChevronRight } from "@technova/ui/icons";
import Image from "next/image";
import { useRef, useState } from "react";

/** The 360° view's texts, from the page (EN or বাংলা). */
export interface View360Labels {
  /** Dialog title: "<product> in 360°". */
  title: string;
  /** Name of the turning control: "Turn <product>". */
  slider: string;
  /** Its value per photo: "Angle 3 of 36". */
  angles: readonly string[];
  turnLeft: string;
  turnRight: string;
  /** "Drag, swipe or use the arrow keys to turn." */
  hint: string;
  close: string;
}

/** Pixels of drag per photo: a full turn is a comfortable sweep across the photo. */
const STEP_PX = 12;

const svg = (src: string) => src.endsWith(".svg");

const TURN =
  "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-button border border-line-strong bg-surface-card px-4 text-body font-semibold text-fg-primary hover:bg-surface-page focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/** The next photo index, wrapping around both ways (a turn has no end). */
export const turn = (index: number, step: number, total: number) =>
  (((index + step) % total) + total) % total;

/**
 * The 360° view (issue 733; Figma 198:3344 chip, 198:3359 thumbnail) in a dialog: the product's
 * photos in turning order. It turns by drag or swipe, with the arrow keys (Home / End for the
 * first and last photo) on the focused view, and with the Turn left / Turn right buttons. It never
 * turns by itself, so it is the same with reduced motion. The photos load only once the dialog is
 * open (the Modal renders nothing while closed).
 */
export function View360Dialog({
  frames,
  labels,
  open,
  onClose,
}: {
  frames: readonly string[];
  labels: View360Labels;
  open: boolean;
  onClose: () => void;
}) {
  const [index, setIndex] = useState(0);
  const drag = useRef<{ x: number } | null>(null);
  const total = frames.length;
  const go = (step: number) => setIndex((i) => turn(i, step, total));
  if (!total) return null;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={labels.title}
      closeLabel={labels.close}
      fullscreen
      className="md:max-w-240"
    >
      <div className="flex flex-col gap-3 max-md:px-4">
        <div
          role="slider"
          tabIndex={0}
          aria-label={labels.slider}
          aria-valuemin={1}
          aria-valuemax={total}
          aria-valuenow={index + 1}
          aria-valuetext={labels.angles[index] ?? `${index + 1} / ${total}`}
          data-testid="view-360"
          onKeyDown={(e) => {
            const step =
              e.key === "ArrowRight" || e.key === "ArrowUp"
                ? 1
                : e.key === "ArrowLeft" || e.key === "ArrowDown"
                  ? -1
                  : 0;
            if (step) {
              e.preventDefault();
              // Inside the dialog: never the gallery's own arrow handling.
              e.stopPropagation();
              go(step);
            } else if (e.key === "Home" || e.key === "End") {
              e.preventDefault();
              e.stopPropagation();
              setIndex(e.key === "Home" ? 0 : total - 1);
            }
          }}
          onPointerDown={(e) => {
            drag.current = { x: e.clientX };
            e.currentTarget.setPointerCapture?.(e.pointerId);
          }}
          onPointerMove={(e) => {
            const from = drag.current;
            if (!from) return;
            const steps = Math.trunc((e.clientX - from.x) / STEP_PX);
            if (steps) {
              go(steps);
              drag.current = { x: from.x + steps * STEP_PX };
            }
          }}
          onPointerUp={() => {
            drag.current = null;
          }}
          onPointerCancel={() => {
            drag.current = null;
          }}
          className="relative mx-auto aspect-101/85 w-full view360-fit md:view360-fit-card cursor-grab touch-none overflow-hidden rounded-card bg-surface-card select-none active:cursor-grabbing focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
        >
          {/* Every photo is in place from the start (stacked), so turning never waits for one. */}
          {frames.map((src, i) => (
            <Image
              key={src}
              src={src}
              alt=""
              fill
              sizes="(min-width: 60rem) 960px, 100vw"
              loading="eager"
              unoptimized={svg(src)}
              draggable={false}
              className={cx("object-contain", i === index ? "visible" : "invisible")}
            />
          ))}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-caption text-fg-secondary">{labels.hint}</p>
          <div className="flex gap-2">
            <button type="button" className={TURN} onClick={() => go(-1)}>
              <IconChevronLeft size={18} />
              {labels.turnLeft}
            </button>
            <button type="button" className={TURN} onClick={() => go(1)}>
              {labels.turnRight}
              <IconChevronRight size={18} />
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
