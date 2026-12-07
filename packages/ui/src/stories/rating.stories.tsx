import type { Meta, StoryObj } from "@storybook/react-vite";
import { Rating, type RatingSize } from "../Rating.tsx";

const meta: Meta = { title: "Rating" };
export default meta;
type Story = StoryObj;

/** The app owns every string; stories pass EN or বাংলা explicitly. Digits stay Latin. */
const text = {
  en: {
    rated: (v: number) => `Rated ${v} out of 5`,
    ratedCount: (v: number, n: number) => `Rated ${v} out of 5, ${n} reviews`,
  },
  bn: {
    rated: (v: number) => `5-এর মধ্যে ${v} রেটিং`,
    ratedCount: (v: number, n: number) => `5-এর মধ্যে ${v} রেটিং, ${n}টি রিভিউ`,
  },
};
const strings = (locale: unknown) => (locale === "bn" ? text.bn : text.en);

const steps = [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5];
const sizes: RatingSize[] = ["sm", "md", "lg"];

/** Read-only display, 0 to 5 in half steps. */
export const Values: Story = {
  render: (_, { globals }) => {
    const t = strings(globals.locale);
    return (
      <div className="grid gap-2">
        {steps.map((v) => (
          <Rating key={v} value={v} label={t.rated(v)} />
        ))}
      </div>
    );
  },
};

/** sm (cards), md (default), lg (product page). */
export const Sizes: Story = {
  render: (_, { globals }) => {
    const t = strings(globals.locale);
    return (
      <div className="grid gap-3">
        {sizes.map((size) => (
          <Rating key={size} size={size} value={4.5} count={12} label={t.ratedCount(4.5, 12)} />
        ))}
      </div>
    );
  },
};

/** The number next to the stars. */
export const WithValue: Story = {
  render: (_, { globals }) => (
    <Rating value={4.5} showValue label={strings(globals.locale).rated(4.5)} />
  ),
};

/** Review count, BD grouping for large counts. */
export const WithCount: Story = {
  render: (_, { globals }) => {
    const t = strings(globals.locale);
    return (
      <div className="grid gap-2">
        <Rating value={4} count={12} label={t.ratedCount(4, 12)} />
        <Rating value={3.5} count={125000} label={t.ratedCount(3.5, 125000)} />
      </div>
    );
  },
};

/** Number and count together, on the page and on a card surface. */
export const WithValueAndCount: Story = {
  render: (_, { globals }) => {
    const t = strings(globals.locale);
    return (
      <div className="grid gap-3">
        <Rating value={4.3} showValue count={12} label={t.ratedCount(4.3, 12)} />
        <div className="rounded-card bg-surface-card p-4">
          <Rating value={4.3} showValue count={12} label={t.ratedCount(4.3, 12)} />
        </div>
      </div>
    );
  },
};
