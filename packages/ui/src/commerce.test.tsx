import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { Price, PriceBlock, PriceBoxes, priceBoxClass } from "./Price.tsx";
import { StockBadge } from "./StockBadge.tsx";
import { ProductCard, ProductCardSkeleton } from "./ProductCard.tsx";
import { SectionTitle, CategoryTile } from "./sections.tsx";
import { Badge } from "./Badge.tsx";
import { Button } from "./Button.tsx";
import { IconCamera } from "./icons/generated.tsx";
import { axeViolations } from "../test/axe.ts";

describe("Price", () => {
  it("shows ৳ with Latin digits and lakh grouping, old price only when higher", () => {
    render(<Price amount={118500} compareAt={125000} compareAtLabel="Previous price" />);
    expect(screen.getByText("৳1,18,500")).toBeInTheDocument();
    const old = screen.getByText(/1,25,000/);
    expect(old.closest("s")).toHaveTextContent("Previous price: ৳1,25,000");
  });
  it("hides a former price that is not higher", () => {
    render(<Price amount={2850} compareAt={2850} compareAtLabel="Previous price" />);
    expect(document.querySelector("s")).toBeNull();
  });
  it("uses Latin digits on /bn too, with a Bangla label", () => {
    render(<Price amount={2850} compareAt={3100} compareAtLabel="আগের দাম" />);
    expect(screen.getByText("৳2,850")).toBeInTheDocument();
    expect(document.querySelector("s")).toHaveTextContent("আগের দাম: ৳3,100");
  });
  it("PriceBlock shows cash and card price with the app's labels", () => {
    render(
      <PriceBlock
        cash={2850}
        card={2990}
        compareAt={3100}
        compareAtLabel="আগের দাম"
        cashLabel="ক্যাশ / অনলাইন মূল্য"
        cardLabel="নিয়মিত মূল্য"
      />,
    );
    expect(screen.getByText("ক্যাশ / অনলাইন মূল্য")).toBeInTheDocument();
    expect(screen.getByText("৳2,990")).toBeInTheDocument();
    expect(document.querySelector("s")).not.toBeNull();
  });
  it("requires a label with a former price (type check)", () => {
    // @ts-expect-error compareAt without compareAtLabel must not compile (no English defaults)
    const bad = <Price amount={1} compareAt={2} />;
    expect(bad).toBeTruthy();
  });
  it("PriceBlock hides the former price when muted (out of stock)", () => {
    render(
      <PriceBlock
        cash={2850}
        compareAt={3100}
        compareAtLabel="Previous price"
        cashLabel="Cash"
        cardLabel="Card"
        muted
      />,
    );
    expect(document.querySelector("s")).toBeNull();
  });
});

