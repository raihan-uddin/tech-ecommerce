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
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { WholeEnd } from "../shell/WholeEnd.tsx";

/** Labels of the carousel controls (artwork slides), in the page's language. */
export interface SliderControls {
  pause: string;
  play: string;
  /** One label per slide, "Slide 2 of 4" (plain strings: this is a client component). */
  slides: string[];
  /** Name of the desktop tab list, unlike the carousel's own name ("Choose a slide"). */
  choose: string;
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
 * the slide and a swipe changes the slide. Slides off screen are `inert`; a
 * change of slide by the shopper is announced in a status line.
 */
export function HeroSlider({
  label,
  tabs,
  slides,
  className,
  tabsBelow,
  controls,
  held,
  onShow,
  onSlideLink,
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
  /** No rotation yet: the slides may still change (HeroRules, issue 139). */
  held?: boolean | undefined;
  /** The slide now showing (at the start and after every change). */
  onShow?: ((index: number) => void) | undefined;
  /** A link of that slide was followed. */
  onSlideLink?: ((index: number) => void) | undefined;
}) {
  const id = useId();
  const [active, setActive] = useState(0);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const many = slides.length > 1;
  const carousel = !!tabsBelow && many && !!controls;

  // `stopped`: the shopper pressed Pause (until Play). `hover`: a mouse over the slider. `keyboard`:
  // keyboard focus inside (a tap or click does not count, or a tapped dot would hold rotation with
  // no sign of it). `hidden`: the browser tab is in the background. `still`: reduce motion.
  const [stopped, setStopped] = useState(false);
  const [hover, setHover] = useState(false);
  const [keyboard, setKeyboard] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [still, setStill] = useState(false);
  // What a screen reader hears after the shopper changes the slide (never on rotation).
  const [said, setSaid] = useState("");
  useEffect(() => {
    if (!carousel) return;
    const m = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setStill(m.matches);
    sync();
    m.addEventListener("change", sync);
    const vis = () => setHidden(document.visibilityState === "hidden");
    document.addEventListener("visibilitychange", vis);
    return () => {
      m.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", vis);
    };
  }, [carousel]);
  const playing = carousel && !held && !stopped && !hover && !keyboard && !hidden && !still;
  useEffect(() => onShow?.(active), [active, onShow]);
  // On the slide's box, after the carousel has swallowed the click that ends a swipe.
  const linkClick = (i: number) =>
    onSlideLink && {
      onClick: (e: MouseEvent) => {
        if ((e.target as Element).closest("a[href]")) onSlideLink(i);
      },
    };
  // Time left on the current slide: a pause (hover, focus, Pause, hidden tab) keeps it, so the
  // progress bar and the timer resume together instead of starting the 6 s again. A new slide
  // (rotation or a pick) starts the full time. This effect must stay before the timer below.
  const remaining = useRef(ROTATE_MS);
  useEffect(() => {
    remaining.current = ROTATE_MS;
  }, [active]);
  useEffect(() => {
    if (!playing) return;
    const started = Date.now();
    const t = window.setTimeout(() => setActive((a) => (a + 1) % slides.length), remaining.current);
    return () => {
      window.clearTimeout(t);
      remaining.current = Math.max(0, remaining.current - (Date.now() - started));
    };
  }, [playing, active, slides.length]);
  // The fill that shows how long until the next slide (brand-highlight: the colour made for the
  // dark bar). Restarted per slide (key), frozen while
  // rotation is paused, absent with reduced motion (no rotation then).
  const progress = (i: number, className: string) =>
    carousel && !still && i === active ? (
      <span
        key={`p-${active}`}
        aria-hidden="true"
        data-carousel-progress
        className={cx(
          "pointer-events-none absolute origin-left animate-[hero-progress_linear_forwards] bg-brand-highlight",
          className,
        )}
        style={{
          animationDuration: `${ROTATE_MS}ms`,
          animationPlayState: playing ? "running" : "paused",
        }}
      />
    ) : null;

  /** The shopper picks a slide (tab, dot, arrow key or swipe): show it and announce it. */
  const pick = useCallback(
    (to: number) => {
      const n = ((to % slides.length) + slides.length) % slides.length;
      setActive(n);
      if (controls) setSaid(controls.slides[n] ?? "");
    },
    [slides.length, controls],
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
    pick(to);
    refs.current[to]?.focus();
  }

  // Swipe: touch and pen only (a mouse drag selects text as usual). The click a touch browser may
  // still send after a swipe is swallowed, so a swipe never also opens the slide's link.
  const start = useRef<{ x: number; y: number } | null>(null);
  const swiped = useRef(false);
  function onDown(e: PointerEvent) {
    swiped.current = false;
    if (e.pointerType !== "mouse") start.current = { x: e.clientX, y: e.clientY };
  }
  function onUp(e: PointerEvent) {
    const s = start.current;
    start.current = null;
    if (!s) return;
    const dx = e.clientX - s.x;
    if (Math.abs(dx) >= SWIPE_PX && Math.abs(dx) > Math.abs(e.clientY - s.y)) {
      swiped.current = true;
      // A swipe is not always followed by a click: clear the flag so the next real tap works.
      window.setTimeout(() => {
        swiped.current = false;
      }, 300);
      pick(active + (dx < 0 ? 1 : -1));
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
      onClick={() => pick(i)}
      className={cx(
        "relative min-w-0 flex-1 border-t-3 px-2 text-body focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring",
        i === active
          ? cx(
              "font-semibold text-fg-inverse",
              carousel && !still
                ? "border-fg-inverse/25"
                : carousel
                  ? "border-brand-highlight"
                  : "border-brand-accent",
            )
          : "border-transparent font-medium text-fg-inverse-subtle hover:text-fg-inverse",
      )}
    >
      {progress(i, "inset-x-0 -top-0.75 h-0.75")}
      {tab}
    </button>
  ));

  const hold = carousel
    ? {
        role: "region",
        "aria-roledescription": "carousel",
        "aria-label": label,
        onPointerEnter: (e: PointerEvent) => {
          if (e.pointerType === "mouse") setHover(true);
        },
        onPointerLeave: (e: PointerEvent) => {
          if (e.pointerType === "mouse") setHover(false);
        },
        onFocus: (e: FocusEvent) => {
          if ((e.target as Element).matches(":focus-visible")) setKeyboard(true);
        },
        onBlur: (e: FocusEvent) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setKeyboard(false);
        },
      }
    : {};

