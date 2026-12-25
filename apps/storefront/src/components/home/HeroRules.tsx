"use client";

import {
  EVERYONE,
  HERO_SLIDES_SHOWN,
  selectHeroSlides,
  type HeroRule,
  type HeroVisitor,
} from "@technova/clients/hero-rules";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { readHeroVisitor } from "../../lib/hero-signals.ts";
import { track } from "../analytics/track.ts";
import { HeroSlider, type SliderControls } from "./HeroSlider.tsx";

/** One slide some visitor may see, rendered on the server in each form it can take. */
export interface HeroPoolSlide {
  id: string;
  name: string;
  rule: HeroRule;
  tab: string;
  /** As the first slide (the page's h1); null when it never is. */
  first: ReactNode;
  /** As a later slide; null when it never is. */
  later: ReactNode;
}

const loaded = (img: HTMLImageElement | null | undefined) =>
  !img || img.complete
    ? Promise.resolve()
    : new Promise<void>((done) => {
        img.addEventListener("load", () => done(), { once: true });
        img.addEventListener("error", () => done(), { once: true });
      });

/**
 * Hero A's slider with the dynamic hero rules (issue 139).
 *
 * The cached page shows the slides of a visitor nothing is known about (`shown`), the same for
 * everyone (ADR 0006). Here, in the browser, the visitor's own list is picked from `pool` with
 * what this browser remembers (lib/hero-signals.ts: only after consent, else nothing changes).
 *
 * Changing the first slide must not cost LCP or move the page:
 * - the slider does not rotate until the list is settled;
 * - the new first slide is first loaded out of sight, and the change waits until the slide the
 *   page came with has been painted, so that one stays the page's LCP element and the new
 *   picture is there at once;
 * - the list keeps "one slide" or "several" as the page was drawn (the tab bar's height), and a
 *   slide's box is the same for every slide (fixed heights; artwork slots).
 *
 * GA4 (through `track`, so under Consent Mode like every event): `view_promotion` once per slide
 * and page view when it shows, `select_promotion` when its link is followed.
 */
export function HeroRules({
  pool,
  shown,
  carousel,
  ...slider
}: {
  pool: HeroPoolSlide[];
  /** Indexes into `pool`: the slides in the page as it was cached. */
  shown: number[];
  /** Carousel labels; `slides[n - 1]` are the "Slide i of n" labels of a list of n. */
  carousel?: (Omit<SliderControls, "slides"> & { slides: string[][] }) | undefined;
  label: string;
  tabsBelow?: boolean;
  className?: string;
}) {
  const [list, setList] = useState(shown);
  // null until this visitor's list is settled: no rotation and no events before that.
  const [visitor, setVisitor] = useState<HeroVisitor | null>(null);
  const [staged, setStaged] = useState<{ list: number[]; visitor: HeroVisitor } | null>(null);
  const stage = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let v = EVERYONE;
    try {
      v = readHeroVisitor(
        window.localStorage,
        Date.now(),
        pool.some((p) => p.rule.bucket),
      );
    } catch {
      // Storage blocked: the page stays as it is.
    }
    const next = selectHeroSlides(
      pool.map((p, i) => ({ ...p.rule, i })),
      v,
      // One slide has no tab bar: the list stays one slide, or the page would move.
      shown.length > 1 ? HERO_SLIDES_SHOWN : 1,
    ).map((s) => s.i);
    if (!next.length || next.join() === shown.join()) setVisitor(v);
    else setStaged({ list: next, visitor: v });
    // Once per page view: `pool` and `shown` are the page's own.
  }, []);

  useEffect(() => {
    if (!staged) return;
    let live = true;
    const el = stage.current;
    // The first picture of the hero is the first slide's (the slider comes first in the section).
    const current = el?.parentElement?.querySelector("img");
    const incoming = el?.querySelector("img");
    void Promise.all([loaded(current), loaded(incoming)])
      .then(() => incoming?.decode().catch(() => undefined))
      .then(() => {
        // Two frames: the page's own first slide has been painted before it is replaced.
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            if (!live) return;
            setList(staged.list);
            setVisitor(staged.visitor);
            setStaged(null);
          }),
        );
      });
    return () => {
      live = false;
    };
  }, [staged]);

  const slideAt = (i: number, position: number) => {
    const p = pool[i]!;
    return position === 0 ? (p.first ?? p.later) : (p.later ?? p.first);
  };
  const params = useCallback(
    (position: number, v: HeroVisitor) => {
      const p = pool[list[position]!]!;
      return {
        promotion_id: p.id,
        promotion_name: p.name,
        creative_name: "home_hero",
        creative_slot: String(position + 1),
        hero_segment: v.segment,
        hero_variant: v.bucket,
      };
    },
    [pool, list],
  );
  // Once per slide and page view, kept in memory only.
  const viewed = useRef(new Set<number>());
  const onShow = useCallback(
    (position: number) => {
      const i = list[position];
      if (!visitor || i === undefined || viewed.current.has(i)) return;
      viewed.current.add(i);
      track("view_promotion", params(position, visitor));
    },
    [visitor, list, params],
  );
  const onSlideLink = useCallback(
    (position: number) => {
      if (visitor) track("select_promotion", params(position, visitor));
    },
    [visitor, params],
  );

  return (
    <>
      <HeroSlider
        // A new list starts the slider again at its first slide.
        key={list.join()}
        {...slider}
        tabs={list.map((i) => pool[i]!.tab)}
        slides={list.map((i, position) => slideAt(i, position))}
        controls={carousel && { ...carousel, slides: carousel.slides[list.length - 1] ?? [] }}
        held={!visitor}
        onShow={onShow}
        onSlideLink={onSlideLink}
      />
      {staged ? (
        // The incoming first slide, loading where nobody sees or reaches it. Fixed and 1 px: it
        // takes no room in the hero's row.
        <div
          ref={stage}
          aria-hidden="true"
          inert
          className="pointer-events-none fixed top-0 left-0 size-px overflow-hidden opacity-0"
        >
          {slideAt(staged.list[0]!, 0)}
        </div>
      ) : null}
    </>
  );
}
