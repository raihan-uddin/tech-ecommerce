import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HeroSlider } from "../src/components/home/HeroSlider.tsx";

// The artwork carousel (owner, 15 Dec: "like Star Tech"): every slide in a sliding track,
// tabs plus Pause on desktop, dots plus Pause below lg, slides off screen inert.
const controls = {
  pause: "Pause the slides",
  play: "Play the slides",
  slides: [1, 2, 3].map((n) => `Slide ${n} of 3`),
  choose: "Choose a slide",
};
const slides = ["A", "B", "C"].map((s) => <a href={`/${s}`}>{s}</a>);
const render = (props: Partial<Parameters<typeof HeroSlider>[0]> = {}) =>
  renderToStaticMarkup(
    <HeroSlider label="Hero slides" tabs={["A", "B", "C"]} slides={slides} {...props} />,
  );

describe("hero carousel (artwork slides)", () => {
  it("is a labelled carousel whose slides are all in one track; only the first is live", () => {
    const html = render({ tabsBelow: true, controls });
    expect(html).toMatch(/role="region" aria-roledescription="carousel" aria-label="Hero slides"/);
    // The tab list has its own name, and each slide is the tab panel of its tab.
    expect(html).toContain('aria-label="Choose a slide"');
    expect(
      html.match(/role="tabpanel" aria-roledescription="slide" aria-labelledby=/g),
    ).toHaveLength(3);
    expect(html).toContain('role="status"');
    expect(html).toContain("data-carousel-track");
    expect(html).toContain("translateX(-0%)");
    expect(html.match(/aria-roledescription="slide"/g)).toHaveLength(3);
    // Slides 2 and 3 are off screen: inert, so focus and screen readers skip them.
    expect(html.match(/ inert=""/g)).toHaveLength(2);
  });

  it("has Pause in the desktop tab bar and dots plus Pause below lg", () => {
    const html = render({ tabsBelow: true, controls });
    expect(html.match(/data-carousel-pause/g)).toHaveLength(2);
    expect(html).toContain('aria-label="Pause the slides"');
    expect(html.match(/role="tab"/g)).toHaveLength(3);
    for (const n of [1, 2, 3]) expect(html).toContain(`aria-label="Slide ${n} of 3"`);
    expect(html).toContain('aria-current="true"');
  });

  it("shows how long until the next slide: one fill on the active tab and dot, 6 s, running", () => {
    const html = render({ tabsBelow: true, controls });
    // Active desktop tab and active phone dot (only one is visible per width).
    expect(html.match(/data-carousel-progress/g)).toHaveLength(2);
    expect(html).toContain("animation-duration:6000ms");
    expect(html).toContain("animation-play-state:running");
    // The fill is decoration: screen readers get the Pause button and the status line instead.
    expect(html).toMatch(/aria-hidden="true" data-carousel-progress/);
  });

  it("is not a carousel without controls, for photo slides, or with one slide", () => {
    for (const html of [
      render({ tabsBelow: true }),
      render({ controls }),
      renderToStaticMarkup(
        <HeroSlider label="x" tabs={["A"]} slides={[slides[0]]} tabsBelow controls={controls} />,
      ),
    ]) {
      expect(html).not.toContain("aria-roledescription");
      expect(html).not.toContain("data-carousel-pause");
      expect(html).not.toContain("data-carousel-progress");
    }
  });
});
