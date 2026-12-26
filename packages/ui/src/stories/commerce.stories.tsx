import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button, IconButton } from "../Button.tsx";
import { PriceBlock, PriceBoxes } from "../Price.tsx";
import { StockBadge, type StockState } from "../StockBadge.tsx";
import { ProductCard, ProductCardSkeleton } from "../ProductCard.tsx";
import { SectionTitle, CategoryTile } from "../sections.tsx";
import {
  IconCamera,
  IconCompare,
  IconHeart,
  IconHdd,
  IconPhone,
  IconRouter,
} from "../icons/generated.tsx";

const meta: Meta = { title: "Commerce" };
export default meta;
type Story = StoryObj;

/** The app owns every string; stories pass EN or বাংলা explicitly. Prices and counts use Latin digits. */
const text = {
  en: {
    stock: {
      in_stock: "In stock · official warranty",
      low_stock: "Only 2 left — order soon",
      out_of_stock: "Out of stock",
    },
    expected: "Expected ~20 Dec",
    discontinued: "Discontinued model — will not be restocked",
    noPhoto: "Photo coming soon",
    callForPrice: "Call for price",
    callNow: "Call now",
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
      in_stock: "স্টকে আছে · অফিশিয়াল ওয়ারেন্টি",
      low_stock: "মাত্র 2টি বাকি — দ্রুত অর্ডার করুন",
      out_of_stock: "স্টকে নেই",
    },
    expected: "স্টকে আসছে ~20 Dec",
    discontinued: "এই মডেলের উৎপাদন বন্ধ — আর স্টকে আসবে না",
    noPhoto: "ছবি শিগগিরই আসছে",
    callForPrice: "দাম জানতে কল করুন",
    callNow: "কল করুন",
    discount: "8% ছাড়",
    previous: "আগের দাম",
    add: "কার্টে যোগ করুন",
    notify: "স্টকে এলে জানান",
    compare: "তুলনা করুন",
    wishlist: "উইশলিস্ট",
    cash: "ক্যাশ / অনলাইন মূল্য",
    card: "নিয়মিত মূল্য",
  },
} satisfies Record<string, { stock: Record<StockState, string> } & Record<string, unknown>>;

/** Neutral image stand-in (stories ship no product photos). */
const Placeholder = () => (
  <div className="flex size-full items-center justify-center bg-surface-page text-fg-muted">
    <IconCamera size={24} />
  </div>
);

/** Missing-photo placeholder matching the storefront's NoPhoto caption. */
const NoPhotoPlaceholder = ({ label }: { label: string }) => (
  <span className="flex size-full flex-col items-center justify-center gap-2 bg-surface-page text-fg-muted">
    <IconCamera size={24} />
    <span className="text-caption">{label}</span>
  </span>
);

const LONG_BN_TITLE =
  "হিকভিশন ডিএস-২সিই৭০ডিএফ০টি-এলএমএফএস ২ মেগাপিক্সেল স্মার্ট হাইব্রিড লাইট কালারভু অডিও টারেট ক্যামেরা";
const LONG_EN_TITLE =
  "Hikvision DS-2CE70DF0T-LMFS 2MP Smart Hybrid Light ColorVu Audio Fixed Turret Camera with Built-in Mic";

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

type LocaleStrings = (typeof text)["en"];

const secondaryActions = (t: LocaleStrings) => (
  <>
    <IconButton label={t.compare} icon={<IconCompare size={18} />} className="max-md:hidden" />
    <IconButton label={t.wishlist} icon={<IconHeart size={18} />} className="max-md:hidden" />
  </>
);

const singleCardWrap = "max-w-72";
const responsiveGrid =
  "grid max-w-page grid-cols-2 gap-2.5 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5";

