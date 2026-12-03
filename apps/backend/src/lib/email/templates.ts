import { formatPrice } from "./format";
import type { EmailMessage } from "./brevo";

/**
 * Order email templates, EN + বাংলা (#487). Words follow docs/l10n/glossary.md §4; digits are
 * Latin and prices go through formatPrice. Plain HTML with no colours or fonts of our own, so
 * every client's emails look right and mail apps use their own Bangla-capable fonts.
 */

export type Locale = "en" | "bn";

export type OrderEmailData = {
  locale: Locale;
  store: { name: string; url: string };
  order: {
    id: string;
    display_id: number;
    email: string;
    customer_name: string | null;
    phone: string | null;
    fulfilment: "delivery" | "pickup";
    pickup_ready: boolean; // order.metadata.pickup_ready (#624)
    payment: "cod" | "showroom" | "other";
    items: { title: string; quantity: number; total: number }[];
    subtotal: number;
    shipping_total: number;
    total: number;
    address: string | null; // delivery address, one line
  };
  shipment?: { courier: string | null; tracking_number: string; tracking_url: string | null };
};

export const TEMPLATES = [
  "order-placed",
  "order-shipped",
  "order-ready-for-pickup",
  "order-canceled",
  "staff-new-order",
] as const;
export type TemplateId = (typeof TEMPLATES)[number];

const T = {
  en: {
    placedSubject: (n: number) => `Order #${n} received`,
    placedHeading: "Thank you, your order is placed",
    codNext:
      "We'll call you to confirm your order before we send it. Pay cash when it is delivered.",
    pickupNext:
      "We'll tell you when your order is ready to collect at our showroom. Pay at the showroom when you collect it.",
    shippedSubject: (n: number) => `Order #${n} is on its way`,
    shippedHeading: "Your order has been handed to the courier",
    readySubject: (n: number) => `Order #${n} is ready for pickup`,
    readyHeading: "Your order is ready for pickup",
    readyBody: "Your order is ready to collect at our showroom. Please bring your order number.",
    canceledSubject: (n: number) => `Order #${n} has been cancelled`,
    canceledHeading: "Your order has been cancelled",
    canceledBody: "If you did not ask for this, please contact us.",
    orderNumber: "Order number",
    quantity: "Quantity",
    subtotal: "Subtotal",
    deliveryCharge: "Delivery charge",
    total: "Total",
    deliveryMethod: "Delivery method",
    homeDelivery: "Home delivery",
    storePickup: "Store pickup",
    deliveryAddress: "Delivery address",
    paymentMethod: "Payment method",
    cod: "Cash on delivery",
    showroom: "Pay at showroom",
    courier: "Courier",
    trackingNumber: "Tracking number",
    trackOrder: "Track order",
  },
  bn: {
    placedSubject: (n: number) => `অর্ডার #${n} গ্রহণ করা হয়েছে`,
    placedHeading: "ধন্যবাদ! আপনার অর্ডারটি গ্রহণ করা হয়েছে",
    codNext: "পাঠানোর আগে অর্ডার নিশ্চিত করতে আমরা আপনাকে কল করব। পণ্য হাতে পেয়ে ক্যাশ পেমেন্ট করুন।",
    pickupNext:
      "অর্ডারটি শোরুমে নেওয়ার জন্য প্রস্তুত হলে আমরা আপনাকে জানাব। পিকআপের সময় শোরুমে পেমেন্ট করুন।",
    shippedSubject: (n: number) => `অর্ডার #${n} কুরিয়ারে দেওয়া হয়েছে`,
    shippedHeading: "আপনার অর্ডারটি কুরিয়ারে দেওয়া হয়েছে",
    readySubject: (n: number) => `অর্ডার #${n} শোরুমে নেওয়ার জন্য প্রস্তুত`,
    readyHeading: "আপনার অর্ডারটি শোরুমে নেওয়ার জন্য প্রস্তুত",
    readyBody: "আপনার অর্ডারটি শোরুম থেকে নিতে পারবেন। আসার সময় অর্ডার নম্বরটি সাথে আনুন।",
    canceledSubject: (n: number) => `অর্ডার #${n} বাতিল করা হয়েছে`,
    canceledHeading: "আপনার অর্ডারটি বাতিল করা হয়েছে",
    canceledBody: "আপনি বাতিল করতে না চাইলে আমাদের সাথে যোগাযোগ করুন।",
    orderNumber: "অর্ডার নম্বর",
    quantity: "পরিমাণ",
    subtotal: "সাবটোটাল",
    deliveryCharge: "ডেলিভারি চার্জ",
    total: "মোট",
    deliveryMethod: "ডেলিভারি পদ্ধতি",
    homeDelivery: "হোম ডেলিভারি",
    storePickup: "শোরুম থেকে পিকআপ",
    deliveryAddress: "ডেলিভারি ঠিকানা",
    paymentMethod: "পেমেন্ট পদ্ধতি",
    cod: "ক্যাশ অন ডেলিভারি",
    showroom: "শোরুমে পেমেন্ট",
    courier: "কুরিয়ার",
    trackingNumber: "ট্র্যাকিং নম্বর",
    trackOrder: "অর্ডার ট্র্যাক করুন",
  },
} satisfies Record<Locale, unknown>;

type Strings = (typeof T)["en"];

