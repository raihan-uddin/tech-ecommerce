import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button, ButtonLink, IconButton, type ButtonVariant } from "../Button.tsx";
import { Input, Select, Checkbox, Radio, Toggle } from "../forms.tsx";
import { QuantityStepper } from "../QuantityStepper.tsx";
import { Badge } from "../Badge.tsx";
import * as Icons from "../icons/generated.tsx";

const meta: Meta = { title: "Basics" };
export default meta;
type Story = StoryObj;

const variants: ButtonVariant[] = ["primary", "accent", "secondary", "ghost"];

/** Figma Button 2:234: Variant × Size × State. Hover and pressed: use the pointer. */
export const Buttons: Story = {
  render: (_, { globals }) => {
    const bn = globals.locale === "bn";
    return (
      <div className="grid gap-4">
        {(["md", "lg"] as const).map((size) => (
          <div key={size} className="flex flex-wrap items-center gap-3">
            {variants.map((v) => (
              <Button key={v} variant={v} size={size}>
                {bn ? "কার্টে যোগ করুন" : v === "accent" ? "Buy Now" : "Add to Cart"}
              </Button>
            ))}
            <Button size={size} disabled>
              {bn ? "নিষ্ক্রিয়" : "Disabled"}
            </Button>
            <Button size={size} loading>
              {bn ? "লোড হচ্ছে" : "Loading"}
            </Button>
          </div>
        ))}
        <div className="flex flex-wrap items-center gap-3">
          <Button icon={<Icons.IconCart size={18} />}>
            {bn ? "কার্টে যোগ করুন" : "Add to Cart"}
          </Button>
          <ButtonLink href="#" variant="secondary">
            {bn ? "নতুন মডেল দেখুন" : "See newer model"}
          </ButtonLink>
          <IconButton
            label={bn ? "উইশলিস্টে যোগ করুন" : "Add to wishlist"}
            icon={<Icons.IconHeart size={18} />}
          />
          <IconButton label={bn ? "তুলনা করুন" : "Compare"} icon={<Icons.IconCompare size={18} />} />
        </div>
      </div>
    );
  },
};

export const FormControls: Story = {
  render: (_, { globals }) => {
    const bn = globals.locale === "bn";
    return (
      <div className="grid max-w-80 gap-5">
        <Input
          label={bn ? "মোবাইল নম্বর" : "Mobile number"}
          prefix="+880"
          placeholder="1XXXXXXXXX"
          helper={bn ? "১১ সংখ্যার নম্বর" : "11 digits"}
        />
        <Input
          label={bn ? "মোবাইল নম্বর" : "Mobile number"}
          defaultValue="01832"
          error={bn ? "সঠিক ১১ সংখ্যার মোবাইল নম্বর দিন" : "Enter a valid 11-digit mobile number"}
        />
        <Input label={bn ? "নাম" : "Name"} defaultValue="Rahim" disabled />
        <Select
          label={bn ? "সাজান" : "Sort by"}
          options={[
            { value: "popular", label: bn ? "জনপ্রিয়" : "Popular" },
            { value: "price-asc", label: bn ? "দাম: কম থেকে বেশি" : "Price: low to high" },
          ]}
        />
        <div className="grid gap-2">
          <Checkbox label={bn ? "শুধু স্টকে আছে" : "In stock only"} meta="(24)" defaultChecked />
          <Checkbox label="Hikvision" meta="(12)" />
          <Radio name="delivery" label={bn ? "হোম ডেলিভারি" : "Home delivery"} defaultChecked />
          <Radio name="delivery" label={bn ? "শোরুম থেকে নিন" : "Store pickup"} />
          <Toggle label={bn ? "ইমেইলে জানান" : "Email me"} defaultChecked />
        </div>
        <QuantityStepper
          label={bn ? "পরিমাণ" : "Quantity"}
          decreaseLabel={bn ? "পরিমাণ কমান" : "Decrease quantity"}
          increaseLabel={bn ? "পরিমাণ বাড়ান" : "Increase quantity"}
          max={5}
        />
      </div>
    );
  },
};

export const Badges: Story = {
  render: () => (
    <div className="flex gap-2">
      <Badge variant="discount">-12%</Badge>
      <Badge variant="new">New</Badge>
      <Badge variant="info">Info</Badge>
      <Badge variant="accent">Accent</Badge>
      <Badge variant="new" lang="bn">
        নতুন
      </Badge>
    </div>
  ),
};

/** All 71 icons from the Design System (2:34); they inherit the text colour. */
export const AllIcons: Story = {
  render: () => (
    <div className="grid grid-cols-6 gap-4 text-fg-primary md:grid-cols-10">
      {Icons.iconNames.map((n) => {
        const C = (Icons as unknown as Record<string, typeof Icons.IconSearch>)[
          `Icon${n.charAt(0).toUpperCase()}${n.slice(1)}`
        ]!;
        return (
          <figure key={n} className="flex flex-col items-center gap-1">
            <C />
            <figcaption className="text-caption text-fg-muted">{n}</figcaption>
          </figure>
        );
      })}
    </div>
  ),
};
