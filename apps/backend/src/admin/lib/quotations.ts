import type { Text } from "./i18n";

// Quotations on the Demand board (issue 1786): GET /admin/quotations.

export type QuotationStatus = "quoted" | "accepted" | "cancelled" | "expired";

export type QuotationLink = {
  url: string;
  ends_at: string | null;
  ended: boolean;
  /** Null: this quotation's own link. A number: an older link, shared with that many others. */
  other_quotations: number | null;
};

export type Quotation = {
  id: string;
  number: string;
  title: string;
  status: QuotationStatus;
  total: number;
  quoted_at: string;
  expires_at: string;
  customer: {
    first_name: string | null;
    last_name: string | null;
    email: string | null;
    phone: string | null;
    company_name: string | null;
  } | null;
  share_link: QuotationLink | null;
  can_share: boolean;
};

export const QUOTATION_STATUS: Record<
  QuotationStatus,
  { label: Text; color: "blue" | "green" | "grey" | "orange" }
> = {
  quoted: { label: { en: "Open", bn: "চলমান" }, color: "blue" },
  accepted: { label: { en: "Accepted", bn: "গৃহীত" }, color: "green" },
  expired: { label: { en: "Expired", bn: "মেয়াদ শেষ" }, color: "orange" },
  cancelled: { label: { en: "Cancelled", bn: "বাতিল" }, color: "grey" },
};

/** What the staff member is told before a link is withdrawn. */
export function withdrawWarning({
  other_quotations: n,
}: Pick<QuotationLink, "other_quotations">): Text {
  const own = {
    en: "The link stops working at once and never works again. The QR code on every PDF of this quotation made so far stops working too. The quotation itself stays as it is, also in the customer's account. You can make a new link later, but it is a different one.",
    bn: "লিংকটি এখনই বন্ধ হয়ে যাবে এবং আর কখনো চালু হবে না। এই কোটেশনের এ পর্যন্ত তৈরি সব PDF-এর QR কোডও আর কাজ করবে না। কোটেশনটি গ্রাহকের অ্যাকাউন্টসহ যেমন আছে তেমনই থাকবে। পরে নতুন লিংক তৈরি করা যাবে, তবে সেটি আলাদা লিংক হবে।",
  };
  if (n === null) return own;
  const older =
    n > 0
      ? {
          en: `This is an older link that other quotations use too. It also stops working for ${n === 1 ? "1 other quotation and its PDFs" : `${n} other quotations and their PDFs`}, and for shoppers who shared the same package.`,
          bn: `এটি পুরোনো লিংক, অন্য কোটেশনেও এটিই আছে। আরও ${n}টি কোটেশন ও সেগুলোর PDF-এর জন্য এবং একই প্যাকেজ শেয়ার করা গ্রাহকদের জন্যও লিংকটি বন্ধ হয়ে যাবে।`,
        }
      : {
          en: "This is an older link. Shoppers who shared the same package may have the same link; it stops working for them too.",
          bn: "এটি পুরোনো লিংক। একই প্যাকেজ শেয়ার করা গ্রাহকদেরও এই লিংক থাকতে পারে; তাঁদের জন্যও এটি বন্ধ হয়ে যাবে।",
        };
  return { en: `${own.en} ${older.en}`, bn: `${own.bn} ${older.bn}` };
}

/** Asked before a new end period is saved that ends `n` links at once. */
export function endNowQuestion(n: number): { title: Text; description: Text } {
  return {
    title: {
      en: `End ${n} ${n === 1 ? "link" : "links"} now?`,
      bn: `এখনই ${n}টি লিংক বন্ধ করবেন?`,
    },
    description: {
      en:
        n === 1
          ? "1 quotation link stops working as soon as you save, because its time is already over. The QR codes on its PDFs stop working too. The quotation itself stays as it is."
          : `${n} quotation links stop working as soon as you save, because their time is already over. The QR codes on their PDFs stop working too. The quotations themselves stay as they are.`,
      bn: `সেভ করার সাথে সাথে ${n}টি কোটেশনের লিংক বন্ধ হয়ে যাবে, কারণ সেগুলোর সময় আগেই পার হয়ে গেছে। সেগুলোর PDF-এর QR কোডও আর কাজ করবে না। কোটেশনগুলো যেমন আছে তেমনই থাকবে।`,
    },
  };
}
