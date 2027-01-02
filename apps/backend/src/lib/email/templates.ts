import { nameOf, unlinkedText, withoutAddress } from "./typed-text";
import { formatPrice } from "./format";
import type { EmailMessage } from "./brevo";
import type { OrderInstallation } from "../order-installation";
import type { MissingProduct } from "../stock-short";
import type { LineChange, OrderEdit } from "./order-edit";

/**
 * Order email templates, EN + বাংলা (#487). Words follow docs/l10n/glossary.md §4; digits are
 * Latin and prices go through formatPrice. Plain HTML with no colours or fonts of our own, so
 * every client's emails look right and mail apps use their own Bangla-capable fonts.
 */

export type Locale = "en" | "bn";

export type OrderEmailData = {
  locale: Locale;
  /**
   * From the Medusa store and `shop_settings` `business`, read at send time (never hard-coded).
   * `address` and `hours` are already in the email's language; null when not set.
   */
  store: {
    name: string;
    url: string;
    hotline: string | null;
    address: string | null;
    hours: string | null;
  };
  order: {
    id: string;
    display_id: number;
    /**
     * It has no number yet (issue 2271), and `display_id` is not to be shown: named by its time and
     * the link to it. Emails to staff only; a customer's email is never built for such an order.
     */
    unnumbered?: { placed: string; url: string | null };
    /** null: the customer gave none (issue 2135). */
    email: string | null;
    customer_name: string | null;
    phone: string | null;
    fulfilment: "delivery" | "pickup";
    pickup_ready: boolean; // order.metadata.pickup_ready (#624)
    /** A parcel is on its way or delivered, or the pickup is ready or collected. */
    moved_on?: boolean;
    payment: "cod" | "showroom" | "other";
    /** `quantity` and `total` as ordered; `returned` of them came back (issue 2047). */
    items: {
      title: string;
      quantity: number;
      total: number;
      returned?: number;
      remaining?: number;
    }[];
    subtotal: number;
    shipping_total: number;
    /** The order has a delivery method: only then does a delivery charge of 0 read "Free". */
    delivery_method?: boolean;
    /** The online-payment fee (issue 494); null when the order has none. */
    payment_fee?: { amount: number; percent: number } | null;
    /**
     * What promotions took off the items (issue 912), as `InvoiceData.discounts`: with the code
     * the shopper typed the line reads "Coupon (CODE)", without one "Discount".
     */
    discounts?: { code: string | null; amount: number }[];
    /** What the returned items took off the order (issue 2047); 0 or absent without a return. */
    returned?: number;
    /** Taken off (below 0) or added to the total beyond that; as `InvoiceData.adjustment`. */
    adjustment?: number;
    /** The VAT inside the total, as `InvoiceData.vat`. */
    vat?: { rate_pct: number; amount: number }[];
    total: number;
    address: string | null; // delivery address, one line
    /** Missing when the paid order was placed (issue 1820); the customer's emails name no product. */
    stock_short?: MissingProduct[];
    /** Cancelled or asked to be cancelled by the customer (issue 1554), staff email only. */
    customer_cancel?: { reason: string | null; outcome: "cancelled" | "requested" } | null;
    /** Locks asked for but not enough in stock (issue 609), staff email only. */
    missing_locks?: { title: string; quantity: number }[];
    /** The installation of the order's builder packages (issue 2106); in none of the amounts. */
    installations?: OrderInstallation[];
  };
  shipment?: { courier: string | null; tracking_number: string; tracking_url: string | null };
  /** The shop's own page that shows where an order is, in the email's language. */
  track_url: string;
  /** The shop's own people bring the parcel: it has no `shipment`. */
  own_delivery?: boolean;
  /**
   * Parcel status emails (issue 508): parcel `n` of `count`, and the cash it collects (0 =
   * nothing, null = not certain: the email names no amount). `partial`: it is the only parcel so far and other units of the order are not packed yet.
   */
  parcel?: PartOf & { cod_amount: number | null };
  /** Order edited (issue 2089). */
  edit?: OrderEdit;
};
type PartOf = { n: number; count: number; partial?: boolean };

export const TEMPLATES = [
  "order-placed",
  "order-edited",
  "order-shipped",
  "order-out-for-delivery",
  "order-delivered",
  "order-delivery-failed",
  "order-ready-for-pickup",
  "order-canceled",
  "staff-new-order",
  "staff-customer-cancel",
  "staff-return-request",
  "staff-stock-short",
] as const;
export type TemplateId = (typeof TEMPLATES)[number];

