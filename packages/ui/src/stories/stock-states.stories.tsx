import type { Meta, StoryObj } from "@storybook/react-vite";
import { Alert, Skeleton } from "../feedback.tsx";
import { ToastProvider, useToast } from "../Toast.tsx";
import { Button } from "../Button.tsx";
import { Input } from "../forms.tsx";
import { PhoneInput } from "../checkout.tsx";
import { IconCheck, IconPackage } from "../icons/generated.tsx";

/**
 * The 7 stock interaction states of Figma S-06 (243:13627), built from the shared primitives so
 * they follow every theme, light/dark and EN/বাংলা from the toolbar. The storefront forms add
 * server actions on top of the same pieces.
 */
const meta: Meta = { title: "Stock states (S-06)", parameters: { layout: "padded" } };
export default meta;
type Story = StoryObj;

const t = {
  en: {
    region: "Notifications",
    dismiss: "Dismiss",
    added: "Added to cart",
    removed: "Removed from cart",
    undo: "Undo",
    notifyTitle: "Get an email when it's back",
    email: "Email",
    phoneOptional: "Mobile number (optional)",
    notifySubmit: "Notify me",
    notifyHelp: "No account needed. We only use this for the stock alert.",
    sentTitle: "Request received",
    sentText: "We'll call 01712345678 to confirm the price and date.",
    keepShopping: "Keep shopping",
    errorRequired: "This field is required",
    errorEmail: "Enter a valid email address",
    errorPhone: "Enter a valid mobile number (01XXXXXXXXX)",
    name: "Your name",
    phone: "Mobile number",
    send: "Send request",
    builderTitle: "No compatible part in stock",
    builderText:
      "Nothing in stock fits this build yet. Pick another model or ask us to source one.",
    builderAction: "Ask us to source it",
    loading: "Finding similar products in stock",
    similarTitle: "No similar product in stock right now",
    similarText: "Request this product and we'll call you with options.",
    request: "Request this product",
  },
  bn: {
    region: "বিজ্ঞপ্তি",
    dismiss: "বন্ধ করুন",
    added: "কার্টে যোগ হয়েছে",
    removed: "কার্ট থেকে সরানো হয়েছে",
    undo: "ফিরিয়ে আনুন",
    notifyTitle: "স্টকে এলে ইমেইলে জানুন",
    email: "ইমেইল",
    phoneOptional: "মোবাইল নম্বর (ঐচ্ছিক)",
    notifySubmit: "জানান",
    notifyHelp: "অ্যাকাউন্ট লাগবে না। এই তথ্য শুধু স্টকের খবর দিতে ব্যবহার করা হবে।",
    sentTitle: "অনুরোধ পাওয়া গেছে",
    sentText: "দাম ও তারিখ নিশ্চিত করতে আমরা 01712345678 নম্বরে কল করব।",
    keepShopping: "কেনাকাটা চালিয়ে যান",
    errorRequired: "এই ঘরটি পূরণ করুন",
    errorEmail: "সঠিক ইমেইল ঠিকানা দিন",
    errorPhone: "সঠিক মোবাইল নম্বর দিন (01XXXXXXXXX)",
    name: "আপনার নাম",
    phone: "মোবাইল নম্বর",
    send: "অনুরোধ পাঠান",
    builderTitle: "স্টকে কোনো সামঞ্জস্যপূর্ণ পার্টস নেই",
    builderText:
      "এই বিল্ডের সাথে মানানসই কিছু এখন স্টকে নেই। অন্য মডেল বাছুন অথবা আমাদের জোগাড় করতে বলুন।",
    builderAction: "আমাদের জোগাড় করতে বলুন",
    loading: "স্টকে থাকা একই ধরনের পণ্য খোঁজা হচ্ছে",
    similarTitle: "এই মুহূর্তে একই ধরনের কোনো পণ্য স্টকে নেই",
    similarText: "পণ্যটির জন্য অনুরোধ করুন, আমরা বিকল্প জানিয়ে আপনাকে কল করব।",
    request: "পণ্যটির জন্য অনুরোধ করুন",
  },
};
type T = (typeof t)["en"];
const pick = (locale: unknown): T => (locale === "bn" ? t.bn : t.en);

function UndoDemo({ s }: { s: T }) {
  const toast = useToast();
  return (
    <Button
      onClick={() =>
        toast({
          variant: "success",
          tone: "dark",
          message: s.removed,
          action: (dismiss) => (
            <Button variant="ghost" onClick={dismiss}>
              {s.undo}
            </Button>
          ),
        })
      }
    >
      {s.removed}
    </Button>
  );
}

