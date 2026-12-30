import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import {
  PaymentFailedCard,
  PaymentMethodGroup,
  PhoneInput,
  RadioCardGroup,
  OrderSummary,
} from "../checkout.tsx";
import { AddressFields } from "../AddressFields.tsx";
import { normalizeBdMobile } from "../phone.ts";
import { Button } from "../Button.tsx";
import { Checkbox } from "../forms.tsx";
import { IconBolt, IconHome, IconPackage, IconSmartphone, IconTruck } from "../icons/generated.tsx";

const meta: Meta = { title: "Checkout" };
export default meta;
type Story = StoryObj;

const t = {
  en: {
    phone: "Mobile number",
    phoneError: "Please enter a valid 11-digit mobile number",
    address: {
      division: "Division",
      district: "District",
      area: "Upazila / Thana",
      line: "Full address",
      choose: "Select",
      areaUse: (text: string) => `Use “${text}” as my area`,
      areaResults: (n: number) => `${n} areas found`,
      areaClear: "Clear upazila / thana",
    },
    linePh: "House 12, Road 4, Section 10",
    delivery: "Delivery method",
    home: "Standard home delivery",
    homeSub: "Inside Dhaka · 1–2 days",
    express: "Express delivery",
    expressSub: "Today by 9 PM (order before 3 PM)",
    pickup: "Store pickup",
    pickupSub: "Ready in 1 hour",
    free: "FREE",
    order: "Your order (4)",
    subtotal: "Subtotal",
    coupon: "Coupon WINTER500",
    deliveryLine: "Delivery",
    total: "Total payable",
    terms: "I agree to the Terms, Refund & Privacy policies",
    place: "Place order",
    edit: "Edit cart",
  },
  bn: {
    phone: "মোবাইল নম্বর",
    phoneError: "সঠিক ১১ সংখ্যার মোবাইল নম্বর দিন",
    address: {
      division: "বিভাগ",
      district: "জেলা",
      area: "উপজেলা / থানা",
      line: "পূর্ণ ঠিকানা",
      choose: "নির্বাচন করুন",
      areaUse: (text: string) => `“${text}” আমার এলাকা হিসেবে ব্যবহার করুন`,
      areaResults: (n: number) => `${n}টি এলাকা পাওয়া গেছে`,
      areaClear: "উপজেলা / থানা মুছুন",
    },
    linePh: "বাড়ি ১২, রোড ৪, সেকশন ১০",
    delivery: "ডেলিভারি পদ্ধতি",
    home: "সাধারণ হোম ডেলিভারি",
    homeSub: "ঢাকার ভেতরে · ১–২ দিন",
    express: "এক্সপ্রেস ডেলিভারি",
    expressSub: "আজ রাত ৯টার মধ্যে (৩টার আগে অর্ডার)",
    pickup: "শোরুম থেকে নিন",
    pickupSub: "১ ঘণ্টায় প্রস্তুত",
    free: "ফ্রি",
    order: "আপনার অর্ডার (৪)",
    subtotal: "সাবটোটাল",
    coupon: "কুপন WINTER500",
    deliveryLine: "ডেলিভারি",
    total: "মোট পরিশোধযোগ্য",
    terms: "আমি শর্তাবলি, রিফান্ড ও প্রাইভেসি নীতিতে সম্মত",
    place: "অর্ডার করুন",
    edit: "কার্ট এডিট",
  },
};
type T = (typeof t)["en"];
const pick = (l: unknown): T => (l === "bn" ? t.bn : t.en);

function PhoneDemo({ s }: { s: T }) {
  const [error, setError] = useState<string | undefined>();
  return (
    <PhoneInput
      label={s.phone}
      error={error}
      onBlur={(e) =>
        setError(e.target.value && !normalizeBdMobile(e.target.value) ? s.phoneError : undefined)
      }
    />
  );
}

export const ContactAndAddress: Story = {
  render: (_, { globals }) => {
    const s = pick(globals.locale);
    return (
      <div className="grid max-w-160 gap-4">
        <PhoneDemo s={s} />
        <AddressFields
          locale={globals.locale === "bn" ? "bn" : "en"}
          labels={s.address}
          linePlaceholder={s.linePh}
          areas={(d) =>
            d === "dhaka"
              ? [
                  { value: "mirpur", label: "Mirpur" },
                  { value: "uttara", label: "Uttara" },
                ]
              : undefined
          }
        />
      </div>
    );
  },
};