function StockStateCards({ locale }: { locale: unknown }) {
  const t = locale === "bn" ? text.bn : text.en;
  return (
    <div className={responsiveGrid}>
      {/* 1. In stock (4+) */}
      <ProductCard
        href="#"
        title={cards[0]!.title}
        image={<Placeholder />}
        specs={cards[0]!.specs}
        price={2850}
        stock="in_stock"
        stockLabel={t.stock.in_stock}
        action={<Button block>{t.add}</Button>}
        secondaryActions={secondaryActions(t)}
      />
      {/* 2. Low stock (1–3) */}
      <ProductCard
        href="#"
        title={cards[1]!.title}
        image={<Placeholder />}
        specs={cards[1]!.specs}
        price={3600}
        stock="low_stock"
        stockLabel={t.stock.low_stock}
        action={<Button block>{t.add}</Button>}
        secondaryActions={secondaryActions(t)}
      />
      {/* 3. Expected (PO): StockState has 3 launch values (no "expected" token at launch). */}
      <ProductCard
        href="#"
        title={cards[1]!.title}
        image={<Placeholder />}
        specs={cards[1]!.specs}
        price={3600}
        stock="out_of_stock"
        stockLabel={t.expected}
        action={
          <Button variant="secondary" block>
            {t.notify}
          </Button>
        }
        secondaryActions={secondaryActions(t)}
      />
      {/* 4. Out of stock: muted photo & price, no discount signals, Notify me */}
      <ProductCard
        href="#"
        title={cards[2]!.title}
        image={<Placeholder />}
        specs={cards[2]!.specs}
        price={1550}
        compareAt={1700}
        compareAtLabel={t.previous}
        discountLabel={t.discount}
        stock="out_of_stock"
        stockLabel={t.stock.out_of_stock}
        action={
          <Button variant="secondary" block>
            {t.notify}
          </Button>
        }
        secondaryActions={secondaryActions(t)}
      />
      {/* 5. Discontinued: out of stock, not restocked, no Notify me button */}
      <ProductCard
        href="#"
        title={cards[2]!.title}
        image={<Placeholder />}
        specs={cards[2]!.specs}
        price={1550}
        stock="out_of_stock"
        stockLabel={t.discontinued}
        secondaryActions={secondaryActions(t)}
      />
      {/* Call for price: no amount, no discount signals */}
      <ProductCard
        href="#"
        title={cards[0]!.title}
        image={<Placeholder />}
        specs={cards[0]!.specs}
        price={null}
        priceOnRequestLabel={t.callForPrice}
        stock="in_stock"
        stockLabel={t.stock.in_stock}
        action={
          <Button variant="secondary" block icon={<IconPhone size={16} />}>
            {t.callNow}
          </Button>
        }
        secondaryActions={secondaryActions(t)}
      />
      {/* Sale price: struck-through regular price + discount badge */}
      <ProductCard
        href="#"
        title={cards[0]!.title}
        image={<Placeholder />}
        specs={cards[0]!.specs}
        price={2850}
        compareAt={3100}
        compareAtLabel={t.previous}
        discountLabel={t.discount}
        stock="in_stock"
        stockLabel={t.stock.in_stock}
        action={<Button block>{t.add}</Button>}
        secondaryActions={secondaryActions(t)}
      />
    </div>
  );
}

/** All five stock states from S-01 (235:9416) plus Call for price and Sale price. Toggle EN/বাংলা & light/dark in the toolbar. */
export const ProductCardStockStates: Story = {
  name: "Product cards · all 5 stock states (S-01)",
  render: (_, { globals }) => <StockStateCards locale={globals.locale} />,
};

/** Same S-01 stock states set to বাংলা with Latin-digit prices. */
export const ProductCardStockStatesBangla: Story = {
  name: "Product cards · all 5 stock states (বাংলা)",
  globals: { locale: "bn" },
  render: () => <StockStateCards locale="bn" />,
};

