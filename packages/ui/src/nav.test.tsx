import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { renderToString } from "react-dom/server";
import { Breadcrumb, Pagination, paginationRange, pageHref } from "./nav.tsx";
import { Tabs } from "./Tabs.tsx";
import { axeViolations } from "../test/axe.ts";

describe("Breadcrumb", () => {
  it("is a nav landmark with an ordered list and the current page marked", async () => {
    const { container } = render(
      <Breadcrumb
        label="Breadcrumb"
        items={[
          { label: "Home", href: "/" },
          { label: "IP Camera", href: "/c/ip-camera" },
          { label: "Uniview IPC3612LB" },
        ]}
      />,
    );
    const nav = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(within(nav).getAllByRole("listitem")).toHaveLength(3);
    expect(within(nav).getAllByRole("link")).toHaveLength(2);
    expect(screen.getByText("Uniview IPC3612LB")).toHaveAttribute("aria-current", "page");
    expect(await axeViolations(container)).toEqual([]);
  });
  it('home="icon": the first crumb is the icon alone, still a link named by its label', async () => {
    const { container } = render(
      <Breadcrumb
        label="Breadcrumb"
        home="icon"
        items={[
          { label: "Home", href: "/" },
          { label: "IP Camera", href: "/c/ip-camera" },
        ]}
      />,
    );
    const home = screen.getByRole("link", { name: "Home" });
    expect(home).toHaveAttribute("href", "/");
    expect(home.querySelector("svg")).not.toBeNull();
    expect(home.querySelector(".sr-only")).toHaveTextContent("Home");
    // One icon and one separator: none before the icon-only crumb.
    expect(container.querySelectorAll("svg")).toHaveLength(2);
    expect(await axeViolations(container)).toEqual([]);
  });
  it("compact: the same trail, with the classes that make it one line of parents on a phone", async () => {
    const items = [
      { label: "Home", href: "/" },
      { label: "CCTV Camera", href: "/cctv-camera" },
      { label: "IP Camera" },
    ];
    const { container, rerender } = render(
      <Breadcrumb label="Breadcrumb" compact="md" items={items} />,
    );
    const nav = screen.getByRole("navigation", { name: "Breadcrumb" });
    // Nothing is taken out of the markup: links, names and the current page are all there.
    expect(
      within(nav)
        .getAllByRole("link")
        .map((a) => a.getAttribute("href")),
    ).toEqual(["/", "/cctv-camera"]);
    expect(screen.getByText("IP Camera")).toHaveAttribute("aria-current", "page");
    expect(nav.querySelector("ol")).toHaveClass("max-md:flex-nowrap");
    for (const li of within(nav).getAllByRole("listitem")) {
      expect(li).toHaveClass("max-md:min-w-0", "max-md:last:hidden");
    }
    // The ellipsis is inside the link, so the link's own box (and its tap area) is never clipped.
    const link = screen.getByRole("link", { name: "CCTV Camera" });
    expect(link).not.toHaveClass("max-md:truncate");
    expect(link.firstElementChild).toHaveClass("max-md:truncate");
    expect(await axeViolations(container)).toEqual([]);

    rerender(<Breadcrumb label="Breadcrumb" compact="lg" items={items} />);
    expect(nav.querySelector("ol")).toHaveClass("max-lg:flex-nowrap");
    rerender(<Breadcrumb label="Breadcrumb" items={items} />);
    expect(nav.querySelector("ol")?.className).not.toMatch(/max-(md|lg):/);
    expect(screen.getByRole("link", { name: "CCTV Camera" }).firstElementChild).toBeNull();
  });
});

