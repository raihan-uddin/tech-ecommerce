"use client";

import { cx } from "@technova/ui";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";

/** Labels of the carousel controls (artwork slides), in the page's language. */
export interface SliderControls {
  pause: string;
  play: string;
  /** One label per slide, "Slide 2 of 4" (plain strings: this is a client component). */
  slides: string[];
}

/** How long each artwork slide shows before the next one (ms). */
export const ROTATE_MS = 6000;
/** A horizontal drag at least this long (px) changes the slide on touch screens. */
const SWIPE_PX = 40;

/**
 * Hero A's slider.
 *
 * Photo slides (Figma 198:20): a 52 px tab bar along the bottom of the slider, the active tab
 * with a 3 px top border. No auto-rotation; tablet and phone show the first slide only (TT-01,
 * M01), so the tabs are desktop only.
 *
 * Artwork slides (`tabsBelow` + `controls`, owner 15 Dec: "like Star Tech"): a carousel on every
 * width. The slides move on their own every ROTATE_MS with a slide animation; rotation pauses
 * while the pointer is over the slider or focus is inside it, while the browser tab is hidden,
 * and for good once the shopper presses Pause (WCAG 2.2.2). With "reduce motion" there is no
 * rotation and no animation. Desktop keeps the tab bar under the slide (the slide's words are
 * drawn in, so nothing may cover them) with Pause at its end; below lg, dots and Pause sit under
 * the slide and a swipe changes the slide. Slides off screen are `inert`.
 */