/** 1. Toast with Undo: stays until closed because it has an action (WCAG 2.2.1); announced politely. */
export const ToastWithUndo: Story = {
  name: "1 · Toast with undo",
  render: (_, { globals }) => {
    const s = pick(globals.locale);
    return (
      <ToastProvider regionLabel={s.region} closeLabel={s.dismiss}>
        <UndoDemo s={s} />
      </ToastProvider>
    );
  },
};

function NotifyForm({ s, invalid = false }: { s: T; invalid?: boolean }) {
  return (
    <form
      noValidate
      onSubmit={(e) => e.preventDefault()}
      aria-label={s.notifyTitle}
      className="flex max-w-96 flex-col gap-3"
    >
      <p className="text-body font-semibold text-fg-primary">{s.notifyTitle}</p>
      <Input
        name="email"
        type="email"
        required
        label={s.email}
        defaultValue={invalid ? "rahim@" : ""}
        error={invalid ? s.errorEmail : undefined}
      />
      <PhoneInput
        name="phone"
        label={s.phoneOptional}
        defaultValue={invalid ? "0171" : ""}
        error={invalid ? s.errorPhone : undefined}
      />
      <Button type="submit" block>
        {s.notifySubmit}
      </Button>
      <p className="text-caption text-fg-muted">{s.notifyHelp}</p>
    </form>
  );
}

/** 2. Signed-out Notify me: email required, mobile optional. */
export const SignedOutNotify: Story = {
  name: "2 · Signed-out notify form",
  render: (_, { globals }) => <NotifyForm s={pick(globals.locale)} />,
};

/** 3. Request sent. */
export const RequestSent: Story = {
  name: "3 · Request sent",
  render: (_, { globals }) => {
    const s = pick(globals.locale);
    return (
      <div role="status" className="flex max-w-96 flex-col items-center gap-2.5 py-4 text-center">
        <span className="inline-flex size-12 items-center justify-center rounded-full bg-status-success-soft text-status-success-text">
          <IconCheck size={24} />
        </span>
        <p className="text-h3 font-bold text-fg-primary">{s.sentTitle}</p>
        <p className="text-body text-fg-secondary">{s.sentText}</p>
        <Button variant="secondary" size="cta">
          {s.keepShopping}
        </Button>
      </div>
    );
  },
};

/** 4. Form validation: field errors under the fields, linked with aria-describedby by the inputs. */
export const FormValidation: Story = {
  name: "4 · Form validation",
  render: (_, { globals }) => {
    const s = pick(globals.locale);
    return (
      <div className="flex max-w-96 flex-col gap-4">
        <NotifyForm s={s} invalid />
        <Input name="name" required label={s.name} error={s.errorRequired} />
      </div>
    );
  },
};

/** 5. Builder: no compatible part in stock. */
export const BuilderNoCompatible: Story = {
  name: "5 · Builder, no compatible part",
  render: (_, { globals }) => {
    const s = pick(globals.locale);
    return (
      <div className="flex max-w-160 flex-col gap-3">
        <Alert variant="warning" title={s.builderTitle} live>
          {s.builderText}
        </Alert>
        <div>
          <Button variant="secondary">{s.builderAction}</Button>
        </div>
      </div>
    );
  },
};

/** 6. Loading recommendations: decorative skeletons plus one polite status for screen readers. */
export const LoadingRecommendations: Story = {
  name: "6 · Loading recommendations",
  render: (_, { globals }) => {
    const s = pick(globals.locale);
    return (
      <div aria-busy="true" className="grid max-w-160 gap-3">
        <p role="status" className="sr-only">
          {s.loading}
        </p>
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="flex items-center gap-3 rounded-xl border border-line-default p-3"
          >
            <Skeleton className="size-13 shrink-0" />
            <div className="grid flex-1 gap-2">
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-3 w-1/3" />
            </div>
            <Skeleton className="h-11 w-16.5" />
          </div>
        ))}
      </div>
    );
  },
};

function NothingSimilarDemo({ s, withRequest }: { s: T; withRequest: boolean }) {
  return (
    <div className="flex max-w-96 flex-col items-center gap-2 rounded-xl border border-line-default bg-surface-card p-5 text-center">
      <IconPackage size={24} className="text-fg-muted" />
      <p className="text-body font-semibold text-fg-primary">{s.similarTitle}</p>
      {withRequest ? (
        <>
          <p className="text-body text-fg-secondary">{s.similarText}</p>
          <Button variant="secondary">{s.request}</Button>
        </>
      ) : null}
    </div>
  );
}

/** 7. Nothing similar in stock, with and without the request offer (the shop can turn requests off). */
export const NothingSimilar: Story = {
  name: "7 · Nothing similar in stock",
  render: (_, { globals }) => {
    const s = pick(globals.locale);
    return (
      <div className="flex flex-wrap gap-4">
        <NothingSimilarDemo s={s} withRequest />
        <NothingSimilarDemo s={s} withRequest={false} />
      </div>
    );
  },
};