describe("Pagination", () => {
  it("builds self-canonical URLs that keep filters", () => {
    expect(pageHref("/c/ip-camera", 1, "brand=dahua&page=3")).toBe("/c/ip-camera?brand=dahua");
    expect(pageHref("/c/ip-camera", 2)).toBe("/c/ip-camera?page=2");
    expect(pageHref("/c/ip-camera", 4, "sort=price")).toBe("/c/ip-camera?sort=price&page=4");
  });
  it("rejects a basePath that is not a same-origin path", () => {
    expect(() => pageHref("//evil.example/x", 2)).toThrow(/basePath/);
    expect(() => pageHref("https://evil.example", 2)).toThrow(/basePath/);
    expect(() => pageHref("c/nvr", 2)).toThrow(/basePath/);
  });
  it("shows first, last, neighbours and gaps", () => {
    expect(paginationRange(1, 5)).toEqual([1, 2, 3, 4, 5]);
    expect(paginationRange(6, 12)).toEqual([1, null, 5, 6, 7, null, 12]);
    expect(paginationRange(2, 12)).toEqual([1, 2, 3, 4, null, 12]);
    expect(paginationRange(12, 12)).toEqual([1, null, 9, 10, 11, 12]);
  });
  it("renders crawlable anchors with aria-current and prev/next rels (server-rendered)", async () => {
    const { container } = render(
      <Pagination
        page={2}
        totalPages={8}
        basePath="/c/nvr"
        label="Pagination"
        previousLabel="Previous page"
        nextLabel="Next page"
        pageLabel="Page"
      />,
    );
    const links = screen.getAllByRole("link");
    expect(links.every((a) => a.getAttribute("href")?.startsWith("/c/nvr"))).toBe(true);
    expect(screen.getByRole("link", { name: "Page 2" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Previous page" })).toHaveAttribute("href", "/c/nvr");
    expect(screen.getByRole("link", { name: "Next page" })).toHaveAttribute("rel", "next");
    expect(await axeViolations(container)).toEqual([]);
    expect(
      renderToString(
        <Pagination
          page={1}
          totalPages={3}
          basePath="/c/x"
          label="Pagination"
          previousLabel="Previous page"
          nextLabel="Next page"
          pageLabel="Page"
        />,
      ),
    ).toContain('href="/c/x?page=2"');
  });
  it("renders nothing for a single page", () => {
    const { container } = render(
      <Pagination
        page={1}
        totalPages={1}
        basePath="/c/x"
        label="Pagination"
        previousLabel="Previous page"
        nextLabel="Next page"
        pageLabel="Page"
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});

describe("Tabs (WAI-ARIA tabs pattern)", () => {
  const items = [
    { id: "specs", label: "Specifications", panel: <p>Spec table</p> },
    { id: "desc", label: "Description", panel: <p>Long text</p> },
    { id: "warranty", label: "Warranty", panel: <p>2 years</p> },
  ];
  it("has one tab stop, arrow keys move selection, panels stay in the DOM", async () => {
    const { container } = render(<Tabs label="Product details" items={items} />);
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((t) => t.tabIndex)).toEqual([0, -1, -1]);
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Spec table");
    expect(screen.getByText("Long text", { selector: "p" })).not.toBeVisible();
    const user = userEvent.setup();
    await user.tab();
    expect(tabs[0]).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    expect(tabs[1]).toHaveFocus();
    expect(tabs[1]).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Long text");
    await user.keyboard("{End}");
    expect(tabs[2]).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{ArrowRight}");
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
    expect(await axeViolations(container)).toEqual([]);
  });
});

describe('Tabs variant="card" (product page, 198:3466)', () => {
  it("is a filled pill for the selected tab, with a widened hit area instead of a 44 px box", async () => {
    render(
      <Tabs
        variant="card"
        label="Product details"
        items={[
          { id: "a", label: "Specification", panel: "A" },
          { id: "b", label: "Description", panel: "B" },
        ]}
      />,
    );
    const [first, second] = screen.getAllByRole("tab");
    expect(first!.className).toContain("bg-brand-primary");
    expect(first!.className).toContain("tap-target");
    expect(first!.className).not.toContain("min-h-11");
    expect(second!.className).toContain("text-fg-secondary");
    expect(screen.getByRole("tablist").className).toContain("md:rounded-card");
    // Same keyboard pattern as the other variants: ArrowRight selects the next tab.
    const user = userEvent.setup();
    first!.focus();
    await user.keyboard("{ArrowRight}");
    expect(second).toHaveAttribute("aria-selected", "true");
    expect(second!.className).toContain("bg-brand-primary");
    expect(first).toHaveAttribute("aria-selected", "false");
  });
});

describe("Tabs fallback", () => {
  it("selects the first tab when defaultTab or value does not match", () => {
    const items = [
      { id: "a", label: "A", panel: <p>Panel A</p> },
      { id: "b", label: "B", panel: <p>Panel B</p> },
    ];
    const { rerender } = render(<Tabs label="T" items={items} defaultTab="missing" />);
    expect(screen.getByRole("tab", { name: "A" })).toHaveAttribute("aria-selected", "true");
    rerender(<Tabs label="T" items={items} value="nope" />);
    expect(screen.getByRole("tab", { name: "A" })).toHaveAttribute("tabindex", "0");
  });
});