  return (
    <div className={cx("relative", className)} {...hold}>
      {carousel ? (
        <div
          className="touch-pan-y overflow-hidden"
          onClickCapture={(e) => {
            if (!swiped.current) return;
            swiped.current = false;
            e.preventDefault();
            e.stopPropagation();
          }}
          onPointerDown={onDown}
          onPointerUp={onUp}
          onPointerCancel={() => {
            start.current = null;
          }}
        >
          <div
            data-carousel-track
            className="flex transition-transform duration-500 ease-out motion-reduce:transition-none"
            style={{ transform: `translateX(-${active * 100}%)` }}
          >
            {slides.map((slide, i) => (
              <div
                key={i}
                id={`${id}-panel-${i}`}
                role="tabpanel"
                aria-roledescription="slide"
                aria-labelledby={`${id}-tab-${i}`}
                inert={i !== active}
                className="w-full shrink-0"
                {...linkClick(i)}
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
            {...linkClick(i)}
          >
            {slide}
          </div>
        ))
      )}
      {many ? (
        carousel ? (
          // Carousel: the tabs and Pause share the bar under the slide.
          <div data-whole className="flex h-13 bg-overlay focus-inverse max-lg:hidden">
            <div
              role="tablist"
              aria-label={controls.choose}
              onKeyDown={onKey}
              className="flex min-w-0 flex-1"
            >
              {tabButtons}
            </div>
            {pauseButton}
            <WholeEnd />
          </div>
        ) : (
          <div
            role="tablist"
            aria-label={label}
            onKeyDown={onKey}
            data-whole
            className={cx(
              "flex h-13 bg-overlay focus-inverse max-lg:hidden",
              !tabsBelow && "absolute inset-x-0 bottom-0",
            )}
          >
            {tabButtons}
            <WholeEnd />
          </div>
        )
      ) : null}
      {carousel ? (
        // Phones and tablets: dots and Pause under the slide (the artwork stays uncovered).
        <div
          data-whole
          className="flex h-11 items-center justify-center bg-overlay focus-inverse lg:hidden"
        >
          {slides.map((_, i) => (
            <button
              key={i}
              type="button"
              onClick={() => pick(i)}
              aria-label={controls.slides[i]}
              aria-current={i === active ? "true" : undefined}
              className="flex size-11 items-center justify-center focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring"
            >
              <span
                aria-hidden="true"
                className={cx(
                  "relative block h-1.5 overflow-hidden rounded-full transition-all motion-reduce:transition-none",
                  i === active
                    ? still
                      ? "w-6 bg-brand-highlight"
                      : "w-6 bg-fg-inverse/25"
                    : "w-1.5 bg-fg-inverse-subtle",
                )}
              >
                {progress(i, "inset-0 rounded-full")}
              </span>
            </button>
          ))}
          {pauseButton}
          <WholeEnd />
        </div>
      ) : null}
      {carousel ? (
        <p role="status" className="sr-only">
          {said}
        </p>
      ) : null}
    </div>
  );
}