export const DeliveryMethod: Story = {
  render: (_, { globals }) => {
    const s = pick(globals.locale);
    const free = <span className="text-status-success-text">{s.free}</span>;
    return (
      <div className="max-w-160">
        <RadioCardGroup
          legend={s.delivery}
          name="delivery"
          defaultValue="home"
          options={[
            {
              value: "home",
              title: s.home,
              description: s.homeSub,
              meta: "৳60",
              icon: <IconTruck size={20} />,
            },
            {
              value: "express",
              title: s.express,
              description: s.expressSub,
              meta: "৳150",
              icon: <IconBolt size={20} />,
            },
            {
              value: "pickup",
              title: s.pickup,
              description: s.pickupSub,
              meta: free,
              icon: <IconHome size={20} />,
            },
          ]}
        />
      </div>
    );
  },
};

function PaymentDemo({ bn }: { bn: boolean }) {
  const [value, setValue] = useState("bkash");
  const group = { name: "payment", value, onChange: setValue };
  return (
    <fieldset className="flex max-w-180 flex-col gap-4">
      <legend className="sr-only">{bn ? "পেমেন্ট পদ্ধতি" : "Payment method"}</legend>
      <PaymentMethodGroup
        {...group}
        legend={bn ? "মোবাইল ওয়ালেট" : "Mobile wallets"}
        hint={bn ? "তাৎক্ষণিক পেমেন্ট" : "Instant payment"}
        options={[
          {
            value: "bkash",
            title: "bKash",
            description: bn ? "আপনার bKash অ্যাকাউন্ট থেকে" : "From your bKash account",
            icon: <IconSmartphone size={16} />,
          },
          { value: "nagad", title: "Nagad", icon: <IconSmartphone size={16} /> },
        ]}
      />
      <PaymentMethodGroup
        {...group}
        legend={bn ? "পরে পেমেন্ট" : "Pay later"}
        hint={bn ? "অনলাইনে পেমেন্ট লাগবে না" : "No online payment needed"}
        options={[
          {
            value: "cod",
            title: bn ? "ক্যাশ অন ডেলিভারি" : "Cash on Delivery",
            description: bn ? "পণ্য হাতে পেয়ে ক্যাশে পেমেন্ট" : "Pay cash when it arrives",
            icon: <IconPackage size={16} />,
          },
        ]}
      />
    </fieldset>
  );
}

export const PaymentMethods: Story = {
  render: (_, { globals }) => <PaymentDemo bn={globals.locale === "bn"} />,
};

/** F-19 252:45935. */
export const PaymentFailed: Story = {
  name: "Payment failed",
  render: (_, { globals }) => {
    const bn = globals.locale === "bn";
    return (
      <PaymentFailedCard
        title={bn ? "পেমেন্ট ব্যর্থ হয়েছে" : "Payment failed"}
        actions={
          <>
            <Button variant="accent" size="lg">
              {bn ? "আবার পেমেন্ট করুন" : "Retry Payment"}
            </Button>
            <Button variant="secondary" size="lg">
              {bn ? "পেমেন্ট পদ্ধতি পরিবর্তন করুন" : "Change Payment Method"}
            </Button>
          </>
        }
      >
        {bn
          ? "আপনার ৳3,260 পেমেন্টটি (বিকাশ) সম্পন্ন হয়নি অথবা বাতিল করা হয়েছে। আপনার কার্ট সংরক্ষিত আছে, কোনো অর্ডার করা হয়নি। আবার চেষ্টা করুন অথবা অন্য পেমেন্ট পদ্ধতি বেছে নিন।"
          : "Your payment of ৳3,260 (bKash) did not go through or was cancelled. Your cart is saved and no order was placed. Retry or choose another payment method."}
      </PaymentFailedCard>
    );
  },
};

export const OrderSummaryStory: Story = {
  name: "Order summary",
  render: (_, { globals }) => {
    const s = pick(globals.locale);
    return (
      <div className="max-w-90">
        <OrderSummary
          title={s.order}
          action={
            <a className="text-body font-semibold text-brand-primary-text" href="#">
              {s.edit}
            </a>
          }
          lines={[
            { label: s.subtotal, amount: 10170 },
            { label: s.coupon, amount: -500 },
            {
              label: s.deliveryLine,
              display: <span className="text-status-success-text">{s.free}</span>,
            },
          ]}
          totalLabel={s.total}
          total={9670}
        >
          <Checkbox label={s.terms} />
          <Button variant="accent" size="lg" block>
            {s.place}
          </Button>
        </OrderSummary>
      </div>
    );
  },
};
