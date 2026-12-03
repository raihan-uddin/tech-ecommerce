import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { Alert, Skeleton, EmptyState } from "../feedback.tsx";
import { ToastProvider, useToast } from "../Toast.tsx";
import { Tooltip } from "../Tooltip.tsx";
import { Modal, Drawer } from "../overlays.tsx";
import { Button, ButtonLink } from "../Button.tsx";
import { Input } from "../forms.tsx";
import { IconCart } from "../icons/generated.tsx";

const meta: Meta = { title: "Feedback & overlays" };
export default meta;
type Story = StoryObj;

const t = {
  en: {
    close: "Close",
    returning: "Returning customer? Log in for faster checkout.",
    login: "Log in",
    saved: "Address saved",
    failed: "Payment could not be confirmed. Try again.",
    lowStock: "Only 2 left in stock",
    info: "Delivery inside Dhaka in 1–2 days",
    emptyTitle: "Your cart is empty",
    emptyText: "Browse CCTV cameras, NVRs and accessories.",
    shop: "Continue shopping",
    modalTitle: "Request this product",
    phone: "Mobile number",
    send: "Send request",
    cancel: "Cancel",
    cart: "Your cart (2)",
    checkout: "Checkout",
    toastRegion: "Notifications",
    dismiss: "Dismiss",
    added: "Added to cart",
    emi: "EMI available on cards from 3 banks",
  },
  bn: {
    close: "বন্ধ করুন",
    returning: "আগে কিনেছেন? দ্রুত চেকআউটের জন্য লগইন করুন।",
    login: "লগইন",
    saved: "ঠিকানা সংরক্ষিত হয়েছে",
    failed: "পেমেন্ট নিশ্চিত হয়নি। আবার চেষ্টা করুন।",
    lowStock: "মাত্র ২টি বাকি",
    info: "ঢাকার ভেতরে ১–২ দিনে ডেলিভারি",
    emptyTitle: "আপনার কার্ট খালি",
    emptyText: "সিসিটিভি ক্যামেরা, এনভিআর ও এক্সেসরিজ দেখুন।",
    shop: "কেনাকাটা চালিয়ে যান",
    modalTitle: "পণ্যটির অনুরোধ করুন",
    phone: "মোবাইল নম্বর",
    send: "অনুরোধ পাঠান",
    cancel: "বাতিল",
    cart: "আপনার কার্ট (২)",
    checkout: "চেকআউট",
    toastRegion: "বিজ্ঞপ্তি",
    dismiss: "বন্ধ করুন",
    added: "কার্টে যোগ হয়েছে",
    emi: "৩টি ব্যাংকের কার্ডে কিস্তি সুবিধা",
  },
};
type T = (typeof t)["en"];
const pick = (locale: unknown): T => (locale === "bn" ? t.bn : t.en);

export const Alerts: Story = {
  render: (_, { globals }) => {
    const s = pick(globals.locale);
    return (
      <div className="grid max-w-160 gap-3">
        <Alert
          variant="info"
          action={
            <a className="font-semibold text-brand-primary-text" href="#">
              {s.login}
            </a>
          }
        >
          {s.returning}
        </Alert>
        <Alert variant="success">{s.saved}</Alert>
        <Alert variant="error">{s.failed}</Alert>
        <Alert variant="warning">{s.lowStock}</Alert>
        <Alert variant="info">{s.info}</Alert>
      </div>
    );
  },
};

function ToastDemo({ s }: { s: T }) {
  const toast = useToast();
  return (
    <div className="flex gap-2">
      <Button onClick={() => toast({ variant: "success", message: s.added })}>{s.added}</Button>
      <Button variant="secondary" onClick={() => toast({ variant: "error", message: s.failed })}>
        {s.failed}
      </Button>
    </div>
  );
}

export const Toasts: Story = {
  render: (_, { globals }) => {
    const s = pick(globals.locale);
    return (
      <ToastProvider regionLabel={s.toastRegion} closeLabel={s.dismiss}>
        <ToastDemo s={s} />
      </ToastProvider>
    );
  },
};

function ModalDemo({ s }: { s: T }) {
  const [modal, setModal] = useState(false);
  const [drawer, setDrawer] = useState(false);
  return (
    <div className="flex gap-2">
      <Button onClick={() => setModal(true)}>{s.modalTitle}</Button>
      <Button variant="secondary" onClick={() => setDrawer(true)}>
        {s.cart}
      </Button>
      <Modal
        open={modal}
        onClose={() => setModal(false)}
        title={s.modalTitle}
        closeLabel={s.close}
        footer={
          <>
            <Button variant="secondary" onClick={() => setModal(false)}>
              {s.cancel}
            </Button>
            <Button>{s.send}</Button>
          </>
        }
      >
        <Input label={s.phone} prefix="+880" />
      </Modal>
      <Drawer
        open={drawer}
        onClose={() => setDrawer(false)}
        title={s.cart}
        closeLabel={s.close}
        footer={
          <Button variant="accent" block>
            {s.checkout}
          </Button>
        }
      >
        <p className="text-body text-fg-secondary">…</p>
      </Drawer>
    </div>
  );
}

export const ModalAndDrawer: Story = {
  render: (_, { globals }) => <ModalDemo s={pick(globals.locale)} />,
};

export const TooltipStory: Story = {
  name: "Tooltip",
  render: (_, { globals }) => {
    const s = pick(globals.locale);
    return (
      <div className="pt-16">
        <Tooltip content={s.emi}>
          {(p) => (
            <Button variant="ghost" {...p}>
              EMI
            </Button>
          )}
        </Tooltip>
      </div>
    );
  },
};

export const SkeletonAndEmpty: Story = {
  render: (_, { globals }) => {
    const s = pick(globals.locale);
    return (
      <div className="grid gap-6">
        <div className="grid max-w-80 gap-2">
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-10 w-1/2" />
        </div>
        <EmptyState
          icon={<IconCart size={24} />}
          title={s.emptyTitle}
          description={s.emptyText}
          action={<ButtonLink href="#">{s.shop}</ButtonLink>}
        />
      </div>
    );
  },
};