export function HeroSlider({
  label,
  tabs,
  slides,
  className,
  tabsBelow,
  controls,
}: {
  /** Accessible name of the tab list. */
  label: string;
  tabs: string[];
  slides: ReactNode[];
  className?: string;
  /** Artwork slides: the tab bar under the slides instead of over them (artwork stays clear). */
  tabsBelow?: boolean;
  /** Carousel control labels: with `tabsBelow`, the slider becomes the rotating carousel. */
  controls?: SliderControls | undefined;
}) {
  const id = useId();
  const [active, setActive] = useState(0);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const many = slides.length > 1;
  const carousel = !!tabsBelow && many && !!controls;

  // `stopped`: the shopper pressed Pause (until Play). `held`: pointer or focus inside, or the tab
  // is hidden. `still`: reduce motion.
  const [stopped, setStopped] = useState(false);
  const [held, setHeld] = useState(false);
  const [still, setStill] = useState(false);
  useEffect(() => {
    if (!carousel) return;
    const m = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setStill(m.matches);
    sync();
    m.addEventListener("change", sync);
    const vis = () => setHeld(document.visibilityState === "hidden");
    document.addEventListener("visibilitychange", vis);
    return () => {
      m.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", vis);
    };
  }, [carousel]);
  const playing = carousel && !stopped && !held && !still;
  useEffect(() => {
    if (!playing) return;
    const t = window.setTimeout(() => setActive((a) => (a + 1) % slides.length), ROTATE_MS);
    return () => window.clearTimeout(t);
  }, [playing, active, slides.length]);

  const go = useCallback(
    (to: number) => setActive(((to % slides.length) + slides.length) % slides.length),
    [slides.length],
  );

  function onKey(e: KeyboardEvent) {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    const to =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? tabs.length - 1
          : step
            ? (active + step + tabs.length) % tabs.length
            : null;
    if (to === null) return;
    e.preventDefault();
    setActive(to);
    refs.current[to]?.focus();
  }

  // Swipe: touch and pen only (a mouse drag selects text as usual).
  const start = useRef<{ x: number; y: number } | null>(null);
  function onDown(e: PointerEvent) {
    if (e.pointerType !== "mouse") start.current = { x: e.clientX, y: e.clientY };
  }
  function onUp(e: PointerEvent) {
    const s = start.current;
    start.current = null;
    if (!s) return;
    const dx = e.clientX - s.x;
    if (Math.abs(dx) >= SWIPE_PX && Math.abs(dx) > Math.abs(e.clientY - s.y)) {
      go(active + (dx < 0 ? 1 : -1));
    }
  }

  const paused = stopped || still;
  const pauseButton = carousel ? (
    <button
      type="button"
      data-carousel-pause
      onClick={() => setStopped((s) => !s)}
      aria-label={paused ? controls.play : controls.pause}
      disabled={still}
      className="flex size-11 shrink-0 items-center justify-center text-fg-inverse focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring disabled:hidden"
    >
      <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4 fill-current">
        <path d={paused ? "M7 5v14l12-7z" : "M6 5h4v14H6zM14 5h4v14h-4z"} />
      </svg>
    </button>
  ) : null;

  const tabButtons = tabs.map((tab, i) => (
    <button
      key={i}
      ref={(el) => {
        refs.current[i] = el;
      }}
      id={`${id}-tab-${i}`}
      type="button"
      role="tab"
      aria-selected={i === active}
      aria-controls={`${id}-panel-${i}`}
      tabIndex={i === active ? 0 : -1}
      onClick={() => setActive(i)}
      className={cx(
        "min-w-0 flex-1 border-t-3 px-2 text-body focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring",
        i === active
          ? "border-brand-accent font-semibold text-fg-inverse"
          : "border-transparent font-medium text-fg-inverse-subtle hover:text-fg-inverse",
      )}
    >
      {tab}
    </button>
  ));

  const hold = carousel
    ? {
        "aria-roledescription": "carousel",
        "aria-label": label,
        onPointerEnter: (e: PointerEvent) => {
          if (e.pointerType === "mouse") setHeld(true);
        },
        onPointerLeave: (e: PointerEvent) => {
          if (e.pointerType === "mouse") setHeld(false);
        },
        onFocus: () => setHeld(true),
        onBlur: (e: FocusEvent) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHeld(false);
        },
      }
    : {};

  return (
    <div className={cx("relative", className)} {...hold}>
      {carousel ? (
        <div
          className="touch-pan-y overflow-hidden"
          onPointerDown={onDown}
          onPointerUp={onUp}
          onPointerCancel={() => {
            start.current = null;
          }}
        >
          <div
            data-carousel-track
            // Announced politely only when the shopper changes the slide, not on rotation.
            aria-live={playing ? "off" : "polite"}
            className="flex transition-transform duration-500 ease-out motion-reduce:transition-none"
            style={{ transform: `translateX(-${active * 100}%)` }}
          >
            {slides.map((slide, i) => (
              <div
                key={i}
                id={`${id}-panel-${i}`}
                role="group"
                aria-roledescription="slide"
                aria-label={controls.slides[i]}
                inert={i !== active}
                className="w-full shrink-0"
              >
                {slide}
              </div>
            ))}
          </div>
        </div>
      ) : (
        slides.map((slide, i) => (
          <div
            key={i}
            id={`${id}-panel-${i}`}
            {...(many ? { role: "tabpanel", "aria-labelledby": `${id}-tab-${i}` } : {})}
            // Below lg only the first slide shows; on desktop the picked one.
            className={cx(
              // Tabs below: the panel is as tall as its slide. `h-full` would make it as tall as
              // the whole slider (a grid cell stretched to the row), reserving the tab bar's
              // height twice: an empty strip under the slide, the bar pushed out of the box.
              !tabsBelow && "h-full",
              i !== active && "lg:hidden",
              i > 0 && "max-lg:hidden",
            )}
          >
            {slide}
          </div>
        ))
      )}
      {many ? (
        carousel ? (
          // Carousel: the tabs and Pause share the bar under the slide.
          <div className="flex h-13 bg-overlay max-lg:hidden">
            <div
              role="tablist"
              aria-label={label}
              onKeyDown={onKey}
              className="flex min-w-0 flex-1"
            >
              {tabButtons}
            </div>
            {pauseButton}
          </div>
        ) : (
          <div
            role="tablist"
            aria-label={label}
            onKeyDown={onKey}
            className={cx(
              "flex h-13 bg-overlay max-lg:hidden",
              !tabsBelow && "absolute inset-x-0 bottom-0",
            )}
          >
            {tabButtons}
          </div>
        )
      ) : null}
      {carousel ? (
        // Phones and tablets: dots and Pause under the slide (the artwork stays uncovered).
        <div className="flex h-11 items-center justify-center bg-overlay lg:hidden">
          {slides.map((_, i) => (
            <button
              key={i}
              type="button"
              onClick={() => go(i)}
              aria-label={controls.slides[i]}
              aria-current={i === active ? "true" : undefined}
              className="flex size-11 items-center justify-center focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring"
            >
              <span
                aria-hidden="true"
                className={cx(
                  "block h-1.5 rounded-full transition-all motion-reduce:transition-none",
                  i === active ? "w-6 bg-brand-accent" : "w-1.5 bg-fg-inverse-subtle",
                )}
              />
            </button>
          ))}
          {pauseButton}
        </div>
      ) : null}
    </div>
  );
}
