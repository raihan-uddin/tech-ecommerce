import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button, IconButton } from "../Button.tsx";
import { PriceBlock, PriceBoxes } from "../Price.tsx";
import { StockBadge, type StockState } from "../StockBadge.tsx";
import { ProductCard, ProductCardSkeleton } from "../ProductCard.tsx";
import { SectionTitle, CategoryTile } from "../sections.tsx";
import { IconCamera, IconCompare, IconHeart, IconHdd, IconRouter } from "../icons/generated.tsx";

const meta: Meta = { title: "Commerce" };
export default meta;
type Story = StoryObj;

/** The app owns every string; stories pass EN or বাংলা explicitly. */
const text = {
  en: {
    stock: {
      in_stock: "In stock · official warranty",
      low_stock: "Only 2 left — order soon",
      out_of_stock: "Out of stock",
    },
    discount: "-8%",
    previous: "Previous price",
    add: "Add to Cart",
    notify: "Notify me",
    compare: "Compare",
    wishlist: "Wishlist",
    cash: "Cash / Online Price",
    card: "Regular Price",
  },
  bn: {
    stock: {
      in_stock: "স্টকে আছে · অফিসিয়াল ওয়ারেন্টি",
      low_stock: "মাত্র ২টি বাকি — দ্রুত অর্ডার করুন",
      out_of_stock: "স্টক নেই",
    },
    discount: "৮% ছাড়",
    previous: "আগের দাম",
    add: "কার্টে যোগ করুন",
    notify: "জানান",
    compare: "তুলনা করুন",
    wishlist: "উইশলিস্ট",
    cash: "নগদ / অনলাইন মূল্য",
    card: "নিয়মিত মূল্য",
  },
} satisfies Record<string, { stock: Record<StockState, string> } & Record<string, unknown>>;

/** Neutral image stand-in (stories ship no product photos). */
const Placeholder = () => (
  <div className="flex size-full items-center justify-center bg-surface-page text-fg-muted">
    <IconCamera size={24} />
  </div>
);

const cards: Array<{
  stock: StockState;
  title: string;
  specs: string[];
  price: number;
  compareAt?: number;
}> = [
  {
    stock: "in_stock",
    title: "Uniview IPC3612LB-AF28K-DL 2MP ColorHunter Turret IP Camera",
    specs: ['2MP @30 fps, 1/2.9" CMOS', "2.8 mm, F1.6, 101° FOV", "Dual light, mic, PoE"],
    price: 2850,
    compareAt: 3100,
  },
  {
    stock: "low_stock",
    title: "Dahua DH-IPC-HDW1239V-A-IL 2MP Smart Dual Light Eyeball IP Camera",
    specs: ["2MP (1920×1080)", "2.8 / 3.6 mm, F1.6", "Smart dual light, mic"],
    price: 3600,
  },
  {
    stock: "out_of_stock",
    title: "Dahua DH-HAC-T1A21P-U-IL-A 2MP Smart Dual Light HDCVI Eyeball",
    specs: ["2MP (1920×1080)", "2.8 / 3.6 mm, F2.0", "Smart dual light, IR 25 m"],
    price: 1550,
    compareAt: 1700,
  },
];

/** Launch stock states (S-01 235:9416, without "Expected"), in the 232 px desktop column. */
export const ProductCards: Story = {
  render: (_, { globals }) => {
    const t = globals.locale === "bn" ? text.bn : text.en;
    return (
      <div className="grid max-w-page grid-cols-2 gap-2.5 md:grid-cols-5">
        {cards.map((c) => {
          const common = {
            href: "#",
            title: c.title,
            image: <Placeholder />,
            specs: c.specs,
            price: c.price,
            discountLabel: t.discount,
            stock: c.stock,
            stockLabel: t.stock[c.stock],
            action:
              c.stock === "out_of_stock" ? (
                <Button variant="secondary">{t.notify}</Button>
              ) : (
                <Button>{t.add}</Button>
              ),
            secondaryActions: (
              <>
                <IconButton label={t.compare} icon={<IconCompare size={18} />} />
                <IconButton label={t.wishlist} icon={<IconHeart size={18} />} />
              </>
            ),
          };
          return c.compareAt !== undefined ? (
            <ProductCard
              key={c.title}
              {...common}
              compareAt={c.compareAt}
              compareAtLabel={t.previous}
            />
          ) : (
            <ProductCard key={c.title} {...common} />
          );
        })}
        {/* Call for price: no amount and no Add to cart. */}
        <ProductCard
          href="#"
          title={cards[0]!.title}
          image={<Placeholder />}
          price={null}
          priceOnRequestLabel={globals.locale === "bn" ? "দামের জন্য কল করুন" : "Call for price"}
          stock="in_stock"
          stockLabel={t.stock.in_stock}
        />
        <ProductCardSkeleton />
      </div>
    );
  },
};

export const PricesAndStock: Story = {
  render: (_, { globals }) => {
    const t = globals.locale === "bn" ? text.bn : text.en;
    return (
      <div className="grid gap-6">
        <PriceBlock
          cash={2850}
          compareAt={3100}
          compareAtLabel={t.previous}
          card={2990}
          cashLabel={t.cash}
          cardLabel={t.card}
        />
        <PriceBoxes
          cash={2850}
          compareAt={3100}
          compareAtLabel={t.previous}
          card={2990}
          cashLabel={t.cash}
          cardLabel={t.card}
        />
        <div className="flex flex-col gap-2">
          {(["in_stock", "low_stock", "out_of_stock"] as const).map((s) => (
            <StockBadge key={s} state={s}>
              {t.stock[s]}
            </StockBadge>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          {(["in_stock", "low_stock", "out_of_stock"] as const).map((s) => (
            <StockBadge key={s} state={s} variant="chip">
              {t.stock[s]}
            </StockBadge>
          ))}
        </div>
      </div>
    );
  },
};

export const SectionsAndTiles: Story = {
  render: (_, { globals }) => {
    const bn = globals.locale === "bn";
    return (
      <div className="grid gap-6">
        <SectionTitle
          title={bn ? "আইপি ক্যামেরা" : "IP Cameras"}
          subtitle={bn ? "সবচেয়ে বেশি বিক্রি" : "Best sellers this month"}
          link={{ href: "#", label: bn ? "সব দেখুন" : "View all" }}
        />
        <div className="grid grid-cols-3 gap-3 md:grid-cols-6">
          <CategoryTile
            href="#"
            name={bn ? "আইপি ক্যামেরা" : "IP Camera"}
            count={bn ? "১২৪টি পণ্য" : "124 products"}
            icon={<IconCamera />}
          />
          <CategoryTile
            href="#"
            name="NVR & DVR"
            count={bn ? "৫৮টি পণ্য" : "58 products"}
            icon={<IconHdd />}
          />
          <CategoryTile
            href="#"
            name="PoE Switch"
            count={bn ? "৩১টি পণ্য" : "31 products"}
            icon={<IconRouter />}
          />
        </div>
      </div>
    );
  },
};