const T = {
  en: {
    placedSubject: (n: number) => `Order #${n} received`,
    placedHeading: "Thank you, your order is placed",
    callToConfirm: "We'll call you to confirm your order before we send it.",
    tellWhenReady: "We'll tell you when your order is ready to collect at our showroom.",
    checkingStock: "We are checking the stock for part of your order and will contact you.",
    payCod: "Pay cash when it is delivered.",
    payParcel: (amount: string) => `Please keep ${amount} in cash ready for this parcel.`,
    editedSubject: (n: number) => `Your order #${n} was changed`,
    editedHeading: "Your order was changed",
    editedBody:
      "We changed your order as shown below. If you did not agree to this, please contact us.",
    editAdded: (n: number) => `added, quantity ${n}`,
    editRemoved: "removed",
    editQuantity: (before: number, after: number) => `quantity now ${after} (was ${before})`,
    editPrice: (before: string, after: string) => `price now ${after} (was ${before})`,
    newTotal: "New total",
    stillToPay: "Still to pay",
    nothingToPay: "Nothing more to pay.",
    askAboutPayment: "Please contact us about your payment.",
    payPerParcel:
      "Your order comes in more than one parcel. If you have to pay cash for a parcel, the email about it says how much.",
    payShowroom: "Pay at the showroom when you collect it.",
    shippedSubject: (n: number) => `Order #${n} is on its way`,
    ownShippedSubject: (n: number) => `Order #${n} is on its way`,
    shippedHeading: "Your order has been handed to the courier",
    ownShippedHeading: "Your order is on its way",
    ownShippedBody:
      'Our own team brings it to you, so there is no tracking number. You can see the status on the "Track order" page of our website with your order number and mobile number. Please keep your phone on so the delivery person can reach you.',
    ownDelivery: "Our own team",
    // Parcel status emails: `p` only when the parcel is not the whole order.
    partSubject: (n: number, p?: PartOf) =>
      p ? `${p.partial ? "Part" : `Parcel ${p.n} of ${p.count}`} of order #${n}` : `Order #${n}`,
    partHeading: (p?: PartOf) =>
      p ? `${p.partial ? "Part" : `Parcel ${p.n} of ${p.count}`} of your order` : "Your order",
    outForDelivery: "is out for delivery",
    outBody: "Please keep your phone on so the delivery person can reach you.",
    delivered: "has been delivered",
    deliveredBody: "Thank you for your order. If anything is wrong with it, please contact us.",
    failed: "could not be delivered",
    failedHeading: (p?: PartOf) =>
      `We could not deliver ${p ? `${p.partial ? "part" : `parcel ${p.n} of ${p.count}`} of your order` : "your order"}`,
    ownFailedBody: (p?: PartOf) =>
      `Our team tried to deliver ${p ? "this parcel" : "your order"} but could not. Please contact us so we can arrange the delivery again.`,
    failedBody: (p?: PartOf) =>
      `The courier tried to deliver ${p ? "this parcel" : "your order"} but could not. Please contact us so we can arrange the delivery again.`,
    readySubject: (n: number) => `Order #${n} is ready for pickup`,
    readyHeading: "Your order is ready for pickup",
    readyBody: "Your order is ready to collect at our showroom. Please bring your order number.",
    canceledSubject: (n: number) => `Order #${n} has been cancelled`,
    canceledHeading: "Your order has been cancelled",
    canceledBody: "If you did not ask for this, please contact us.",
    orderNumber: "Order number",
    quantity: "Quantity",
    subtotal: "Subtotal",
    discount: "Discount",
    coupon: (code: string) => `Coupon (${code})`,
    returned: "Returned",
    remaining: "Kept",
    returnedItems: "Returned items",
    adjustment: "Adjustment",
    vatIncluded: (pct: number) => `VAT (${pct}%, included in prices)`,
    deliveryCharge: "Delivery charge",
    free: "Free",
    paymentFee: "Payment fee",
    // The cart's words (cart.packageInstallationNote, builder.installationPhone).
    installation: "Installation",
    installationPhone: "Price confirmed over the phone",
    installationSurvey: "Quoted after a site survey",
    installationPaidThere: "Paid at installation. Not part of this order.",
    total: "Total",
    deliveryMethod: "Delivery method",
    homeDelivery: "Home delivery",
    storePickup: "Store pickup",
    deliveryAddress: "Delivery address",
    paymentMethod: "Payment method",
    cod: "Cash on delivery",
    showroom: "Pay at showroom",
    courier: "Courier",
    deliveredBy: "Delivery by",
    trackingNumber: "Tracking number",
    trackOrder: "Track order",
    hotline: "Hotline",
    showroomAddress: "Showroom address",
    openingHours: "Opening hours",
    resetSubject: "Reset your password",
    resetBody: (min: number) =>
      `We received a request to reset the password of your account. The link below works once, within ${min} minutes.`,
    resetButton: "Choose a new password",
    resetIgnore: "If you did not ask for this, ignore this email. Your password stays the same.",
    emailRecoverySubject: "Add this email address to your account",
    emailRecoveryBody: (min: number) =>
      `We received a request to add this email address to your account. The link below works once, within ${min} minutes. Open it, enter the mobile number you sign in with and press the button.`,
    emailRecoveryButton: "Open the link",
    emailRecoveryThen:
      "After that, press “Forgot password?” on the login page and enter this email address. We then send you a second link to choose a new password.",
    emailRecoveryIgnore: "If you did not ask for this, ignore this email. Nothing will change.",
    emailConfirmSubject: "Confirm your new email address",
    emailConfirmHeading: "Confirm your new email address",
    emailConfirmBody: (min: number) =>
      `We received a request to change the email address on your account. The link below works once, within ${min} minutes.`,
    emailConfirmButton: "Confirm new email",
    emailConfirmIgnore:
      "If you did not ask for this, ignore this email. Your account email stays the same.",
    addressConfirmSubject: "Confirm your email address",
    addressConfirmHeading: "Confirm your email address",
    addressConfirmBody: (min: number, mobile: string | null) =>
      `An account was created with this email address${mobile ? ` and the mobile number ${mobile}` : ""}. Confirm the address to get quotations and price and stock alerts by email. The link below works once, within ${min} minutes. Don't forward this link.`,
    addressConfirmButton: "Confirm email",
    addressConfirmIgnore: (mobile: string | null) =>
      `Not your account${mobile ? ", or not your number" : ""}? Do not open the link, and ignore this email.`,
    ordersJoinedSubject: "Earlier orders were added to your account",
    ordersJoinedBody:
      "Orders that were placed without signing in, with this email address and your mobile number, are now in your account.",
    ordersJoinedButton: "See my orders",
    ordersJoinedNotYours: "Not your orders, or didn't you make an account with us? Call us.",
    emailNoticeRequestedSubject: "Email change requested on your account",
    emailNoticeRequestedHeading: "Email change requested",
    emailNoticeRequestedBody:
      "Someone requested to change the email address on your account. If this was you, check your new inbox for the confirmation link. If this was not you, change your password right away or contact us.",
    emailNoticeDoneSubject: "Your account email address was changed",
    emailNoticeDoneHeading: "Your email address was changed",
    emailNoticeDoneBody:
      "The email address on your account has been updated. If you did not make this change, contact us right away. If Google sign-in is connected to your account, it stays connected. You can disconnect it on Profile & Security.",
    emailInUseSubject: "Someone tried to use this email address",
    emailInUseHeading: "This address is already on an account",
    emailInUseBody:
      "Someone asked to move another account to this email address. This address already belongs to an account with us, so nothing was changed. If you did not ask for this, you can ignore this email.",
    loginAddedSubject: "A new way to sign in was added to your account",
    loginAddedHeading: "Google sign-in was added",
    loginAddedBody:
      "Google sign-in was connected to your account. If you did not do this, change your password and disconnect Google on Profile & Security, or contact us right away.",
    loginRemovedSubject: "A way to sign in was removed from your account",
    loginRemovedHeading: "Google sign-in was removed",
    loginRemovedBody:
      "Your password was changed. Google sign-in was removed from your account because it used a different email address. You can connect your own Google account again on Profile & Security. If you did not change your password, contact us right away.",
    deletionReceivedSubject: "We received your request to delete your account",
    deletionReceivedHeading: "Your request was received",
    deletionReceivedBody:
      "You asked us to delete your account. Nothing has been deleted yet. Our staff check your orders, returns and payments first. Any open order is finished first, and then your personal data is deleted. Once deleted, it cannot be brought back, so download your invoices for warranty now. We email you when it is done.",
    deletionReceivedNotYou:
      "Changed your mind? Withdraw the request on Profile & Security. Not you? Change your password right away and withdraw the request, or contact us.",
    deletionDoneSubject: "Your account was deleted",
    deletionDoneHeading: "The personal data of your account was deleted",
    deletionDoneBody:
      "As you asked, we deleted the name, phone number, email, addresses, sign-in, wishlist, saved packages and quotations of this account. You can no longer sign in to it.",
    deletionDoneKept:
      "For our accounts we keep the order and invoice records of this account (products, amounts, payments and returns), but without your name and mobile number. The text of your reviews and questions also stays, without your name. Keep your invoices for warranty.",
    deletionDoneOther:
      "Did you also order or write to us without signing in? Some of that may still be stored. Contact us and we will check it with you.",
    backSubject: (title: string) => `Back in stock: ${title}`,
    backHeading: "It's back in stock",
    backBody: (title: string) => `${title} is available to order again.`,
    price: "Price",
    viewProduct: "View product",
    backWhy:
      "This email address was entered in our shop to hear when this product is back in stock. We won't send another email for this request.",
    dropSubject: (title: string) => `Price drop: ${title}`,
    dropHeading: "The price has dropped",
    dropBody: (title: string) => `${title} is now at or below the price set for this alert.`,
    dropTarget: "Alert price",
    dropWhy:
      "This email address was entered in our shop to hear when the price of this product drops. We won't send another email for this alert. The price can change again.",
    quoteSubject: (n: string) => `Your quotation ${n}`,
    quoteHeading: "Your package quotation",
    quoteBody: "Here is the quotation you asked for. The PDF is attached to this email.",
    quoteNumber: "Quotation number",
    quotePackage: "Package",
    quoteOpen: "Open the package",
    quoteNote: "Prices and stock are confirmed when you place the order.",
    reviewSubject: (n: number) => `How was your order #${n}?`,
    reviewHeading: "How was your order?",
    reviewBody:
      "We hope you are happy with your order. A short review helps other customers choose.",
    reviewLink: (title: string) => `Write a review: ${title}`,
    reviewNote:
      "To write a review, sign in to the account you ordered with. We will not ask again for a review of this order.",
    stop: {
      alerts: "Stop all price and stock alert emails",
      reviews: "Stop review request emails",
    },
  },
  bn: {
    placedSubject: (n: number) => `অর্ডার #${n} গ্রহণ করা হয়েছে`,
    placedHeading: "ধন্যবাদ! আপনার অর্ডারটি গ্রহণ করা হয়েছে",
    callToConfirm: "পাঠানোর আগে অর্ডার নিশ্চিত করতে আমরা আপনাকে কল করব।",
    tellWhenReady: "অর্ডারটি শোরুম থেকে নেওয়ার জন্য প্রস্তুত হলে আমরা আপনাকে জানাব।",
    checkingStock: "আপনার অর্ডারের কিছু পণ্যের স্টক আমরা যাচাই করছি এবং আপনার সাথে যোগাযোগ করব।",
    payCod: "পণ্য হাতে পাওয়ার পর ক্যাশে পেমেন্ট করবেন।",
    payParcel: (amount: string) => `এই পার্সেলের জন্য ${amount} ক্যাশ প্রস্তুত রাখুন।`,
    editedSubject: (n: number) => `অর্ডার #${n}-এ পরিবর্তন করা হয়েছে`,
    editedHeading: "আপনার অর্ডারে পরিবর্তন করা হয়েছে",
    editedBody:
      "আমরা আপনার অর্ডারে নিচের পরিবর্তনগুলো করেছি। আপনি এতে রাজি না থাকলে আমাদের সাথে যোগাযোগ করুন।",
    editAdded: (n: number) => `যোগ করা হয়েছে, পরিমাণ ${n}`,
    editRemoved: "বাদ দেওয়া হয়েছে",
    editQuantity: (before: number, after: number) => `পরিমাণ এখন ${after} (আগে ছিল ${before})`,
    editPrice: (before: string, after: string) => `দাম এখন ${after} (আগে ছিল ${before})`,
    newTotal: "নতুন মোট",
    stillToPay: "দেওয়া বাকি",
    nothingToPay: "আর কোনো টাকা দিতে হবে না।",
    askAboutPayment: "পেমেন্টের বিষয়ে আমাদের সাথে যোগাযোগ করুন।",
    payPerParcel:
      "আপনার অর্ডারটি একাধিক পার্সেলে আসবে। কোনো পার্সেলের জন্য ক্যাশ দিতে হলে কত টাকা, তা সেই পার্সেলের ইমেইলে লেখা থাকবে।",
    payShowroom: "নেওয়ার সময় শোরুমে পেমেন্ট করবেন।",
    shippedSubject: (n: number) => `অর্ডার #${n} কুরিয়ারে দেওয়া হয়েছে`,
    shippedHeading: "আপনার অর্ডারটি কুরিয়ারে দেওয়া হয়েছে",
    ownShippedSubject: (n: number) => `অর্ডার #${n} পাঠানো হয়েছে`,
    ownShippedHeading: "আপনার অর্ডারটি পাঠানো হয়েছে",
    ownShippedBody:
      'আমাদের নিজস্ব টিম অর্ডারটি আপনার কাছে পৌঁছে দেবে, তাই এর কোনো ট্র্যাকিং নম্বর নেই। আমাদের ওয়েবসাইটের "অর্ডার ট্র্যাক করুন" পেজে অর্ডার নম্বর ও মোবাইল নম্বর দিয়ে স্ট্যাটাস দেখতে পারবেন। ডেলিভারি কর্মী যেন আপনার সাথে যোগাযোগ করতে পারেন, সে জন্য ফোন চালু রাখুন।',
    ownDelivery: "আমাদের নিজস্ব টিম",
    partSubject: (n: number, p?: PartOf) =>
      p ? `অর্ডার #${n}-এর ${p.partial ? "একটি অংশ" : `পার্সেল ${p.n} / ${p.count}`}` : `অর্ডার #${n}`,
    partHeading: (p?: PartOf) =>
      p
        ? `আপনার অর্ডারের ${p.partial ? "একটি অংশ" : `পার্সেল ${p.n} / ${p.count}`}`
        : "আপনার অর্ডারটি",
    outForDelivery: "ডেলিভারি দিতে বের হয়েছে",
    outBody: "ডেলিভারি কর্মী যেন আপনার সাথে যোগাযোগ করতে পারেন, সে জন্য ফোন চালু রাখুন।",
    delivered: "ডেলিভারি হয়েছে",
    deliveredBody: "অর্ডার করার জন্য ধন্যবাদ। অর্ডারে কোনো সমস্যা থাকলে আমাদের সাথে যোগাযোগ করুন।",
    failed: "ডেলিভারি দেওয়া যায়নি",
    failedHeading: (p?: PartOf) =>
      `${p ? `আপনার অর্ডারের ${p.partial ? "একটি অংশ" : `পার্সেল ${p.n} / ${p.count}`}` : "আপনার অর্ডারটি"} ডেলিভারি দেওয়া যায়নি`,
    ownFailedBody: (p?: PartOf) =>
      `আমাদের টিম ${p ? "এই পার্সেলটি" : "আপনার অর্ডারটি"} ডেলিভারি দেওয়ার চেষ্টা করেছে, কিন্তু দিতে পারেনি। আবার ডেলিভারির ব্যবস্থা করতে আমাদের সাথে যোগাযোগ করুন।`,
    failedBody: (p?: PartOf) =>
      `কুরিয়ার ${p ? "এই পার্সেলটি" : "আপনার অর্ডারটি"} ডেলিভারি দেওয়ার চেষ্টা করেছে, কিন্তু দিতে পারেনি। আবার ডেলিভারির ব্যবস্থা করতে আমাদের সাথে যোগাযোগ করুন।`,
    readySubject: (n: number) => `অর্ডার #${n} শোরুম থেকে নেওয়ার জন্য প্রস্তুত`,
    readyHeading: "আপনার অর্ডারটি শোরুম থেকে নেওয়ার জন্য প্রস্তুত",
    readyBody: "আপনি এখন শোরুম থেকে অর্ডারটি নিতে পারবেন। আসার সময় অর্ডার নম্বরটি সাথে রাখবেন।",
    canceledSubject: (n: number) => `অর্ডার #${n} বাতিল করা হয়েছে`,
    canceledHeading: "আপনার অর্ডারটি বাতিল করা হয়েছে",
    canceledBody: "আপনি যদি অর্ডারটি বাতিল করতে না বলে থাকেন, তাহলে আমাদের সাথে যোগাযোগ করুন।",
    orderNumber: "অর্ডার নম্বর",
    quantity: "পরিমাণ",
    subtotal: "সাবটোটাল",
    discount: "ছাড়",
    coupon: (code: string) => `কুপন (${code})`,
    returned: "ফেরত দিয়েছেন",
    remaining: "রেখেছেন",
    returnedItems: "ফেরত দেওয়া পণ্য",
    adjustment: "সমন্বয়",
    vatIncluded: (pct: number) => `ভ্যাট (${pct}%, দামে অন্তর্ভুক্ত)`,
    deliveryCharge: "ডেলিভারি চার্জ",
    free: "ফ্রি",
    paymentFee: "পেমেন্ট ফি",
    installation: "ইনস্টলেশন",
    installationPhone: "দাম ফোনে নিশ্চিত করা হবে",
    installationSurvey: "সাইট সার্ভের পর দাম",
    installationPaidThere: "ইনস্টলেশনের সময় পেমেন্ট করবেন। এই অর্ডারের মধ্যে এটি ধরা নেই।",
    total: "মোট",
    deliveryMethod: "ডেলিভারি পদ্ধতি",
    homeDelivery: "হোম ডেলিভারি",
    storePickup: "শোরুম থেকে পিকআপ",
    deliveryAddress: "ডেলিভারির ঠিকানা",
    paymentMethod: "পেমেন্ট পদ্ধতি",
    cod: "ক্যাশ অন ডেলিভারি",
    showroom: "শোরুমে পেমেন্ট",
    courier: "কুরিয়ার",
    deliveredBy: "ডেলিভারির দায়িত্বে",
    trackingNumber: "ট্র্যাকিং নম্বর",
    trackOrder: "অর্ডার ট্র্যাক করুন",
    hotline: "হটলাইন",
    showroomAddress: "শোরুমের ঠিকানা",
    openingHours: "খোলার সময়",
    resetSubject: "আপনার পাসওয়ার্ড রিসেট করুন",
    resetBody: (min: number) =>
      `আপনার অ্যাকাউন্টের পাসওয়ার্ড রিসেট করার একটি অনুরোধ আমরা পেয়েছি। নিচের লিংকটি ${min} মিনিটের মধ্যে একবারই ব্যবহার করা যাবে।`,
    resetButton: "নতুন পাসওয়ার্ড দিন",
    resetIgnore: "আপনি যদি এই অনুরোধ না করে থাকেন, তাহলে কিছু করতে হবে না। আপনার পাসওয়ার্ড বদলাবে না।",
    emailRecoverySubject: "আপনার অ্যাকাউন্টে এই ইমেইল ঠিকানা যোগ করুন",
    emailRecoveryBody: (min: number) =>
      `আপনার অ্যাকাউন্টে এই ইমেইল ঠিকানা যোগ করার একটি অনুরোধ আমরা পেয়েছি। নিচের লিংকটি ${min} মিনিটের মধ্যে একবারই ব্যবহার করা যাবে। লিংকটি খুলে, যে মোবাইল নম্বর দিয়ে লগইন করেন সেটি লিখে বাটনে চাপ দিন।`,
    emailRecoveryButton: "লিংকটি খুলুন",
    emailRecoveryThen:
      "এরপর লগইন পেজে “পাসওয়ার্ড ভুলে গেছেন?” চেপে এই ইমেইল ঠিকানাটি লিখুন। তখন নতুন পাসওয়ার্ড দেওয়ার জন্য আরেকটি লিংক পাঠাব।",
    emailRecoveryIgnore: "আপনি যদি এই অনুরোধ না করে থাকেন, তাহলে কিছু করতে হবে না। কিছুই বদলাবে না।",
    emailConfirmSubject: "আপনার নতুন ইমেইল ঠিকানা নিশ্চিত করুন",
    emailConfirmHeading: "আপনার নতুন ইমেইল ঠিকানা নিশ্চিত করুন",
    emailConfirmBody: (min: number) =>
      `আপনার অ্যাকাউন্টের ইমেইল ঠিকানা বদলানোর একটি অনুরোধ আমরা পেয়েছি। নিচের লিংকটি ${min} মিনিটের মধ্যে একবারই ব্যবহার করা যাবে।`,
    emailConfirmButton: "নতুন ইমেইল নিশ্চিত করুন",
    emailConfirmIgnore:
      "আপনি যদি এই অনুরোধ না করে থাকেন, তাহলে কিছু করতে হবে না। আপনার অ্যাকাউন্টের ইমেইল বদলাবে না।",
    addressConfirmSubject: "আপনার ইমেইল ঠিকানা নিশ্চিত করুন",
    addressConfirmHeading: "আপনার ইমেইল ঠিকানা নিশ্চিত করুন",
    addressConfirmBody: (min: number, mobile: string | null) =>
      `এই ইমেইল ঠিকানা ${mobile ? `ও ${mobile} মোবাইল নম্বর ` : ""}দিয়ে একটি অ্যাকাউন্ট খোলা হয়েছে। কোটেশন এবং দাম ও স্টকের অ্যালার্ট ইমেইলে পেতে ঠিকানাটি নিশ্চিত করুন। নিচের লিংকটি ${min} মিনিটের মধ্যে একবারই ব্যবহার করা যাবে। লিংকটি কাউকে ফরোয়ার্ড করবেন না।`,
    addressConfirmButton: "ইমেইল নিশ্চিত করুন",
    addressConfirmIgnore: (mobile: string | null) =>
      `অ্যাকাউন্টটি ${mobile ? "বা নম্বরটি " : ""}আপনার নয়? তাহলে লিংকটি খুলবেন না, আর কিছু করতে হবে না।`,
    ordersJoinedSubject: "আগের অর্ডার আপনার অ্যাকাউন্টে যোগ হয়েছে",
    ordersJoinedBody:
      "এই ইমেইল ঠিকানা ও আপনার মোবাইল নম্বর দিয়ে লগইন না করে করা অর্ডার এখন আপনার অ্যাকাউন্টে আছে।",
    ordersJoinedButton: "আমার অর্ডার দেখুন",
    ordersJoinedNotYours:
      "অর্ডারগুলো আপনার নয়, বা আমাদের কাছে আপনি কোনো অ্যাকাউন্ট খোলেননি? আমাদের কল করুন।",
    emailNoticeRequestedSubject: "আপনার অ্যাকাউন্টের ইমেইল বদলানোর অনুরোধ করা হয়েছে",
    emailNoticeRequestedHeading: "ইমেইল বদলানোর অনুরোধ",
    emailNoticeRequestedBody:
      "আপনার অ্যাকাউন্টের ইমেইল ঠিকানা বদলানোর অনুরোধ করা হয়েছে। এটি আপনি করে থাকলে নতুন ইমেইলের ইনবক্সে কনফার্মেশন লিংক দেখুন। আপনি না করে থাকলে এখনই পাসওয়ার্ড বদলান বা আমাদের সাথে যোগাযোগ করুন।",
    emailNoticeDoneSubject: "আপনার অ্যাকাউন্টের ইমেইল ঠিকানা বদলানো হয়েছে",
    emailNoticeDoneHeading: "আপনার ইমেইল ঠিকানা বদলানো হয়েছে",
    emailNoticeDoneBody:
      "আপনার অ্যাকাউন্টের ইমেইল ঠিকানা বদলানো হয়েছে। এটি আপনি না করে থাকলে এখনই আমাদের সাথে যোগাযোগ করুন। আপনার অ্যাকাউন্টে Google লগইন সংযুক্ত থাকলে তা সংযুক্তই থাকবে। প্রোফাইল ও নিরাপত্তা থেকে সেটি বিচ্ছিন্ন করতে পারবেন।",
    emailInUseSubject: "কেউ এই ইমেইল ঠিকানাটি ব্যবহার করার চেষ্টা করেছে",
    emailInUseHeading: "এই ঠিকানাটি একটি অ্যাকাউন্টে আছে",
    emailInUseBody:
      "কেউ অন্য একটি অ্যাকাউন্টে এই ইমেইল ঠিকানাটি বসাতে চেয়েছেন। ঠিকানাটি আমাদের একটি অ্যাকাউন্টে আগে থেকেই আছে, তাই কিছুই বদলানো হয়নি। আপনি এটি না চেয়ে থাকলে কিছু করতে হবে না।",
    loginAddedSubject: "আপনার অ্যাকাউন্টে লগইনের নতুন উপায় যোগ হয়েছে",
    loginAddedHeading: "Google লগইন যোগ হয়েছে",
    loginAddedBody:
      "আপনার অ্যাকাউন্টে Google লগইন সংযুক্ত করা হয়েছে। এটি আপনি না করে থাকলে পাসওয়ার্ড বদলান এবং প্রোফাইল ও নিরাপত্তা থেকে Google বিচ্ছিন্ন করুন, অথবা এখনই আমাদের সাথে যোগাযোগ করুন।",
    loginRemovedSubject: "আপনার অ্যাকাউন্ট থেকে লগইনের একটি উপায় সরানো হয়েছে",
    loginRemovedHeading: "Google লগইন সরানো হয়েছে",
    loginRemovedBody:
      "আপনার পাসওয়ার্ড বদলানো হয়েছে। Google লগইনে অন্য একটি ইমেইল ঠিকানা থাকায় সেটি আপনার অ্যাকাউন্ট থেকে সরানো হয়েছে। প্রোফাইল ও নিরাপত্তা থেকে আপনার নিজের Google অ্যাকাউন্ট আবার সংযুক্ত করতে পারবেন। আপনি নিজে পাসওয়ার্ড না বদলে থাকলে এখনই আমাদের সাথে যোগাযোগ করুন।",
    deletionReceivedSubject: "অ্যাকাউন্ট মুছে ফেলার অনুরোধ আমরা পেয়েছি",
    deletionReceivedHeading: "আপনার অনুরোধ পেয়েছি",
    deletionReceivedBody:
      "আপনি আপনার অ্যাকাউন্ট মুছে ফেলতে বলেছেন। এখনো কিছু মোছা হয়নি। আমাদের স্টাফ আগে আপনার অর্ডার, রিটার্ন ও পেমেন্ট দেখবেন। চলমান অর্ডার থাকলে আগে সেটি শেষ হবে, তারপর আপনার ব্যক্তিগত তথ্য মোছা হবে। একবার মোছা হলে আর ফেরানো যাবে না, তাই ওয়ারেন্টির জন্য ইনভয়েসগুলো আগেই ডাউনলোড করে রাখুন। কাজ শেষ হলে আমরা ইমেইলে জানাব।",
    deletionReceivedNotYou:
      'মত বদলেছেন? আপনার অ্যাকাউন্টের "প্রোফাইল ও নিরাপত্তা" পেজ থেকে অনুরোধটি ফিরিয়ে নিন। অনুরোধটি আপনি করেননি? তাহলে সেখান থেকে এটি ফিরিয়ে নিন এবং এখনই পাসওয়ার্ড বদলান, অথবা আমাদের সাথে যোগাযোগ করুন।',
    deletionDoneSubject: "আপনার অ্যাকাউন্ট মুছে ফেলা হয়েছে",
    deletionDoneHeading: "আপনার অ্যাকাউন্টের ব্যক্তিগত তথ্য মুছে ফেলা হয়েছে",
    deletionDoneBody:
      "আপনার অনুরোধে আমরা এই অ্যাকাউন্টের নাম, মোবাইল নম্বর, ইমেইল, ঠিকানা, লগইন, উইশলিস্ট, সেভ করা প্যাকেজ ও কোটেশন মুছে দিয়েছি। এই অ্যাকাউন্টে আর লগইন করা যাবে না।",
    deletionDoneKept:
      "হিসাবের জন্য এই অ্যাকাউন্টের অর্ডার ও ইনভয়েসের তথ্য (পণ্য, টাকার অঙ্ক, পেমেন্ট ও রিটার্ন) আমরা রাখি, তবে আপনার নাম ও মোবাইল নম্বর ছাড়া। আপনার রিভিউ ও প্রশ্নের লেখাও নাম ছাড়া থাকে। ওয়ারেন্টির জন্য আপনার ইনভয়েসগুলো রেখে দিন।",
    deletionDoneOther:
      "লগইন না করেও কি আপনি কখনো অর্ডার করেছেন বা আমাদের মেসেজ পাঠিয়েছেন? সেসব তথ্যের কিছু এখনো আমাদের কাছে থাকতে পারে। আমাদের সাথে যোগাযোগ করুন, আমরা আপনার সাথে মিলিয়ে দেখব।",
    backSubject: (title: string) => `স্টকে এসেছে: ${title}`,
    backHeading: "পণ্যটি আবার স্টকে এসেছে",
    backBody: (title: string) => `${title} এখন আবার অর্ডার করা যাবে।`,
    price: "দাম",
    viewProduct: "পণ্যটি দেখুন",
    backWhy:
      "পণ্যটি স্টকে এলে জানানোর জন্য আমাদের ওয়েবসাইটে এই ইমেইল ঠিকানাটি দেওয়া হয়েছিল। এই অনুরোধের জন্য আমরা আর কোনো ইমেইল পাঠাব না।",
    dropSubject: (title: string) => `দাম কমেছে: ${title}`,
    dropHeading: "দাম কমেছে",
    dropBody: (title: string) => `${title}-এর দাম এখন এই অ্যালার্টে দেওয়া দামের সমান বা তার কম।`,
    dropTarget: "অ্যালার্টের দাম",
    dropWhy:
      "এই পণ্যের দাম কমলে জানানোর জন্য আমাদের ওয়েবসাইটে এই ইমেইল ঠিকানাটি দেওয়া হয়েছিল। এই অ্যালার্টের জন্য আমরা আর কোনো ইমেইল পাঠাব না। দাম আবার বদলাতে পারে।",
    quoteSubject: (n: string) => `আপনার কোটেশন ${n}`,
    quoteHeading: "আপনার প্যাকেজের কোটেশন",
    quoteBody: "আপনার চাওয়া কোটেশনটি পাঠালাম। PDF ফাইলটি এই ইমেইলের সাথে সংযুক্ত আছে।",
    quoteNumber: "কোটেশন নম্বর",
    quotePackage: "প্যাকেজ",
    quoteOpen: "প্যাকেজটি খুলুন",
    quoteNote: "অর্ডার দেওয়ার সময় দাম ও স্টক নিশ্চিত করা হয়।",
    reviewSubject: (n: number) => `অর্ডার #${n} কেমন লাগল?`,
    reviewHeading: "আপনার অর্ডারটি কেমন লাগল?",
    reviewBody:
      "আশা করি অর্ডারটি পেয়ে আপনি খুশি। আপনার ছোট একটি রিভিউ অন্য গ্রাহকদের পণ্য বেছে নিতে সাহায্য করবে।",
    reviewLink: (title: string) => `রিভিউ লিখুন: ${title}`,
    reviewNote:
      "রিভিউ লিখতে যে অ্যাকাউন্ট দিয়ে অর্ডার করেছিলেন, সেটিতে লগইন করুন। এই অর্ডারের রিভিউ চেয়ে আর ইমেইল পাঠাব না।",
    stop: {
      alerts: "দাম ও স্টকের সব অ্যালার্ট ইমেইল বন্ধ করুন",
      reviews: "রিভিউ চেয়ে ইমেইল পাঠানো বন্ধ করুন",
    },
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

/** In an email to staff, above what a visitor or customer typed. */
export const WRITTEN_BY_VISITOR = [
  "Written by a visitor. Do not open links or enter a password.",
  "এটি ওয়েবসাইটের একজন ভিজিটরের লেখা। কোনো লিংক খুলবেন না, পাসওয়ার্ডও দেবেন না।",
];

/** A long link must wrap on a phone. Only then: a price beside a long name must not. */
const LONG_WORD = /\S{25}/;
const WRAP = ' style="overflow-wrap:anywhere;word-break:break-word"';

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
            `<tr><td style="padding:4px 12px 4px 0">${escapeHtml(k)}</td><td${LONG_WORD.test(v) ? WRAP : ""}>${escapeHtml(v)}</td></tr>`,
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

/** Staff emails: who ordered, with what the order has; no line when it has nothing (erased). */
function customerRow(o: OrderEmailData["order"]): [string, string][] {
  const who = [o.customer_name, o.phone, o.email].filter(Boolean).join(" · ");
  return who ? [["Customer", who]] : [];
}

/** The number; an order without one: its time, and the link to it (staff only). */
function orderNumber(t: Strings, o: OrderEmailData["order"]): Block[] {
  if (!o.unnumbered) return [{ rows: [[t.orderNumber, `#${o.display_id}`]] }];
  const { placed, url } = o.unnumbered;
  return [
    {
      rows: [
        [t.orderNumber, NO_NUMBER],
        ["Placed", placed],
      ],
    },
    ...(url ? [{ link: { label: `Open order of ${placed}`, href: url } }] : []),
  ];
}

const NO_NUMBER = "No number yet";

function summary(t: Strings, o: OrderEmailData["order"]): Block[] {
  const items: [string, string][] = o.items.map((i) => [
    `${unlinkedText(i.title)} × ${i.quantity}` +
      (i.returned ? ` (${t.returned}: ${i.returned} · ${t.remaining}: ${i.remaining})` : ""),
    formatPrice(i.total),
  ]);
  const totals: [string, string][] = [
    [t.subtotal, formatPrice(o.subtotal)],
    ...(o.discounts ?? []).map((d): [string, string] => [
      d.code ? t.coupon(d.code) : t.discount,
      `− ${formatPrice(d.amount)}`,
    ]),
    ...(o.returned
      ? ([[t.returnedItems, `− ${formatPrice(o.returned)}`]] as [string, string][])
      : []),
    // Free delivery reads "Free", as on the confirmation page (issue 2106), not ৳0: only for an
    // order with a delivery method whose charge is exactly 0. Any other amount that is not a
    // charge has no line.
    ...(o.fulfilment !== "delivery"
      ? []
      : o.shipping_total > 0
        ? ([[t.deliveryCharge, formatPrice(o.shipping_total)]] as [string, string][])
        : o.shipping_total === 0 && o.delivery_method
          ? ([[t.deliveryCharge, t.free]] as [string, string][])
          : []),
    ...(o.payment_fee
      ? ([[`${t.paymentFee} (${o.payment_fee.percent}%)`, formatPrice(o.payment_fee.amount)]] as [
          string,
          string,
        ][])
      : []),
    ...(o.adjustment
      ? ([
          [t.adjustment, `${o.adjustment < 0 ? "− " : ""}${formatPrice(Math.abs(o.adjustment))}`],
        ] as [string, string][])
      : []),
    [t.total, formatPrice(o.total)],
    // Under the total: it is part of it, not added to it (issue 2122).
    ...(o.vat ?? []).map((v): [string, string] => [
      t.vatIncluded(v.rate_pct),
      formatPrice(v.amount),
    ]),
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
  return [...orderNumber(t, o), { rows: items }, { rows: totals }, { rows: method }];
}

/**
 * Under the summary of a new order (issue 2106): what is said about the installation of each
 * builder package, never in the totals. In the email's own language: a staff email is English.
 */
function installation(t: Strings, o: OrderEmailData["order"]): Block[] {
  const lang = t === T.bn ? "bn" : "en";
  const rows = (o.installations ?? []).map(({ label, price, amount }): [string, string] => [
    label[lang] ? `${t.installation} (${label[lang]})` : t.installation,
    price === "phone"
      ? t.installationPhone
      : price === "survey"
        ? t.installationSurvey
        : [amount && formatPrice(amount), t.installationPaidThere].filter(Boolean).join(" · "),
  ]);
  return rows.length ? [{ rows }] : [];
}

/** The sentence about paying, from the payment method (gateways need none). */
function paySentence(t: Strings, o: OrderEmailData["order"]): string | null {
  return o.payment === "cod" ? t.payCod : o.payment === "showroom" ? t.payShowroom : null;
}

/** Hotline always; showroom address and opening hours when the customer comes to the showroom. */
function contact(t: Strings, store: OrderEmailData["store"], showroom: boolean): Block[] {
  const rows: [string, string][] = [];
  if (store.hotline) rows.push([t.hotline, store.hotline]);
  if (showroom && store.address) rows.push([t.showroomAddress, store.address]);
  if (showroom && store.hours) rows.push([t.openingHours, store.hours]);
  return rows.length ? [{ rows }] : [];
}

/** Order number, then courier, tracking number and link when the parcel has them. */
function parcel(t: Strings, data: OrderEmailData): Block[] {
  const s = data.shipment;
  const [courier, number] = [nameOf(s?.courier), withoutAddress(s?.tracking_number)];
  const href = safeUrl(s?.tracking_url);
  return [
    {
      rows: [
        [t.orderNumber, `#${data.order.display_id}`],
        ...(data.own_delivery ? ([[t.deliveredBy, t.ownDelivery]] as [string, string][]) : []),
        ...(courier ? ([[t.courier, courier]] as [string, string][]) : []),
        ...(number ? ([[t.trackingNumber, number]] as [string, string][]) : []),
      ],
    },
    ...(href ? [{ link: { label: t.trackOrder, href } }] : []),
  ];
}

/** One changed line: the product, and what is different now. */
function changeRow(t: Strings, c: LineChange): [string, string] {
  const { before, after } = c.quantity;
  if (after === null) return [unlinkedText(c.title), t.editRemoved];
  if (before === null) return [unlinkedText(c.title), t.editAdded(after)];
  return [
    unlinkedText(c.title),
    [
      before !== after && t.editQuantity(before, after),
      c.price && t.editPrice(formatPrice(c.price.before), formatPrice(c.price.after)),
    ]
      .filter(Boolean)
      .join(", "),
  ];
}

/** The sentence about paying. Not certain, or paid more than the total: the customer asks us. */
function editPayment(t: Strings, data: OrderEmailData): string | null {
  const { to_pay, parcels } = data.edit!;
  if (to_pay === null || to_pay < 0) return t.askAboutPayment;
  if (to_pay === 0) return t.nothingToPay;
  return data.order.payment === "cod" && parcels > 1 ? t.payPerParcel : null;
}

/**
 * The cash sentence of "shipped" and "out for delivery": the amount for the parcel that collects it,
 * nothing for one that collects nothing (0), and "contact us" when the store is not certain (null).
 */
function parcelCash(t: Strings, data: OrderEmailData): string | null {
  const p = data.parcel;
  if (data.order.payment !== "cod" || !p || p.cod_amount === 0) return null;
  if (p.cod_amount === null) return t.askAboutPayment;
  return t.payParcel(formatPrice(p.cod_amount));
}

/** Subject, HTML and text for one template. Staff alerts are always in English. */
export function renderEmail(
  template: TemplateId,
  data: OrderEmailData,
): Pick<EmailMessage, "subject" | "html" | "text"> {
  const locale: Locale = template.startsWith("staff-") || data.locale !== "bn" ? "en" : "bn";
  const t = T[locale];
  const o = data.order;
  /** For staff. */
  const no = o.unnumbered ? "(no number yet)" : `#${o.display_id}`;
  const part =
    data.parcel && (data.parcel.count > 1 || data.parcel.partial) ? data.parcel : undefined;
  switch (template) {
    case "order-placed":
      return render(
        locale,
        t.placedSubject(o.display_id),
        [
          { h: t.placedHeading },
          // Sent late (a retry): the receipt, without next steps that are already done.
          ...(o.moved_on
            ? []
            : [
                {
                  p: [
                    o.stock_short?.length
                      ? t.checkingStock
                      : o.fulfilment === "pickup"
                        ? t.tellWhenReady
                        : t.callToConfirm,
                    paySentence(t, o),
                  ]
                    .filter(Boolean)
                    .join(" "),
                },
              ]),
          ...summary(t, o),
          ...installation(t, o),
          ...contact(t, data.store, o.fulfilment === "pickup"),
        ],
        data.store,
      );
    case "order-edited": {
      if (!data.edit) throw new Error("Email has no order edit");
      const { changes, to_pay } = data.edit;
      const pay = editPayment(t, data);
      return render(
        locale,
        t.editedSubject(o.display_id),
        [
          { h: t.editedHeading },
          { p: t.editedBody },
          ...(changes.length ? [{ rows: changes.map((c) => changeRow(t, c)) }] : []),
          {
            rows: [
              [t.newTotal, formatPrice(o.total)],
              ...(to_pay !== null && to_pay > 0
                ? ([[t.stillToPay, formatPrice(to_pay)]] as [string, string][])
                : []),
            ],
          },
          ...(pay ? [{ p: pay }] : []),
          ...contact(t, data.store, false),
        ],
        data.store,
      );
    }
    case "order-shipped": {
      const cash = parcelCash(t, data);
      return render(
        locale,
        data.own_delivery ? t.ownShippedSubject(o.display_id) : t.shippedSubject(o.display_id),
        data.own_delivery
          ? [
              { h: t.ownShippedHeading },
              { p: [t.ownShippedBody, cash].filter(Boolean).join(" ") },
              ...parcel(t, data),
            ]
          : [{ h: t.shippedHeading }, ...(cash ? [{ p: cash }] : []), ...parcel(t, data)],
        data.store,
      );
    }
    // Parcel status emails (issue 508): the same rows as the shipped email, then the hotline.
    case "order-out-for-delivery":
      return render(
        locale,
        `${t.partSubject(o.display_id, part)} ${t.outForDelivery}`,
        [
          { h: `${t.partHeading(part)} ${t.outForDelivery}` },
          { p: [t.outBody, parcelCash(t, data)].filter(Boolean).join(" ") },
          ...parcel(t, data),
          ...contact(t, data.store, false),
        ],
        data.store,
      );
    case "order-delivered":
      return render(
        locale,
        `${t.partSubject(o.display_id, part)} ${t.delivered}`,
        [
          { h: `${t.partHeading(part)} ${t.delivered}` },
          { p: t.deliveredBody },
          ...parcel(t, data),
          ...contact(t, data.store, false),
        ],
        data.store,
      );
    case "order-delivery-failed":
      return render(
        locale,
        `${t.partSubject(o.display_id, part)} ${t.failed}`,
        [
          { h: t.failedHeading(part) },
          { p: data.own_delivery ? t.ownFailedBody(part) : t.failedBody(part) },
          ...parcel(t, data),
          ...contact(t, data.store, false),
        ],
        data.store,
      );
    case "order-ready-for-pickup":
      return render(
        locale,
        t.readySubject(o.display_id),
        [
          { h: t.readyHeading },
          { p: [t.readyBody, paySentence(t, o)].filter(Boolean).join(" ") },
          ...contact(t, data.store, true),
          ...summary(t, o),
        ],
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
          ...contact(t, data.store, false),
        ],
        data.store,
      );
    case "staff-new-order":
      return render(
        "en",
        `New order ${no}: ${formatPrice(o.total)}, ${o.payment === "cod" ? "COD" : o.payment === "showroom" ? "pay at showroom" : "paid online"}`,
        [
          { h: `New order ${no}` },
          {
            p:
              o.fulfilment === "delivery"
                ? "Home delivery: call the customer to confirm before shipping."
                : "Store pickup: prepare the order and tell the customer when it is ready.",
          },
          {
            rows: [
              ...customerRow(o),
              ...(o.missing_locks ?? []).map(({ quantity, title }): [string, string] => [
                "Lock missing (not enough in stock), call the customer",
                `${quantity} × ${unlinkedText(title)}`,
              ]),
            ],
          },
          ...summary(t, o),
          ...installation(t, o),
        ],
        data.store,
      );
    case "staff-customer-cancel": {
      const asked = o.customer_cancel?.outcome === "requested";
      return render(
        "en",
        asked
          ? `Order ${no}: the customer asks to cancel (paid online)`
          : `Order ${no} cancelled by the customer`,
        [
          {
            h: asked
              ? `The customer asks to cancel order ${no}`
              : `Order ${no} cancelled by the customer`,
          },
          {
            p: asked
              ? "It was paid online, so it was not cancelled. Call the customer, then refund it in admin and cancel it."
              : "Cancelled from the order page before it was packed. Its stock is back on sale; do not pack or send it.",
          },
          ...(o.customer_cancel?.reason ? WRITTEN_BY_VISITOR.map((p) => ({ p })) : []),
          {
            rows: [
              ["Reason", unlinkedText(o.customer_cancel?.reason ?? "None given")],
              ...customerRow(o),
            ],
          },
          ...summary(t, o),
        ],
        data.store,
      );
    }
    case "staff-stock-short":
      return render(
        "en",
        `Order ${no}: paid online, but too little stock`,
        [
          { h: `Order ${no} is paid, but part of it is not in stock` },
          {
            p: "The last pieces were sold while the customer was paying. Get the missing products, or call the customer to agree on something else. Nothing is refunded by itself.",
          },
          ...(o.stock_short?.length
            ? [
                {
                  rows: o.stock_short.map((m): [string, string] => [
                    unlinkedText(m.title),
                    `${m.short} missing`,
                  ]),
                },
              ]
            : []),
          {
            rows: customerRow(o),
          },
          ...summary(t, o),
        ],
        data.store,
      );
    case "staff-return-request":
      return render(
        "en",
        `Order ${no}: the customer asks to return items`,
        [
          { h: `The customer asks to return items from order ${no}` },
          {
            p: 'Nothing was confirmed or refunded. Open the order in the admin: under "Return initiated", choose Continue to see the items, the reason and the customer\'s note. Confirm the return to accept it, or cancel it and tell the customer. Until then no other change can be made to the order.',
          },
          {
            rows: customerRow(o),
          },
          ...summary(t, o),
        ],
        data.store,
      );
  }
}

/**
 * Customer password reset link (#213, #216). Not one of the queued TEMPLATES: it is sent
 * straight to Brevo so the one-time link never sits in the notification table.
 */
export function renderPasswordReset(
  locale: Locale,
  data: { store: OrderEmailData["store"]; reset_url: string; ttl_minutes: number },
): Pick<EmailMessage, "subject" | "html" | "text"> {
  const t = T[locale === "bn" ? "bn" : "en"];
  return render(
    locale === "bn" ? "bn" : "en",
    t.resetSubject,
    [
      { h: t.resetSubject },
      { p: t.resetBody(data.ttl_minutes) },
      { link: { label: t.resetButton, href: data.reset_url } },
      { p: t.resetIgnore },
      ...contact(t, data.store, false),
    ],
    data.store,
  );
}

/** Confirmation email sent to the new address during a customer email change (issue 789). */
export function renderEmailChangeConfirm(
  locale: Locale,
  data: { store: OrderEmailData["store"]; confirm_url: string; ttl_minutes: number },
): Pick<EmailMessage, "subject" | "html" | "text"> {
  const l: Locale = locale === "bn" ? "bn" : "en";
  const t = T[l];
  return render(
    l,
    t.emailConfirmSubject,
    [
      { h: t.emailConfirmHeading },
      { p: t.emailConfirmBody(data.ttl_minutes) },
      { link: { label: t.emailConfirmButton, href: data.confirm_url } },
      { p: t.emailConfirmIgnore },
      ...contact(t, data.store, false),
    ],
    data.store,
  );
}

/** The link the Owner starts for an account without an email (issue 2000). */
export function renderEmailRecovery(
  locale: Locale,
  data: { store: OrderEmailData["store"]; confirm_url: string; ttl_minutes: number },
): Pick<EmailMessage, "subject" | "html" | "text"> {
  const l: Locale = locale === "bn" ? "bn" : "en";
  const t = T[l];
  return render(
    l,
    t.emailRecoverySubject,
    [
      { h: t.emailRecoverySubject },
      { p: t.emailRecoveryBody(data.ttl_minutes) },
      { link: { label: t.emailRecoveryButton, href: data.confirm_url } },
      { p: t.emailRecoveryThen },
      { p: t.emailRecoveryIgnore },
      ...contact(t, data.store, false),
    ],
    data.store,
  );
}

/** "Confirm your email address" (issue 1588): sent on registration and when the customer asks. */
export function renderEmailAddressConfirm(
  locale: Locale,
  data: {
    store: OrderEmailData["store"];
    confirm_url: string;
    ttl_minutes: number;
    /** The account's number, masked: a reader who has no account here sees that it is not theirs. */
    mobile: string | null;
  },
): Pick<EmailMessage, "subject" | "html" | "text"> {
  const l: Locale = locale === "bn" ? "bn" : "en";
  const t = T[l];
  return render(
    l,
    t.addressConfirmSubject,
    [
      { h: t.addressConfirmHeading },
      { p: t.addressConfirmBody(data.ttl_minutes, data.mobile) },
      { link: { label: t.addressConfirmButton, href: data.confirm_url } },
      { p: t.addressConfirmIgnore(data.mobile) },
      ...contact(t, data.store, false),
    ],
    data.store,
  );
}

/** Orders placed without signing in joined the account (issue 2112). No order details. */
export function renderOrdersJoined(
  locale: Locale,
  data: { store: OrderEmailData["store"]; orders_url: string },
): Pick<EmailMessage, "subject" | "html" | "text"> {
  const l: Locale = locale === "bn" ? "bn" : "en";
  const t = T[l];
  return render(
    l,
    t.ordersJoinedSubject,
    [
      { h: t.ordersJoinedSubject },
      { p: t.ordersJoinedBody },
      { link: { label: t.ordersJoinedButton, href: data.orders_url } },
      { p: t.ordersJoinedNotYours },
      ...contact(t, data.store, false),
    ],
    data.store,
  );
}

/** Security notice sent to the old address when an email change is requested or completed (issue 789). */
export function renderEmailChangeNotice(
  locale: Locale,
  data: { store: OrderEmailData["store"]; stage: "requested" | "completed" },
): Pick<EmailMessage, "subject" | "html" | "text"> {
  const l: Locale = locale === "bn" ? "bn" : "en";
  const t = T[l];
  const requested = data.stage === "requested";
  return render(
    l,
    requested ? t.emailNoticeRequestedSubject : t.emailNoticeDoneSubject,
    [
      { h: requested ? t.emailNoticeRequestedHeading : t.emailNoticeDoneHeading },
      { p: requested ? t.emailNoticeRequestedBody : t.emailNoticeDoneBody },
      ...contact(t, data.store, false),
    ],
    data.store,
  );
}

/**
 * To an address someone tried to move their account to while it is already on an account (issue
 * 1557): the request answers the same as a sent link, so the address owner learns of it instead.
 */
export function renderEmailInUseNotice(
  locale: Locale,
  data: { store: OrderEmailData["store"] },
): Pick<EmailMessage, "subject" | "html" | "text"> {
  const l: Locale = locale === "bn" ? "bn" : "en";
  const t = T[l];
  return render(
    l,
    t.emailInUseSubject,
    [{ h: t.emailInUseHeading }, { p: t.emailInUseBody }, ...contact(t, data.store, false)],
    data.store,
  );
}

/** To the account's email when Google sign-in is connected to it (issue 1557). */
export function renderLoginAddedNotice(
  locale: Locale,
  data: { store: OrderEmailData["store"] },
): Pick<EmailMessage, "subject" | "html" | "text"> {
  const l: Locale = locale === "bn" ? "bn" : "en";
  const t = T[l];
  return render(
    l,
    t.loginAddedSubject,
    [{ h: t.loginAddedHeading }, { p: t.loginAddedBody }, ...contact(t, data.store, false)],
    data.store,
  );
}

/** To the account's email when a new password removed Google sign-in from it. */
export function renderLoginRemovedNotice(
  locale: Locale,
  data: { store: OrderEmailData["store"] },
): Pick<EmailMessage, "subject" | "html" | "text"> {
  const l: Locale = locale === "bn" ? "bn" : "en";
  const t = T[l];
  return render(
    l,
    t.loginRemovedSubject,
    [{ h: t.loginRemovedHeading }, { p: t.loginRemovedBody }, ...contact(t, data.store, false)],
    data.store,
  );
}

/** To the customer who asked for their account to be deleted (issue 223): nothing is deleted yet. */
export function renderDeletionReceived(
  locale: Locale,
  data: { store: OrderEmailData["store"] },
): Pick<EmailMessage, "subject" | "html" | "text"> {
  const l: Locale = locale === "bn" ? "bn" : "en";
  const t = T[l];
  return render(
    l,
    t.deletionReceivedSubject,
    [
      { h: t.deletionReceivedHeading },
      { p: t.deletionReceivedBody },
      { p: t.deletionReceivedNotYou },
      ...contact(t, data.store, false),
    ],
    data.store,
  );
}

/**
 * To the same customer after the Owner erased their account: what is gone and what is kept. That
 * something sent without an account may still be stored is always said, whether or not it is so.
 */
export function renderDeletionDone(
  locale: Locale,
  data: { store: OrderEmailData["store"] },
): Pick<EmailMessage, "subject" | "html" | "text"> {
  const l: Locale = locale === "bn" ? "bn" : "en";
  const t = T[l];
  return render(
    l,
    t.deletionDoneSubject,
    [
      { h: t.deletionDoneHeading },
      { p: t.deletionDoneBody },
      { p: t.deletionDoneKept },
      { p: t.deletionDoneOther },
      ...contact(t, data.store, false),
    ],
    data.store,
  );
}

/** To the order-alert recipients (English, like every staff alert): no name, phone or email. */
export function renderStaffDeletionRequest(data: {
  store: OrderEmailData["store"];
  url: string | null;
}): Pick<EmailMessage, "subject" | "html" | "text"> {
  return render(
    "en",
    "A customer asks to delete their account",
    [
      { h: "A customer asks to delete their account" },
      {
        p: "Nothing was deleted. The request is in the admin under Demand, Account deletion. The Owner checks the open orders, returns and amounts, and then erases the data on the customer's page.",
      },
      ...(data.url ? [{ link: { label: "Open the customer in the admin", href: data.url } }] : []),
    ],
    data.store,
  );
}

/** Staff emails about a contact message, a builder request and new product requests (issue 1831). */
export const STAFF_CONTACT_MESSAGE = "staff-contact-message";
export const STAFF_BUILDER_LEAD = "staff-builder-lead";
export const STAFF_PRODUCT_REQUESTS = "staff-product-requests";
/** Orders that were not finished at the checkout (issue 1976). */
export const STAFF_UNFINISHED_ORDERS = "staff-unfinished-orders";
/** Online payments the shop could not settle by itself (issue 521). */
export const STAFF_PAYMENT_CHECKS = "staff-payment-checks";

/** New product requests: how many, and which products. Never who asked (English: staff read it). */
export function renderProductRequests(data: {
  store: OrderEmailData["store"];
  count: number;
  products: { title: string; quantity: number }[];
  url: string | null;
}): Pick<EmailMessage, "subject" | "html" | "text"> {
  const { count, products, url } = data;
  const subject = count === 1 ? "New product request" : `${count} new product requests`;
  const more = count - products.length;
  return render(
    "en",
    subject,
    [
      { h: subject },
      {
        p:
          count === 1
            ? "A customer asks for a product. Call them: the name and number are in the admin."
            : `Customers ask for ${count} products. Call them: the names and numbers are in the admin.`,
      },
      {
        rows: [
          ...products.map((p): [string, string] => [
            unlinkedText(p.title),
            `Quantity: ${p.quantity}`,
          ]),
          ...(more > 0 ? [[`and ${more} more`, ""] as [string, string]] : []),
        ],
      },
      ...(url ? [{ link: { label: "Open the Demand page", href: url } }] : []),
    ],
    data.store,
  );
}

/** Unfinished orders by number, never the customer (English: staff read it). */
export function renderUnfinishedOrders(data: {
  store: OrderEmailData["store"];
  count: number;
  /** `number`: null = it has none yet (issue 2271). */
  orders: { number: string | null; placed: string; url: string | null }[];
}): Pick<EmailMessage, "subject" | "html" | "text"> {
  const { count, orders } = data;
  const subject = count === 1 ? "1 order was not finished" : `${count} orders were not finished`;
  const more = count - orders.length;
  return render(
    "en",
    subject,
    [
      { h: subject },
      {
        p: "Something went wrong while the customer was ordering, so there is no payment record. Call the customer before you pack: they may think that the order failed, or have ordered again.",
      },
      {
        rows: [
          ...orders.map((o): [string, string] => [o.number ?? NO_NUMBER, o.placed]),
          ...(more > 0 ? [[`and ${more} more`, ""] as [string, string]] : []),
        ],
      },
      ...orders.flatMap((o) =>
        o.url
          ? [{ link: { label: `Open order ${o.number ?? `of ${o.placed}`}`, href: o.url } }]
          : [],
      ),
    ],
    data.store,
  );
}

/** By the gateway's reference, never the customer (English: staff read it). */
export function renderPaymentChecks(data: {
  store: OrderEmailData["store"];
  payments: { gateway: string; reference: string; amount: string; paid: boolean }[];
  url: string | null;
}): Pick<EmailMessage, "subject" | "html" | "text"> {
  const { payments, url } = data;
  const n = payments.length;
  const subject = n === 1 ? "1 online payment needs you" : `${n} online payments need you`;
  return render(
    "en",
    subject,
    [
      { h: subject },
      {
        p: "The shop could not match these payments with an order by itself. Open the order queue page: it says what to do for each payment. The shop does not send money back by itself.",
      },
      {
        rows: payments.map((p): [string, string] => [
          `${p.gateway} ${p.reference}`,
          `BDT ${p.amount}, ${p.paid ? "paid, no order" : "not known whether it was paid"}`,
        ]),
      },
      ...(url ? [{ link: { label: "Open the order queue", href: url } }] : []),
    ],
    data.store,
  );
}

/** To every active Owner: a setting that leads customers or the shop's order emails was changed. */
export const STAFF_SETTINGS_CHANGED = "staff-settings-changed";
/** To an address that was taken off the order alert list. */
export const STAFF_ALERTS_STOPPED = "staff-order-alerts-stopped";
/** To somebody who was an Owner: their role was changed, or their account was switched off. */
export const STAFF_OWNER_ENDED = "staff-owner-access-ended";

type Pair = Record<Locale, string>;

/** In both languages: nobody's language is saved for a staff account. */
export function renderSettingsChanged(data: {
  store: OrderEmailData["store"];
  /** Sign-in emails; none = the shop's own software. */
  who: string[];
  when: Pair;
  parts: { label: Pair; value: Pair }[];
  /** Sent before a change to the email service: it may be the last one that arrives. */
  last?: boolean;
  /** The change to the email service in it was told before it was saved. */
  again?: boolean;
  url: string | null;
}): Pick<EmailMessage, "subject" | "html" | "text"> {
  const words = {
    en: {
      heading: "Shop settings were changed",
      body: "Did nobody in the shop do this? First switch off the account under “Changed by”, in Settings → Roles & staff. Is it your own account? Then press “Reset” on the sign-in page and choose a new password. After that, put the settings right.",
      who: "Changed by",
      when: "Time",
      last: "After the change to the email service, the shop's emails may no longer arrive. Look for later changes in the activity log.",
      again: "You may already have an email about the change to the email service.",
      link: "Open the activity log",
      nobody: "The system (no staff account)",
    },
    bn: {
      heading: "শপের সেটিংস বদলানো হয়েছে",
      body: "শপের কেউ এটা করেননি? তাহলে আগে Settings → Roles & staff-এ গিয়ে “কে বদলেছেন”-এর পাশে লেখা অ্যাকাউন্টটি বন্ধ করুন। সেটি আপনার নিজের অ্যাকাউন্ট হলে লগইন পেজে “Reset” চেপে নতুন পাসওয়ার্ড দিন। তারপর সেটিংস ঠিক করুন।",
      who: "কে বদলেছেন",
      when: "সময়",
      last: "ইমেইল সার্ভিসের এই বদলের পরে শপের ইমেইল আর নাও আসতে পারে। পরে আর কিছু বদলেছে কি না, অ্যাক্টিভিটি লগে দেখুন।",
      again: "ইমেইল সার্ভিসের বদলের কথা জানিয়ে একটি ইমেইল আপনি হয়তো আগেই পেয়েছেন।",
      link: "অ্যাক্টিভিটি লগ খুলুন",
      nobody: "সিস্টেম (কোনো স্টাফ অ্যাকাউন্ট নয়)",
    },
  };
  return render(
    "en",
    `${words.en.heading} · ${words.bn.heading}`,
    (["en", "bn"] as const).flatMap((l): Block[] => [
      { h: words[l].heading },
      { p: words[l].body },
      {
        rows: [
          [words[l].who, data.who.join(", ") || words[l].nobody],
          [words[l].when, data.when[l]],
          ...data.parts.map((p): [string, string] => [p.label[l], p.value[l]]),
        ],
      },
      ...(data.again ? [{ p: words[l].again }] : []),
      ...(data.last ? [{ p: words[l].last }] : []),
      ...(data.url ? [{ link: { label: words[l].link, href: data.url } }] : []),
    ]),
    data.store,
  );
}

/** Says only that the emails stop: not who gets them now, and nothing about an order. */
export function renderAlertsStopped(data: {
  store: OrderEmailData["store"];
}): Pick<EmailMessage, "subject" | "html" | "text"> {
  const { name } = data.store;
  return render(
    "en",
    `${name}: no more order emails to this address · এই ঠিকানায় আর অর্ডারের ইমেইল যাবে না`,
    [
      { h: "You no longer get the shop's order emails" },
      {
        p: `This email address was taken off the list of ${name} that gets an email about new orders and customer requests. If this is not right, ask the shop's Owner.`,
      },
      { h: "আপনি আর শপের অর্ডারের ইমেইল পাবেন না" },
      {
        p: `${name}-এর নতুন অর্ডার ও গ্রাহকের অনুরোধের ইমেইল যে তালিকার ঠিকানাগুলোতে যায়, সেখান থেকে এই ইমেইল ঠিকানাটি বাদ দেওয়া হয়েছে। এটি ঠিক না হলে শপের মালিককে জানান।`,
      },
    ],
    data.store,
  );
}

/** Only what happened to the account: not who did it, and nothing about the shop. */
export function renderOwnerEnded(data: {
  store: OrderEmailData["store"];
  /** `role` = it has another role now; `off` = switched off or deleted. */
  how: "role" | "off";
}): Pick<EmailMessage, "subject" | "html" | "text"> {
  const { name } = data.store;
  const role = data.how === "role";
  const words = {
    en: "If you did not expect this, call another Owner whom you know. Is there none? Then call our support, the people who look after this admin.",
    bn: "এটি আপনার জানা না থাকলে আপনার পরিচিত অন্য কোনো মালিককে ফোন করুন। এমন কেউ না থাকলে আমাদের সাপোর্টকে ফোন করুন, যারা এই অ্যাডমিনের দেখাশোনা করে।",
  };
  return render(
    "en",
    `${name}: you are no longer an Owner · আপনি আর মালিক নন`,
    [
      { h: role ? "You are no longer an Owner" : "Your Owner account no longer works" },
      {
        p: role
          ? `Your account in the admin of ${name} no longer has the Owner role. ${words.en}`
          : `You can no longer sign in to the admin of ${name}. ${words.en}`,
      },
      { h: role ? "আপনি আর মালিক নন" : "আপনার মালিক অ্যাকাউন্টটি আর চালু নেই" },
      {
        p: role
          ? `${name}-এর অ্যাডমিনে আপনার অ্যাকাউন্টে আর মালিকের রোল নেই। ${words.bn}`
          : `আপনি আর ${name}-এর অ্যাডমিনে লগইন করতে পারবেন না। ${words.bn}`,
      },
    ],
    data.store,
  );
}

/** The queued back-in-stock email of a "notify me" sign-up (#496). Not an order template. */
export const BACK_IN_STOCK = "back-in-stock";

export type BackInStockData = {
  locale: Locale;
  store: OrderEmailData["store"];
  /** `price` in whole BDT, null when call for price or unpriced; `url` is the product page. */
  product: { title: string; price: number | null; url: string };
};

export function renderBackInStock(
  data: BackInStockData,
): Pick<EmailMessage, "subject" | "html" | "text"> {
  const locale: Locale = data.locale === "bn" ? "bn" : "en";
  const t = T[locale];
  const { price, url } = data.product;
  const title = unlinkedText(data.product.title);
  return render(
    locale,
    t.backSubject(title),
    [
      { h: t.backHeading },
      { p: t.backBody(title) },
      ...(price !== null ? [{ rows: [[t.price, formatPrice(price)]] as [string, string][] }] : []),
      { link: { label: t.viewProduct, href: url } },
      { p: t.backWhy },
      ...contact(t, data.store, false),
    ],
    data.store,
  );
}

/** The queued price-drop email of a price alert (issue 905). Not an order template. */
export const PRICE_DROP = "price-drop";

export type PriceDropData = {
  locale: Locale;
  store: OrderEmailData["store"];
  /** Whole BDT: the price now and the price the shopper asked about. */
  product: { title: string; price: number; target: number; url: string };
};

export function renderPriceDrop(
  data: PriceDropData,
): Pick<EmailMessage, "subject" | "html" | "text"> {
  const locale: Locale = data.locale === "bn" ? "bn" : "en";
  const t = T[locale];
  const { price, target, url } = data.product;
  const title = unlinkedText(data.product.title);
  return render(
    locale,
    t.dropSubject(title),
    [
      { h: t.dropHeading },
      { p: t.dropBody(title) },
      {
        rows: [
          [t.price, formatPrice(price)],
          [t.dropTarget, formatPrice(target)],
        ],
      },
      { link: { label: t.viewProduct, href: url } },
      { p: t.dropWhy },
      ...contact(t, data.store, false),
    ],
    data.store,
  );
}

/**
 * The "stop these emails" link (issues 1738, 1718) at the end of an alert email. Added to the
 * finished message, so a shop's own template cannot leave it out.
 */
export function withStopLink(
  message: Pick<EmailMessage, "subject" | "html" | "text">,
  locale: Locale,
  topic: keyof (typeof T)["en"]["stop"],
  href: string,
): Pick<EmailMessage, "subject" | "html" | "text"> {
  const label = T[locale].stop[topic];
  const link = `<p><a href="${escapeHtml(href)}">${escapeHtml(label)}</a></p>`;
  const end = message.html.lastIndexOf("</body>");
  return {
    subject: message.subject,
    html:
      end === -1
        ? `${message.html}\n${link}`
        : `${message.html.slice(0, end)}${link}\n${message.html.slice(end)}`,
    text: `${message.text}\n\n${label}: ${href}`,
  };
}

/** The queued review request of a delivered order (issue 559). Not an order template. */
export const REVIEW_REQUEST = "review-request";

/**
 * The emails `retry-failed-emails` sends again, by turn. A new template that is queued as a
 * notification has to be listed here: any other is never tried again, and counts under "could not
 * be sent" in Settings → System status as soon as it fails.
 */
export const RETRIED: readonly (readonly string[])[] = [
  [
    ...TEMPLATES,
    STAFF_CONTACT_MESSAGE,
    STAFF_BUILDER_LEAD,
    STAFF_PRODUCT_REQUESTS,
    STAFF_UNFINISHED_ORDERS,
    STAFF_PAYMENT_CHECKS,
    STAFF_SETTINGS_CHANGED,
    STAFF_ALERTS_STOPPED,
    STAFF_OWNER_ENDED,
  ],
  [BACK_IN_STOCK, PRICE_DROP],
  [REVIEW_REQUEST],
];

export type ReviewRequestData = {
  locale: Locale;
  store: OrderEmailData["store"];
  order: { display_id: number; customer_name: string | null };
  /** The order's products the customer has not reviewed; `url` opens the product's review form. */
  products: { title: string; url: string }[];
};

export function renderReviewRequest(
  data: ReviewRequestData,
): Pick<EmailMessage, "subject" | "html" | "text"> {
  const locale: Locale = data.locale === "bn" ? "bn" : "en";
  const t = T[locale];
  return render(
    locale,
    t.reviewSubject(data.order.display_id),
    [
      { h: t.reviewHeading },
      { p: t.reviewBody },
      { rows: [[t.orderNumber, `#${data.order.display_id}`]] },
      ...data.products.flatMap((p) => {
        const href = safeUrl(p.url);
        return href ? [{ link: { label: t.reviewLink(unlinkedText(p.title)), href } }] : [];
      }),
      { p: t.reviewNote },
      ...contact(t, data.store, false),
    ],
    data.store,
  );
}

/**
 * "Email me this quote" from the package builder (issue 603), with the PDF attached by the caller.
 * Sent straight to the signed-in customer's own address; not queued.
 */
export type QuoteEmailData = {
  locale: Locale;
  store: OrderEmailData["store"];
  /** The PDF's own number, package name, totals (a value is whole BDT or a text) and link. */
  quote: {
    number: string;
    label: string;
    totals: [string, number | string, boolean][];
    link: string;
  };
};

export function renderQuoteEmail(
  data: QuoteEmailData,
): Pick<EmailMessage, "subject" | "html" | "text"> {
  const locale: Locale = data.locale === "bn" ? "bn" : "en";
  const t = T[locale];
  const q = data.quote;
  const href = safeUrl(q.link);
  return render(
    locale,
    t.quoteSubject(q.number),
    [
      { h: t.quoteHeading },
      { p: t.quoteBody },
      {
        rows: [
          [t.quoteNumber, q.number],
          [t.quotePackage, q.label],
        ],
      },
      {
        rows: q.totals.map(([label, value]) => [
          label,
          typeof value === "number" ? formatPrice(value) : value,
        ]),
      },
      ...(href ? [{ link: { label: t.quoteOpen, href } }] : []),
      { p: t.quoteNote },
      ...contact(t, data.store, false),
    ],
    data.store,
  );
}

/**
 * Staff invite (admin, English). Sent straight to Brevo like the password reset, so the one-time
 * link never sits in the notification table. Cloudflare Access must let the email in first.
 */
export function renderStaffInvite(data: {
  store: OrderEmailData["store"];
  accept_url: string;
  role: string | null;
  expires_at: Date;
}): Pick<EmailMessage, "subject" | "html" | "text"> {
  const subject = `${data.store.name}: your staff invite`;
  const until = data.expires_at.toLocaleString("en-GB", {
    timeZone: "Asia/Dhaka",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  });
  return render(
    "en",
    subject,
    [
      { h: subject },
      {
        p: data.role
          ? `You have been invited to the shop's admin as ${data.role}.`
          : "You have been invited to the shop's admin.",
      },
      { link: { label: "Accept the invite and set your password", href: data.accept_url } },
      {
        p: `The link works once, until ${until} (Dhaka time). First the admin asks you to sign in with this email address and a one-time code.`,
      },
      { p: "Did not expect this? Ignore this email: nothing happens without the link." },
    ],
    data.store,
  );
}

/**
 * Staff password reset (admin "Forgot password", English). Sent straight to Brevo like the
 * customer reset: the one-time link never sits in the notification table.
 */
export function renderStaffPasswordReset(data: {
  store: OrderEmailData["store"];
  reset_url: string;
  ttl_minutes: number;
}): Pick<EmailMessage, "subject" | "html" | "text"> {
  const subject = `${data.store.name}: reset your admin password`;
  return render(
    "en",
    subject,
    [
      { h: subject },
      {
        p: "Someone asked to reset the password of the shop admin account for this email address.",
      },
      { link: { label: "Choose a new password", href: data.reset_url } },
      {
        p: `The link works once, for ${data.ttl_minutes} minutes. The admin first asks you to sign in with this email address and a one-time code.`,
      },
      { p: "Did not ask for this? Ignore this email: your password stays as it is." },
    ],
    data.store,
  );
}

const OWNER_NOTICES = {
  "owner-added": {
    subject: (store: string) => `${store}: a new Owner was added to the admin`,
    text: (account: string) => `The account ${account} now has the Owner role.`,
  },
  "account-off": {
    subject: (store: string) => `${store}: a staff account was switched off`,
    text: (account: string) =>
      `The account ${account} is switched off. It is signed out everywhere and cannot sign in any more.`,
  },
};
export type OwnerNotice = keyof typeof OWNER_NOTICES;

/** To the other Owners: what a script on the server did with a staff account (English). */
export function renderOwnerNotice(data: {
  store: OrderEmailData["store"];
  notice: OwnerNotice;
  account: string;
}): Pick<EmailMessage, "subject" | "html" | "text"> {
  const { subject: subjectOf, text } = OWNER_NOTICES[data.notice];
  const subject = subjectOf(data.store.name);
  return render(
    "en",
    subject,
    [
      { h: subject },
      { p: `${text(data.account)} This was done on the server.` },
      { p: "Did you ask for this, or were you told about it? Then you need to do nothing." },
      {
        p: "If not, tell your lead developer at once. You can see and change the staff accounts in the admin, under Settings, Roles & staff.",
      },
    ],
    data.store,
  );
}