describe("PriceBoxes (product page, 198:3405)", () => {
  it("cash box, card box with its note, then the caller's box; former price in the cash box", async () => {
    const { container } = render(
      <PriceBoxes
        cash={2850}
        card={2990}
        compareAt={3100}
        compareAtLabel="Previous price"
        cashLabel="Cash / Online Price"
        cardLabel="Regular Price"
        cardNote="Card price"
      >
        <button type="button" className={priceBoxClass}>
          Get a quote
        </button>
      </PriceBoxes>,
    );
    const cash = screen.getByText("Cash / Online Price").parentElement!;
    expect(cash.className).toContain("bg-brand-accent-soft");
    expect(within(cash).getByText("৳2,850")).toBeInTheDocument();
    expect(cash.querySelector("s")).toHaveTextContent("Previous price: ৳3,100");
    const card = screen.getByText("Regular Price").parentElement!;
    expect(within(card).getByText("৳2,990")).toBeInTheDocument();
    expect(within(card).getByText("Card price")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Get a quote" })).toBeInTheDocument();
    expect(await axeViolations(container)).toEqual([]);
  });
  it("no card price: no regular box; muted hides the former price", () => {
    render(
      <PriceBoxes
        cash={2850}
        compareAt={3100}
        compareAtLabel="Previous price"
        cashLabel="Cash"
        cardLabel="Regular Price"
        cardNote="Card price"
        muted
      />,
    );
    expect(screen.queryByText("Regular Price")).toBeNull();
    expect(screen.queryByText("Card price")).toBeNull();
    expect(document.querySelector("s")).toBeNull();
  });
});

describe("StockBadge (no Expected state)", () => {
  it('variant="chip": a filled chip; a check for in stock, a dot otherwise', () => {
    render(
      <>
        <StockBadge state="in_stock" variant="chip">
          In Stock
        </StockBadge>
        <StockBadge state="out_of_stock" variant="chip">
          Out of stock
        </StockBadge>
      </>,
    );
    const inStock = screen.getByText("In Stock").parentElement!;
    expect(inStock.className).toContain("bg-status-success-soft");
    expect(inStock.className).toContain("text-status-success-text");
    expect(inStock.querySelector("svg")).not.toBeNull();
    const out = screen.getByText("Out of stock").parentElement!;
    expect(out.className).toContain("bg-status-danger-soft");
    expect(out.querySelector("svg")).toBeNull();
  });
  it('variant="pill": a round price-list chip, text only', () => {
    render(
      <StockBadge state="low_stock" variant="pill">
        Low stock
      </StockBadge>,
    );
    const el = screen.getByText("Low stock").parentElement!;
    expect(el.className).toContain("rounded-full");
    expect(el.className).toContain("bg-status-warning-soft");
    expect(el.className).toContain("text-status-warning-text");
    expect(el.querySelector("svg")).toBeNull();
  });
  it("renders the three launch states with the app's text, not colour alone", () => {
    render(
      <>
        <StockBadge state="in_stock">In stock</StockBadge>
        <StockBadge state="low_stock">Only 2 left — order soon</StockBadge>
        <StockBadge state="out_of_stock">স্টক নেই</StockBadge>
      </>,
    );
    expect(screen.getByText("In stock").parentElement?.className).toContain(
      "text-status-success-text",
    );
    expect(screen.getByText("Only 2 left — order soon").parentElement?.className).toContain(
      "text-status-warning-text",
    );
    expect(screen.getByText("স্টক নেই").parentElement?.className).toContain(
      "text-status-danger-text",
    );
  });
  it("muted: a discontinued model's line is grey, not the state's colour (issue 179)", () => {
    render(
      <StockBadge state="out_of_stock" muted>
        Discontinued · see newer model
      </StockBadge>,
    );
    const line = screen.getByText("Discontinued · see newer model").parentElement!;
    expect(line.className).toContain("text-fg-secondary");
    expect(line.className).not.toContain("text-status-danger-text");
  });
});

describe("ProductCard, discontinued (S-01 235:9416, issue 179)", () => {
  const card = {
    href: "/p/old",
    title: "Old model",
    image: { src: "/img.webp" },
    specs: [],
    price: 3350,
    stock: "out_of_stock" as const,
    stockMuted: true,
  };
  it("with a newer model: the grey line and the newer model as its button", () => {
    render(
      <ProductCard
        {...card}
        stockLabel="Discontinued · see newer model"
        action={<a href="/new">See newer model</a>}
      />,
    );
    const line = screen.getByText("Discontinued · see newer model").parentElement!;
    expect(line.className).toContain("text-fg-secondary");
    expect(screen.getByRole("link", { name: "See newer model" })).toHaveAttribute("href", "/new");
  });
  it("without one: just the grey line, no button", () => {
    render(<ProductCard {...card} stockLabel="Discontinued" />);
    expect(screen.getByText("Discontinued").parentElement!.className).toContain(
      "text-fg-secondary",
    );
    expect(within(screen.getByRole("article")).getAllByRole("link")).toHaveLength(1);
  });
});

const base = {
  href: "/p/uniview-ipc3612lb-af28k-dl",
  title: "Uniview IPC3612LB-AF28K-DL 2MP ColorHunter Turret IP Camera",
  image: { src: "/img.webp" },
  specs: ['2MP @30 fps, 1/2.9" CMOS', "2.8 mm, F1.6, 101° FOV", "Dual light, mic, PoE"],
  price: 2850,
  compareAt: 3100,
  compareAtLabel: "Previous price",
  discountLabel: "-8%",
  badges: <Badge variant="new">New</Badge>,
};

describe("ProductCard", () => {
  it("is one link target with a separate accessible action; image is decorative", async () => {
    const { container } = render(
      <ProductCard
        {...base}
        stock="in_stock"
        stockLabel="In stock"
        action={<Button>Add to Cart</Button>}
      />,
    );
    const card = screen.getByRole("article");
    const links = within(card).getAllByRole("link");
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAccessibleName(base.title);
    expect(links[0]).toHaveAttribute("href", base.href);
    expect(within(card).getByRole("heading", { level: 3 })).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Add to Cart" })).toBeInTheDocument();
    expect(screen.getByText("-8%")).toBeInTheDocument();
    expect(screen.getByText("New")).toBeInTheDocument();
    const img = container.querySelector("img")!;
    expect(img).toHaveAttribute("alt", "");
    expect(img).toHaveAttribute("width");
    expect(card.className).toContain("has-[a[data-card-link]:focus-visible]:outline-2");
    expect(card.className).not.toContain("focus-within");
    expect(await axeViolations(container)).toEqual([]);
  });
  it("call for price (price null): shows the label, no amount, no discount signals", () => {
    render(
      <ProductCard
        {...base}
        price={null}
        priceOnRequestLabel="Call for price"
        stock="in_stock"
        stockLabel="In stock"
      />,
    );
    expect(screen.getByText("Call for price")).toBeInTheDocument();
    expect(screen.queryByText(/৳/)).toBeNull();
    expect(screen.queryByText("-8%")).toBeNull();
    expect(document.querySelector("s")).toBeNull();
  });
  it("price unit: shown after a price, never with call for price", () => {
    const { rerender } = render(<ProductCard {...base} price={59} priceUnit="per metre" />);
    expect(screen.getByText("per metre")).toBeInTheDocument();
    rerender(
      <ProductCard
        {...base}
        price={null}
        priceOnRequestLabel="Call for price"
        priceUnit="per metre"
      />,
    );
    expect(screen.queryByText("per metre")).toBeNull();
  });
  it("out of stock: muted price, no discount badge, no former price, no badges", () => {
    render(
      <ProductCard
        {...base}
        stock="out_of_stock"
        stockLabel="Out of stock"
        action={<Button variant="secondary">Notify me</Button>}
      />,
    );
    expect(screen.queryByText("-8%")).toBeNull();
    expect(screen.queryByText("New")).toBeNull();
    expect(document.querySelector("s")).toBeNull();
    expect(screen.getByText("৳2,850").className).toContain("text-fg-muted");
    expect(screen.getByText("Out of stock")).toBeInTheDocument();
  });
  it("unknown stock (no stock prop): no stock line, not muted, discount still shown", () => {
    const { container } = render(<ProductCard {...base} action={<Button>Add to Cart</Button>} />);
    expect(container.querySelector("[data-stock]")).toBeNull();
    expect(screen.queryByText(/stock/i)).toBeNull();
    expect(screen.getByText("-8%")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add to Cart" })).toBeInTheDocument();
  });
  it("keeps duplicate spec lines (index keys) and renders on the server with Bangla stock text", () => {
    const html = renderToString(
      <ProductCard
        {...base}
        specs={["PoE", "PoE"]}
        image={<span>img</span>}
        stock="low_stock"
        stockLabel="মাত্র ২টি বাকি"
      />,
    );
    expect(html.match(/<li/g)).toHaveLength(2);
    expect(html).toContain("মাত্র ২টি বাকি");
    expect(html).toContain("৳2,850");
  });
  it("skeleton is hidden from assistive tech", () => {
    const { container } = render(<ProductCardSkeleton />);
    expect(container.firstElementChild).toHaveAttribute("aria-hidden", "true");
  });
  it("missing photo: shows placeholder inside the square image frame with no img element", async () => {
    const { container } = render(
      <ProductCard
        {...base}
        image={
          <span className="flex size-full flex-col items-center justify-center gap-2 bg-surface-page text-fg-muted">
            <IconCamera size={24} />
            <span className="text-caption">Photo coming soon</span>
          </span>
        }
        stock="in_stock"
        stockLabel="In stock · official warranty"
        action={<Button block>Add to Cart</Button>}
      />,
    );
    expect(container.querySelector("img")).toBeNull();
    const placeholder = screen.getByText("Photo coming soon");
    expect(placeholder).toBeInTheDocument();
    expect(placeholder.closest(".aspect-square")).not.toBeNull();
    expect(await axeViolations(container)).toEqual([]);
  });
  it("long Bangla and English titles clamp cleanly and keep price and action in place", async () => {
    const longBn =
      "হিকভিশন ডিএস-২সিই৭০ডিএফ০টি-এলএমএফএস ২ মেগাপিক্সেল স্মার্ট হাইব্রিড লাইট কালারভু অডিও টারেট ক্যামেরা";
    const longEn =
      "Hikvision DS-2CE70DF0T-LMFS 2MP Smart Hybrid Light ColorVu Audio Fixed Turret Camera with Built-in Mic";
    const { container } = render(
      <>
        <ProductCard
          {...base}
          title={longBn}
          stock="low_stock"
          stockLabel="মাত্র 2টি বাকি — দ্রুত অর্ডার করুন"
          action={<Button block>কার্টে যোগ করুন</Button>}
        />
        <ProductCard
          {...base}
          title={longEn}
          stock="in_stock"
          stockLabel="In stock · official warranty"
          action={<Button block>Add to Cart</Button>}
        />
        <ProductCard
          {...base}
          title={longBn}
          image={
            <span className="flex size-full flex-col items-center justify-center gap-2 bg-surface-page text-fg-muted">
              <IconCamera size={24} />
              <span className="text-caption">ছবি শিগগিরই আসছে</span>
            </span>
          }
          price={1550}
          stock="out_of_stock"
          stockLabel="স্টকে নেই"
          action={
            <Button variant="secondary" block>
              স্টকে এলে জানান
            </Button>
          }
        />
      </>,
    );
    const headings = screen.getAllByRole("heading", { level: 3 });
    expect(headings).toHaveLength(3);
    for (const h of headings) {
      expect(h.className).toContain("md:line-clamp-3");
      const link = within(h).getByRole("link");
      expect(link.className).toContain("max-md:truncate");
    }
    expect(screen.getByText("ছবি শিগগিরই আসছে")).toBeInTheDocument();
    expect(screen.getByText("৳1,550")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "কার্টে যোগ করুন" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add to Cart" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "স্টকে এলে জানান" })).toBeInTheDocument();
    expect(await axeViolations(container)).toEqual([]);
  });
  it("renders all five stock states from S-01 with EN and BN labels", () => {
    const cases: Array<{
      stock: "in_stock" | "low_stock" | "out_of_stock";
      en: string;
      bn: string;
      hasAction: boolean;
    }> = [
      {
        stock: "in_stock",
        en: "In stock · official warranty",
        bn: "স্টকে আছে · অফিশিয়াল ওয়ারেন্টি",
        hasAction: true,
      },
      {
        stock: "low_stock",
        en: "Only 2 left — order soon",
        bn: "মাত্র 2টি বাকি — দ্রুত অর্ডার করুন",
        hasAction: true,
      },
      {
        stock: "out_of_stock",
        en: "Expected ~20 Dec",
        bn: "স্টকে আসছে ~20 Dec",
        hasAction: true,
      },
      {
        stock: "out_of_stock",
        en: "Out of stock",
        bn: "স্টকে নেই",
        hasAction: true,
      },
      {
        stock: "out_of_stock",
        en: "Discontinued model — will not be restocked",
        bn: "এই মডেলের উৎপাদন বন্ধ — আর স্টকে আসবে না",
        hasAction: false,
      },
    ];
    for (const c of cases) {
      for (const label of [c.en, c.bn]) {
        const { unmount } = render(
          <ProductCard
            {...base}
            stock={c.stock}
            stockLabel={label}
            {...(c.hasAction ? { action: <Button block>Action</Button> } : {})}
          />,
        );
        expect(screen.getByText(label)).toBeInTheDocument();
        expect(screen.getByRole("article")).toHaveAttribute("data-stock", c.stock);
        if (c.hasAction) {
          expect(screen.getByRole("button", { name: "Action" })).toBeInTheDocument();
        } else {
          expect(screen.queryByRole("button")).toBeNull();
        }
        unmount();
      }
    }
  });
});

describe("SectionTitle and CategoryTile", () => {
  it("SectionTitle renders a heading and a link", async () => {
    const { container } = render(
      <SectionTitle
        title="IP Cameras"
        subtitle="Best sellers"
        link={{ href: "/c/ip-camera", label: "View all" }}
      />,
    );
    expect(screen.getByRole("heading", { level: 2, name: "IP Cameras" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View all" })).toHaveAttribute("href", "/c/ip-camera");
    expect(await axeViolations(container)).toEqual([]);
  });
  it("CategoryTile is one link with name and count", () => {
    render(
      <CategoryTile href="/c/nvr" name="NVR & DVR" count="124 products" icon={<IconCamera />} />,
    );
    expect(screen.getByRole("link")).toHaveAccessibleName(/NVR & DVR\s*124 products/);
  });
});