/** 1. In stock (4+). */
export const CardInStock: Story = {
  name: "Product card · 1 In stock",
  render: (_, { globals }) => {
    const t = globals.locale === "bn" ? text.bn : text.en;
    return (
      <div className={singleCardWrap}>
        <ProductCard
          href="#"
          title={cards[0]!.title}
          image={<Placeholder />}
          specs={cards[0]!.specs}
          price={2850}
          stock="in_stock"
          stockLabel={t.stock.in_stock}
          action={<Button block>{t.add}</Button>}
          secondaryActions={secondaryActions(t)}
        />
      </div>
    );
  },
};

/** 2. Low stock (1–3, "Only 2 left"). */
export const CardLowStock: Story = {
  name: "Product card · 2 Low stock",
  render: (_, { globals }) => {
    const t = globals.locale === "bn" ? text.bn : text.en;
    return (
      <div className={singleCardWrap}>
        <ProductCard
          href="#"
          title={cards[1]!.title}
          image={<Placeholder />}
          specs={cards[1]!.specs}
          price={3600}
          stock="low_stock"
          stockLabel={t.stock.low_stock}
          action={<Button block>{t.add}</Button>}
          secondaryActions={secondaryActions(t)}
        />
      </div>
    );
  },
};

/** 3. Expected (on a purchase order; rendered via out_of_stock as StockState has 3 launch values). */
export const CardExpected: Story = {
  name: "Product card · 3 Expected (PO)",
  render: (_, { globals }) => {
    const t = globals.locale === "bn" ? text.bn : text.en;
    return (
      <div className={singleCardWrap}>
        <ProductCard
          href="#"
          title={cards[1]!.title}
          image={<Placeholder />}
          specs={cards[1]!.specs}
          price={3600}
          stock="out_of_stock"
          stockLabel={t.expected}
          action={
            <Button variant="secondary" block>
              {t.notify}
            </Button>
          }
          secondaryActions={secondaryActions(t)}
        />
      </div>
    );
  },
};

/** 4. Out of stock: muted photo & price, no discount signals, Notify me. */
export const CardOutOfStock: Story = {
  name: "Product card · 4 Out of stock",
  render: (_, { globals }) => {
    const t = globals.locale === "bn" ? text.bn : text.en;
    return (
      <div className={singleCardWrap}>
        <ProductCard
          href="#"
          title={cards[2]!.title}
          image={<Placeholder />}
          specs={cards[2]!.specs}
          price={1550}
          compareAt={1700}
          compareAtLabel={t.previous}
          discountLabel={t.discount}
          stock="out_of_stock"
          stockLabel={t.stock.out_of_stock}
          action={
            <Button variant="secondary" block>
              {t.notify}
            </Button>
          }
          secondaryActions={secondaryActions(t)}
        />
      </div>
    );
  },
};

/** 5. Discontinued: will not be restocked, no Add to Cart or Notify me button. */
export const CardDiscontinued: Story = {
  name: "Product card · 5 Discontinued",
  render: (_, { globals }) => {
    const t = globals.locale === "bn" ? text.bn : text.en;
    return (
      <div className={singleCardWrap}>
        <ProductCard
          href="#"
          title={cards[2]!.title}
          image={<Placeholder />}
          specs={cards[2]!.specs}
          price={1550}
          stock="out_of_stock"
          stockLabel={t.discontinued}
          secondaryActions={secondaryActions(t)}
        />
      </div>
    );
  },
};

/** Call for price: no numeric price and no discount signals. */
export const CardCallForPrice: Story = {
  name: "Product card · Call for price",
  render: (_, { globals }) => {
    const t = globals.locale === "bn" ? text.bn : text.en;
    return (
      <div className={singleCardWrap}>
        <ProductCard
          href="#"
          title={cards[0]!.title}
          image={<Placeholder />}
          specs={cards[0]!.specs}
          price={null}
          priceOnRequestLabel={t.callForPrice}
          stock="in_stock"
          stockLabel={t.stock.in_stock}
          action={
            <Button variant="secondary" block icon={<IconPhone size={16} />}>
              {t.callNow}
            </Button>
          }
          secondaryActions={secondaryActions(t)}
        />
      </div>
    );
  },
};