export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Only http(s) links are ever put in an email (a tracking URL comes from staff input). */
export const safeUrl = (u: string | null | undefined) => (u && /^https?:\/\//i.test(u) ? u : null);

type Block =
  | { p: string }
  | { h: string }
  | { rows: [string, string][] }
  | { link: { label: string; href: string } };

function render(locale: Locale, subject: string, blocks: Block[], store: OrderEmailData["store"]) {
  const footer: Block = { p: `${store.name} · ${store.url}` };
  const all = [...blocks, footer];
  const html = all
    .map((b) => {
      if ("h" in b) return `<h1 style="font-size:20px">${escapeHtml(b.h)}</h1>`;
      if ("p" in b) return `<p>${escapeHtml(b.p)}</p>`;
      if ("link" in b) {
        return `<p><a href="${escapeHtml(b.link.href)}">${escapeHtml(b.link.label)}</a></p>`;
      }
      const rows = b.rows
        .map(
          ([k, v]) =>
            `<tr><td style="padding:4px 12px 4px 0">${escapeHtml(k)}</td><td>${escapeHtml(v)}</td></tr>`,
        )
        .join("");
      return `<table role="presentation" cellpadding="0" cellspacing="0">${rows}</table>`;
    })
    .join("\n");
  const text = all
    .map((b) => {
      if ("h" in b) return b.h;
      if ("p" in b) return b.p;
      if ("link" in b) return `${b.link.label}: ${b.link.href}`;
      return b.rows.map(([k, v]) => `${k}: ${v}`).join("\n");
    })
    .join("\n\n");
  return {
    subject,
    html: `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><title>${escapeHtml(subject)}</title></head><body style="line-height:1.6">\n${html}\n</body></html>`,
    text,
  };
}

function summary(t: Strings, o: OrderEmailData["order"]): Block[] {
  const items: [string, string][] = o.items.map((i) => [
    `${i.title} × ${i.quantity}`,
    formatPrice(i.total),
  ]);
  const totals: [string, string][] = [
    [t.subtotal, formatPrice(o.subtotal)],
    ...(o.fulfilment === "delivery"
      ? ([[t.deliveryCharge, formatPrice(o.shipping_total)]] as [string, string][])
      : []),
    [t.total, formatPrice(o.total)],
  ];
  const method: [string, string][] = [
    [t.deliveryMethod, o.fulfilment === "pickup" ? t.storePickup : t.homeDelivery],
    ...(o.fulfilment === "delivery" && o.address
      ? ([[t.deliveryAddress, o.address]] as [string, string][])
      : []),
    ...(o.payment !== "other"
      ? ([[t.paymentMethod, o.payment === "cod" ? t.cod : t.showroom]] as [string, string][])
      : []),
  ];
  return [
    { rows: [[t.orderNumber, `#${o.display_id}`]] },
    { rows: items },
    { rows: totals },
    { rows: method },
  ];
}

/** Subject, HTML and text for one template. Staff alerts are always in English. */
export function renderEmail(
  template: TemplateId,
  data: OrderEmailData,
): Pick<EmailMessage, "subject" | "html" | "text"> {
  const locale: Locale = template === "staff-new-order" || data.locale !== "bn" ? "en" : "bn";
  const t = T[locale];
  const o = data.order;
  switch (template) {
    case "order-placed":
      return render(
        locale,
        t.placedSubject(o.display_id),
        [
          { h: t.placedHeading },
          { p: o.fulfilment === "pickup" ? t.pickupNext : t.codNext },
          ...summary(t, o),
        ],
        data.store,
      );
    case "order-shipped": {
      const s = data.shipment;
      const href = safeUrl(s?.tracking_url);
      return render(
        locale,
        t.shippedSubject(o.display_id),
        [
          { h: t.shippedHeading },
          {
            rows: [
              [t.orderNumber, `#${o.display_id}`],
              ...(s?.courier ? ([[t.courier, s.courier]] as [string, string][]) : []),
              ...(s ? ([[t.trackingNumber, s.tracking_number]] as [string, string][]) : []),
            ],
          },
          ...(href ? [{ link: { label: t.trackOrder, href } }] : []),
        ],
        data.store,
      );
    }
    case "order-ready-for-pickup":
      return render(
        locale,
        t.readySubject(o.display_id),
        [{ h: t.readyHeading }, { p: t.readyBody }, ...summary(t, o)],
        data.store,
      );
    case "order-canceled":
      return render(
        locale,
        t.canceledSubject(o.display_id),
        [
          { h: t.canceledHeading },
          { p: t.canceledBody },
          { rows: [[t.orderNumber, `#${o.display_id}`]] },
        ],
        data.store,
      );
    case "staff-new-order":
      return render(
        "en",
        `New order #${o.display_id}: ${formatPrice(o.total)}, ${o.fulfilment === "pickup" ? "store pickup" : "COD"}`,
        [
          { h: `New order #${o.display_id}` },
          {
            p:
              o.fulfilment === "delivery"
                ? "Cash on delivery: call the customer to confirm before shipping."
                : "Store pickup: prepare the order and tell the customer when it is ready.",
          },
          {
            rows: [["Customer", [o.customer_name, o.phone, o.email].filter(Boolean).join(" · ")]],
          },
          ...summary(t, o),
        ],
        data.store,
      );
  }
}
