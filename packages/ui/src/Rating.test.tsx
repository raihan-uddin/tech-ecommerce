import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { composeStories } from "@storybook/react-vite";
import { Rating } from "./Rating.tsx";
import * as stories from "./stories/rating.stories.tsx";
import { axeViolations } from "../test/axe.ts";

/** Fill of each of the five stars: 0 empty, 1 half, 2 full. */
const stars = (el: HTMLElement) =>
  [...el.querySelectorAll("[data-star]")].map((s) => Number(s.getAttribute("data-star")));

describe("Rating (issue 1074)", () => {
  it("is one image named by the caller's label, in EN or বাংলা", () => {
    render(<Rating value={4.5} label="5-এর মধ্যে 4.5 রেটিং" />);
    const img = screen.getByRole("img", { name: "5-এর মধ্যে 4.5 রেটিং" });
    expect(img.querySelectorAll("svg")).toHaveLength(6); // 5 stars + the half overlay
    for (const svg of img.querySelectorAll("svg"))
      expect(svg).toHaveAttribute("aria-hidden", "true");
  });
  it("fills whole and half stars", () => {
    const fills = (value: number) => {
      const { container, unmount } = render(<Rating value={value} label="x" />);
      const out = stars(container);
      unmount();
      return out;
    };
    expect(fills(0)).toEqual([0, 0, 0, 0, 0]);
    expect(fills(0.5)).toEqual([1, 0, 0, 0, 0]);
    expect(fills(3)).toEqual([2, 2, 2, 0, 0]);
    expect(fills(4.5)).toEqual([2, 2, 2, 2, 1]);
    expect(fills(5)).toEqual([2, 2, 2, 2, 2]);
  });
  it("rounds to the nearest half and clamps to 0–5", () => {
    const fills = (value: number) => {
      const { container, unmount } = render(<Rating value={value} label="x" />);
      const out = stars(container);
      unmount();
      return out;
    };
    expect(fills(4.3)).toEqual([2, 2, 2, 2, 1]);
    expect(fills(4.2)).toEqual([2, 2, 2, 2, 0]);
    expect(fills(4.8)).toEqual([2, 2, 2, 2, 2]);
    expect(fills(-1)).toEqual([0, 0, 0, 0, 0]);
    expect(fills(9)).toEqual([2, 2, 2, 2, 2]);
  });
  it("a full star is filled; a half star is a clipped filled star over an outline", () => {
    const { container } = render(<Rating value={1.5} label="x" />);
    const [full, half, empty] = [...container.querySelectorAll("[data-star]")];
    expect(full!.querySelector("svg")).toHaveAttribute("fill", "currentColor");
    const [outline, overlay] = [...half!.querySelectorAll("svg")];
    expect(outline).toHaveAttribute("fill", "none");
    expect(overlay).toHaveAttribute("fill", "currentColor");
    expect(overlay!.parentElement!.className).toContain("w-1/2");
    expect(empty!.querySelectorAll("svg")).toHaveLength(1);
    expect(empty!.querySelector("svg")).toHaveAttribute("fill", "none");
  });
  it("shows the number by default (stars alone are below 3:1), no count unless asked", () => {
    expect(render(<Rating value={4.5} label="x" />).container.textContent).toBe("4.5");
    const off = render(<Rating value={4.5} showValue={false} label="y" />);
    expect(off.container.textContent).toBe("");
  });
  it("NaN shows as 0; a negative or non-finite count is not shown", () => {
    const { container } = render(<Rating value={Number.NaN} count={-3} label="x" />);
    expect(container.textContent).toBe("0.0");
    expect(container.querySelectorAll('[data-star="0"]')).toHaveLength(5);
    const inf = render(<Rating value={4} showValue={false} count={Infinity} label="y" />);
    expect(inf.container.textContent).toBe("");
  });
  it("shows the number with one decimal and the count in brackets, Latin digits", () => {
    render(<Rating value={4} showValue count={125000} label="x" />);
    expect(screen.getByText("4.0")).toBeInTheDocument();
    expect(screen.getByText("(1,25,000)").className).toContain("text-fg-secondary");
  });
  it("shows a count of zero", () => {
    render(<Rating value={0} showValue={false} count={0} label="x" />);
    expect(screen.getByText("(0)")).toBeInTheDocument();
  });
  it("sizes map to icon sizes and type tokens; stars use the rating token", () => {
    const { container } = render(<Rating value={3} size="lg" label="x" className="ms-2" />);
    const root = screen.getByRole("img");
    expect(root.className).toContain("text-body");
    expect(root.className).toContain("ms-2");
    expect(container.querySelector("svg")).toHaveAttribute("width", "20");
    expect(container.querySelector(".text-rating")).not.toBeNull();
  });
});

describe("Rating stories pass axe", () => {
  for (const locale of ["en", "bn"]) {
    const composed = composeStories(stories, { initialGlobals: { locale } });
    for (const [name, Story] of Object.entries(composed)) {
      it(`${name} (${locale})`, async () => {
        const { container } = render(<Story />);
        expect(container.querySelectorAll('[role="img"]').length).toBeGreaterThan(0);
        expect(await axeViolations(container)).toEqual([]);
      });
    }
  }
});