/** Sale price: real struck-through regular price and discount badge. */
export const CardSalePrice: Story = {
  name: "Product card · Sale price",
  render: (_, { globals }) => {
    const t = globals.locale === "bn" ? text.bn : text.en;
    return (
      <div className={singleCardWrap}>
        <ProductCard
          href="#"
          title={cards[0]!.title}
          image={<Placeholder />}
          specs={cards[0]!.specs}
          price={2850}
          compareAt={3100}
          compareAtLabel={t.previous}
          discountLabel={t.discount}
          stock="in_stock"
          stockLabel={t.stock.in_stock}
          action={<Button block>{t.add}</Button>}
          secondaryActions={secondaryActions(t)}
        />
      </div>
    );
  },
};

function MissingPhotoAndLongTitlesGrid({ locale }: { locale: unknown }) {
  const t = locale === "bn" ? text.bn : text.en;
  return (
    <div className={responsiveGrid} data-testid="edge-case-grid">
      {/* Baseline with photo + normal title for row-alignment comparison */}
      <ProductCard
        href="#"
        title={cards[0]!.title}
        image={<Placeholder />}
        specs={cards[0]!.specs}
        price={2850}
        stock="in_stock"
        stockLabel={t.stock.in_stock}
        action={<Button block>{t.add}</Button>}
        secondaryActions={secondaryActions(t)}
      />
      {/* No photo: placeholder keeps the same square height */}
      <ProductCard
        href="#"
        title={cards[1]!.title}
        image={<NoPhotoPlaceholder label={t.noPhoto} />}
        specs={cards[1]!.specs}
        price={3600}
        stock="in_stock"
        stockLabel={t.stock.in_stock}
        action={<Button block>{t.add}</Button>}
        secondaryActions={secondaryActions(t)}
      />
      {/* Long Bangla title with photo */}
      <ProductCard
        href="#"
        title={LONG_BN_TITLE}
        image={<Placeholder />}
        specs={cards[0]!.specs}
        price={2450}
        compareAt={2700}
        compareAtLabel={t.previous}
        discountLabel={t.discount}
        stock="low_stock"
        stockLabel={t.stock.low_stock}
        action={<Button block>{t.add}</Button>}
        secondaryActions={secondaryActions(t)}
      />
      {/* Long English title with photo */}
      <ProductCard
        href="#"
        title={LONG_EN_TITLE}
        image={<Placeholder />}
        specs={cards[0]!.specs}
        price={2450}
        stock="in_stock"
        stockLabel={t.stock.in_stock}
        action={<Button block>{t.add}</Button>}
        secondaryActions={secondaryActions(t)}
      />
      {/* Long Bangla title AND no photo */}
      <ProductCard
        href="#"
        title={LONG_BN_TITLE}
        image={<NoPhotoPlaceholder label={t.noPhoto} />}
        specs={cards[2]!.specs}
        price={1550}
        stock="out_of_stock"
        stockLabel={t.stock.out_of_stock}
        action={
          <Button variant="secondary" block>
            {t.notify}
          </Button>
        }
        secondaryActions={secondaryActions(t)}
      />
    </div>
  );
}

/** Missing photo placeholder, long Bangla title, long English title, and both combined (row alignment check). */
export const CardMissingPhotoAndLongTitles: Story = {
  name: "Product cards · missing photo & long titles",
  render: (_, { globals }) => <MissingPhotoAndLongTitlesGrid locale={globals.locale} />,
};

/** Missing photo & long titles in বাংলা (Hind Siliguri + Latin digits). */
export const CardMissingPhotoAndLongTitlesBangla: Story = {
  name: "Product cards · missing photo & long titles (বাংলা)",
  globals: { locale: "bn" },
  render: () => <MissingPhotoAndLongTitlesGrid locale="bn" />,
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
