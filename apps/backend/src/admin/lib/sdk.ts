import {
  BELOW_ZERO,
  FEWER_PIECES,
  MORE_PIECES,
  NEEDS_COST_VIEW,
  NOT_CONVERTED,
  ORDER_NEEDS_COST_VIEW,
  OTHER_CURRENCY,
  PRICE_NOT_HERE,
  PRICE_TWICE,
  FILE_BUSY_MESSAGE,
  PHOTO_DELETED_MESSAGE,
  PHOTO_FILE_BUSY_MESSAGE,
  PHOTOS_BUSY_MESSAGE,
  PRODUCT_CHANGED_MESSAGE,
  PROMOTION_BUSY_MESSAGE,
  RESTRICTED_PRICES,
  RULED_PRICE,
  TOO_MANY_PRICES,
} from "../../lib/price-margin-text";
import {
  COURIER_NAME_ADDRESS,
  PARCEL_LINK_REFUSED,
  PARCEL_NUMBER_ADDRESS,
} from "../../lib/parcel-link-text";
import { CURRENCY_LIST_REFUSED, TAX_BUSY, TAX_OWNER_ONLY } from "../../lib/tax-setting-text";
import { bnMonth } from "./dates";
import Medusa, { FetchError } from "@medusajs/js-sdk";
import type { Text } from "./i18n";

/**
 * One SDK client for every admin extension (#278). The admin is served by the backend itself
 * (`/app`), so requests go to the same origin with the staff session cookie.
 */
export const sdk = new Medusa({ baseUrl: "/", auth: { type: "session" } });

type Query = Record<string, string | number | boolean | undefined>;

/** `signal` (from a query function) stops a request nobody waits for any more. */
export function apiGet<T>(path: string, query?: Query, signal?: AbortSignal): Promise<T> {
  return sdk.client.fetch<T>(path, { method: "GET", query: clean(query), signal });
}

export function apiPost<T>(
  path: string,
  body: Record<string, unknown>,
  headers?: Record<string, string>,
): Promise<T> {
  return sdk.client.fetch<T>(path, { method: "POST", body, headers });
}

export function apiDelete<T>(path: string): Promise<T> {
  return sdk.client.fetch<T>(path, { method: "DELETE" });
}

/** Drops empty filter values so they are not sent as `?x=`. */
export function clean(query?: Query): Query | undefined {
  if (!query) return undefined;
  return Object.fromEntries(
    Object.entries(query).filter(([, v]) => v !== undefined && v !== ""),
  ) as Query;
}

/** The backend route is not deployed yet (screens show "API pending" instead of an error). */
export function isApiMissing(err: unknown): boolean {
  return err instanceof FetchError && err.status === 404;
}

export function isConflict(err: unknown): boolean {
  return err instanceof FetchError && err.status === 409;
}

/** The server said no (4xx), so nothing was done; anything else leaves that open. */
export function isRefusal(err: unknown): boolean {
  return err instanceof FetchError && !!err.status && err.status >= 400 && err.status < 500;
}

/** The guard's answer until two-factor authentication is done (issue 289). */
const TWO_FACTOR = "Your role requires two-factor authentication.";
export function isTwoFactorRefusal(err: unknown): boolean {
  return err instanceof Error && err.message.startsWith(TWO_FACTOR);
}

/** The guard's answer to someone who misses a permission (src/lib/rbac/guard.ts). */
export const isRoleRefusal = (err: unknown) =>
  /^Your role \(\w+\) does not allow this\.$/.test(errorMessage(err));

const FALLBACK = "Something went wrong. Try again.";

/** The server's readable reason (our guard returns `{message}` on 400/403). */
export function errorMessage(err: unknown): string {
  return err instanceof Error && err.message ? err.message : FALLBACK;
}

const ORDER_NEEDS_COST_VIEW_BN =
  "সেভ হয়নি। আপনার রোলে কেনা দাম দেখা যায় না, তাই কেনা দাম দেওয়া আছে এমন পণ্য দোকানের দামের চেয়ে কমে বিক্রি করা যায় না। মালিক বা ম্যানেজারকে বলুন।";
const MORE_PIECES_BN =
  "দোকানের এখনকার দামে আরও পিস দিতে চাইলে পণ্যটি নতুন আইটেম হিসেবে আবার যোগ করুন।";
const FEWER_PIECES_BN =
  "পাইকারি দামটি আরও বেশি পিসের জন্য ছিল। কম পিস দিতে চাইলে আইটেমটি বাদ দিন, তারপর পণ্যটি নতুন আইটেম হিসেবে আবার যোগ করুন: তখন ওই সংখ্যার জন্য দোকানের এখনকার দাম ধরা হবে।";

/** Server messages we know, in বাংলা (the guard and staff routes in src/lib/rbac, src/api/admin). */
const KNOWN_BN: Record<string, string> = {
  // lib/order-join-undo.ts
  "Not moved: this order is not in a customer's account because of its email and mobile number. Reload the page.":
    "ফেরানো হয়নি: ইমেইল ও মোবাইল নম্বর মিলিয়ে অর্ডারটি কোনো গ্রাহকের অ্যাকাউন্টে যোগ করা নেই। পেজটি আবার লোড করুন।",
  "Not moved: the customer has asked for a return on this order from the account.":
    "ফেরানো হয়নি: গ্রাহক এই অ্যাকাউন্ট থেকে অর্ডারটির রিটার্ন চেয়েছেন।",
  "Not moved: the guest customer record no longer exists.":
    "ফেরানো হয়নি: গেস্ট গ্রাহকের রেকর্ডটি আর নেই।",
  // lib/category-write.ts, lib/brand-stale-write.ts
  "Another save of the categories is still running. Try again in a moment.":
    "ক্যাটাগরির আরেকটি সেভ এখনো চলছে। একটু পরে আবার চেষ্টা করুন।",
  "Another save of this brand is still running. Try again in a moment.":
    "এই ব্র্যান্ডের আরেকটি সেভ এখনো চলছে। একটু পরে আবার চেষ্টা করুন।",
  // The emailed link for an account without an email, and the guards on a customer's page (#2000).
  "Another account uses this email address.": "অন্য একটি অ্যাকাউন্টে এই ইমেইল ঠিকানা আছে।",
  "This account has an email. The customer can press “Forgot password?” on the login page of the shop.":
    "এই অ্যাকাউন্টে ইমেইল আছে। গ্রাহক ওয়েবসাইটের লগইন পেজে “পাসওয়ার্ড ভুলে গেছেন?” চাপতে পারেন।",
  "This account signs in with Google and has no password.":
    "এই অ্যাকাউন্টে Google দিয়ে লগইন করা হয়, তাই কোনো পাসওয়ার্ড নেই।",
  "The link was not sent. Try again later. If it happens again, tell the developer.":
    "লিংকটি পাঠানো যায়নি। পরে আবার চেষ্টা করুন। আবারও এমন হলে ডেভেলপারকে জানান।",
  "The link was not sent. Too many wrong mobile numbers were entered for this account today. Try again tomorrow.":
    "লিংকটি পাঠানো হয়নি। আজ এই অ্যাকাউন্টের জন্য অনেকবার ভুল মোবাইল নম্বর লেখা হয়েছে। আগামীকাল আবার চেষ্টা করুন।",
  "This address has had its links for today. Try again tomorrow.":
    "এই ঠিকানায় আজ আর লিংক পাঠানো যাবে না। আগামীকাল আবার চেষ্টা করুন।",
  "You can send 5 of these links an hour. Try again later.":
    "ঘণ্টায় এমন 5টি লিংক পাঠানো যায়। একটু পরে আবার চেষ্টা করুন।",
  "The email was not changed: this customer has an account, so only the customer can change it. They do that in the shop, under Profile & Security.":
    'ইমেইল বদলানো হয়নি: এই গ্রাহকের অ্যাকাউন্ট আছে, তাই শুধু গ্রাহক নিজে এটি বদলাতে পারেন। ওয়েবসাইটে লগইন করে "প্রোফাইল ও নিরাপত্তা" পেজ থেকে বদলাতে হবে।',
  "The email was not added: this customer has an account, so only the customer can add it. They do that in the shop, under Profile & Security. Did they forget the password? Then the Owner uses the card “Forgot the password, no email” on this customer's page.":
    'ইমেইল যোগ হয়নি: এই গ্রাহকের অ্যাকাউন্ট আছে, তাই শুধু গ্রাহক নিজে এটি যোগ করতে পারেন। ওয়েবসাইটে লগইন করে "প্রোফাইল ও নিরাপত্তা" পেজ থেকে যোগ করতে হবে। পাসওয়ার্ড ভুলে গেছেন? তাহলে মালিক এই গ্রাহকের পেজে “পাসওয়ার্ড ভুলে গেছেন, ইমেইল নেই” কার্ডটি ব্যবহার করবেন।',
  "The email was not changed: this customer signs in with Google, and the email comes from there.":
    "ইমেইল বদলানো হয়নি: এই গ্রাহক Google দিয়ে লগইন করেন, ইমেইলটি সেখান থেকেই আসে।",
  "This customer signs in with this mobile number, so it cannot be changed here. Ask the customer to register again with the new number, or contact a developer.":
    "এই গ্রাহক এই মোবাইল নম্বর দিয়ে লগইন করেন, তাই এখানে এটি বদলানো যায় না। গ্রাহককে নতুন নম্বর দিয়ে আবার অ্যাকাউন্ট খুলতে বলুন, অথবা ডেভেলপারকে জানান।",
  // api/admin/orders/[id]/use-reserved-pieces, workflows/orders/mark-short-order.ts (issue 2169)
  "Nothing was changed: this order does not need pieces reserved for another order, or there are not enough of them.":
    "কিছু বদলানো হয়নি: এই অর্ডারের জন্য অন্য অর্ডারের রিজার্ভ করা পণ্য লাগবে না, অথবা যথেষ্ট পণ্য নেই।",
  "Nothing was missing on this order.": "এই অর্ডারে কোনো পণ্য কম ছিল না।",
  // workflows/staff/support-access.ts (issue 291)
  "Support access is for accounts with the Developer role only.":
    "সাপোর্ট অ্যাক্সেস শুধু ডেভেলপার রোলের অ্যাকাউন্টে দেওয়া যায়।",
  "This account already has support access: end it first to give a new one.":
    "এই অ্যাকাউন্টে সাপোর্ট অ্যাক্সেস আগে থেকেই চালু আছে। নতুন করে দিতে আগে সেটি শেষ করুন।",
  "This account has no support access to end.": "এই অ্যাকাউন্টে এখন কোনো সাপোর্ট অ্যাক্সেস চালু নেই।",
  // src/lib/quotation-link.ts (issue 1786)
  "This quotation has no share link.": "এই কোটেশনের কোনো শেয়ার লিংক নেই।",
  "A cancelled quotation cannot have a new share link.":
    "বাতিল করা কোটেশনের জন্য নতুন শেয়ার লিংক তৈরি করা যায় না।",
  "Only a package builder quotation can have a share link.":
    "শুধু প্যাকেজ বিল্ডারের কোটেশনের শেয়ার লিংক থাকতে পারে।",
  "This invite is no longer waiting. Reload the page.":
    "এই আমন্ত্রণ আর অপেক্ষায় নেই। পেজটি আবার লোড করুন।",
  "You can copy the link of a Sales / Showroom or Warehouse / Stock invite only.":
    "আপনি শুধু সেলস / শোরুম বা ওয়্যারহাউস / স্টক রোলের আমন্ত্রণের লিংক কপি করতে পারেন।",
  "The link could not be copied. Try again, or use another browser.":
    "লিংক কপি করা যায়নি। আবার চেষ্টা করুন, অথবা অন্য ব্রাউজার ব্যবহার করুন।",
  // src/lib/quantity-prices.ts, assertSaneTiers (issue 2415)
  "Bulk prices need a normal price. Set the price first.":
    "পাইকারি দাম দিতে সাধারণ দাম লাগে। আগে সাধারণ দাম দিন।",
  "Each bulk price must start at a higher quantity.":
    "দুটি পাইকারি দাম একই পরিমাণ থেকে শুরু হতে পারে না। প্রতিটি সারিতে আলাদা পরিমাণ দিন।",
  // src/lib/spec-import.ts (issue 2142)
  "Could not be saved. Try this line again later.": "সেভ করা যায়নি। পরে এই লাইনটি আবার চেষ্টা করুন।",
  // src/lib/plain-path.ts (issue 2142)
  "The text has a character that cannot be saved. Type it again instead of pasting it.":
    "লেখায় এমন একটি অক্ষর আছে, যা সেভ করা যায় না। পেস্ট না করে লেখাটি আবার টাইপ করুন।",
  "The data has too many levels inside each other. Use at most 50 levels.":
    "তথ্যে একটির ভেতরে আরেকটি করে অনেক বেশি স্তর আছে। সর্বোচ্চ 50টি স্তর ব্যবহার করুন।",
  "The data has too many parts. Send fewer at a time.":
    "একবারে অনেক বেশি তথ্য পাঠানো হয়েছে। অল্প অল্প করে কয়েকবারে পাঠান।",
  // src/lib/product-import-template.ts (issue 1994)
  "The template cannot be made yet: your shop has no default currency or sales channel. Set them in Settings → Store.":
    "টেমপ্লেটটি এখনো তৈরি করা যাচ্ছে না: আপনার দোকানে ডিফল্ট মুদ্রা বা Sales channel ঠিক করা নেই। Settings → Store পেজে ঠিক করুন।",
  // src/lib/plain-path.ts (issue 2031)
  "Someone else, or the shop itself, is working on this right now. Wait a moment and reload the page. Is it already done? Then do not do it again. If not, try again.":
    "এই মুহূর্তে অন্য কেউ বা শপ নিজেই এটি নিয়ে কাজ করছে। একটু অপেক্ষা করে পেজটি রিলোড করুন। কাজটি কি হয়ে গেছে? তাহলে আবার করবেন না। না হয়ে থাকলে আবার চেষ্টা করুন।",
  "An email is being sent, try again in a minute.":
    "একটি ইমেইল পাঠানো হচ্ছে, এক মিনিট পরে আবার চেষ্টা করুন।",
  "Nothing was erased. This customer started an online payment less than 24 hours ago, and it may still go through. Try again when the 24 hours are over.":
    "কিছুই মোছা হয়নি। এই গ্রাহক গত 24 ঘণ্টার মধ্যে একটি অনলাইন পেমেন্ট শুরু করেছেন, সেটি এখনো সম্পন্ন হতে পারে। 24 ঘণ্টা পার হলে আবার চেষ্টা করুন।",
  "Nothing was erased. A refund of an online payment without an order is not finished, or it is not known whether it was sent. Go to Orders → Order queue and settle that in the list at the top. After that you can erase. A new refund can take 10 minutes to appear there. If it finishes by itself, it does not appear: then just try again.":
    "কিছুই মোছা হয়নি। অর্ডার হয়নি এমন একটি অনলাইন পেমেন্টের রিফান্ড শেষ হয়নি, অথবা সেটি পাঠানো হয়েছে কি না জানা যায়নি। Orders → Order queue পেজে গিয়ে ওপরের তালিকায় আগে এর কাজ শেষ করুন। এরপর তথ্য মুছতে পারবেন। নতুন রিফান্ড ওই তালিকায় আসতে 10 মিনিট লাগতে পারে। রিফান্ডটি নিজে থেকে শেষ হয়ে গেলে তালিকায় আসবে না: তখন শুধু আবার চেষ্টা করুন।",
  "Nothing was erased. This customer paid online, but no order was made. Go to Orders → Order queue and find the payment at the top. Have you sent all the money back? Then press “Record: I have sent this refund”. If the button there is “Done, remove from the list”, write what you did and press that. After that you can erase. A new payment can take 15 minutes to appear. If it is still not there, tell the developer.":
    "কিছুই মোছা হয়নি। এই গ্রাহক অনলাইনে টাকা দিয়েছেন, কিন্তু কোনো অর্ডার তৈরি হয়নি। Orders → Order queue পেজে গিয়ে ওপরের তালিকায় পেমেন্টটি খুঁজুন। পুরো টাকা ফেরত পাঠিয়েছেন? তাহলে “রিফান্ড পাঠিয়েছি, রেকর্ড করুন” চাপুন। সেখানে “কাজ শেষ, তালিকা থেকে সরান” বাটন থাকলে কী করেছেন তা লিখে সেটি চাপুন। এরপর তথ্য মুছতে পারবেন। নতুন পেমেন্ট তালিকায় আসতে 15 মিনিট লাগতে পারে। তারপরও না পেলে ডেভেলপারকে জানান।",
  "Nothing was erased. It is not known whether an online payment of this customer was made. Look it up in the merchant panel. Then go to Orders → Order queue and settle it in the list at the top, until it is no longer there. After that you can erase.":
    "কিছুই মোছা হয়নি। এই গ্রাহকের একটি অনলাইন পেমেন্ট হয়েছে কি না, তা জানা যায়নি। মার্চেন্ট প্যানেলে পেমেন্টটি খুঁজে দেখুন। তারপর Orders → Order queue পেজে গিয়ে ওপরের তালিকায় এর কাজ শেষ করুন, যতক্ষণ না এটি তালিকা থেকে চলে যায়। এরপর তথ্য মুছতে পারবেন।",
  "Nothing was erased. This customer is placing an order right now. Try again in a minute.":
    "কিছুই মোছা হয়নি। এই গ্রাহক এই মুহূর্তে একটি অর্ডার করছেন। এক মিনিট পরে আবার চেষ্টা করুন।",
  "The erase took too long and was stopped. Nothing was erased. Try again later. If it happens again, tell the developer.":
    "মুছতে বেশি সময় লাগায় কাজটি থামানো হয়েছে। কিছুই মোছা হয়নি। পরে আবার চেষ্টা করুন। আবারও এমন হলে ডেভেলপারকে জানান।",
  // src/lib/not-arrived.ts (issue 1965)
  "This parcel is not on its way any more. Open the order again to see its status.":
    "এই পার্সেলটি আর পথে নেই। এখনকার অবস্থা দেখতে অর্ডারটি আবার খুলুন।",
  "The courier still has a booking for this parcel. Cancel it in the courier portal first, then try again.":
    "এই পার্সেলের বুকিং এখনো কুরিয়ারের কাছে আছে। আগে কুরিয়ার পোর্টালে সেটি বাতিল করুন, তারপর আবার চেষ্টা করুন।",
  "A parcel of this order is being booked with a courier right now. Wait two minutes, then try again.":
    "এই অর্ডারের একটি পার্সেল এই মুহূর্তে কুরিয়ারে বুক করা হচ্ছে। দুই মিনিট পরে আবার চেষ্টা করুন।",
  "The stock location where this parcel was packed was deleted. Choose the location the order will be packed from now.":
    "যে স্টক লোকেশনে পার্সেলটি প্যাক করা হয়েছিল, সেটি মুছে ফেলা হয়েছে। এখন কোন লোকেশন থেকে অর্ডারটি প্যাক করবেন, তা বেছে নিন।",
  "This stock location does not exist any more. Choose another one.":
    "এই স্টক লোকেশনটি আর নেই। অন্য একটি বেছে নিন।",
  "Products of this parcel are on a return. Cancel that return first, then try again.":
    "এই পার্সেলের পণ্য একটি রিটার্নে আছে। আগে রিটার্নটি বাতিল করুন, তারপর আবার চেষ্টা করুন।",
  "The order was changed after this parcel left, so this cannot be recorded here. Ask the Owner.":
    "পার্সেলটি পাঠানোর পরে অর্ডারটি বদলানো হয়েছে, তাই এখানে এটি রেকর্ড করা যাচ্ছে না। মালিককে বলুন।",
  // src/lib/return-notice.ts (issue 1835)
  "The message can have at most 500 characters.": "মেসেজ সর্বোচ্চ 500 অক্ষরের হতে পারে।",
  "A message is only for a return the customer asked for, after it was declined or cancelled.":
    "শুধু গ্রাহকের চাওয়া রিটার্নেই মেসেজ দেওয়া যায়, সেটি নাকচ বা বাতিল হওয়ার পর।",
  "Only a return with received products can be marked as finished.":
    "যে রিটার্নের পণ্য পাওয়া গেছে, শুধু সেটিই কাজ শেষ বলে মার্ক করা যায়।",
  "Choose why the rest will never arrive.": "বাকিগুলো কেন আর আসবে না, তা বেছে নিন।",
  "A courier may still have a booking for a parcel of this order. Check the courier portal and cancel it there if needed. Then confirm it here before your own team brings the parcel.":
    "এই অর্ডারের একটি পার্সেলের বুকিং কুরিয়ারের কাছে এখনো থাকতে পারে। আগে কুরিয়ার পোর্টালে দেখুন, দরকার হলে সেখানে বাতিল করুন। তারপর এখানে নিশ্চিত করে নিজেদের টিম দিয়ে পাঠান।",
  "A parcel your own team brings has no tracking number. Leave it out.":
    "নিজেদের টিম যে পার্সেল নিয়ে যায় তার কোনো ট্র্যাকিং নম্বর নেই। ঘরটি ফাঁকা রাখুন।",
  // The courier messages of lib/courier-api/booking.ts (COD_UNSURE and the ones after it).
  "It is not certain how much cash this parcel must collect: another parcel of this order was cancelled, returned, booked in test mode or got no clear answer, or the order's total or payment changed. Is cash from an earlier parcel in the shop, but not recorded yet? Record it first, then try again. If not, check with the office, then book this parcel by hand with the right amount.":
    "এই পার্সেলে কত টাকা ক্যাশ নিতে হবে তা নিশ্চিত নয়: এই অর্ডারের আরেকটি পার্সেল বাতিল হয়েছে, ফেরত এসেছে, টেস্ট মোডে বুক হয়েছে বা সেটি নিয়ে কুরিয়ারের স্পষ্ট উত্তর পাওয়া যায়নি, অথবা অর্ডারের মোট টাকা বা পেমেন্ট বদলেছে। আগের কোনো পার্সেলের টাকা দোকানে এসেছে, কিন্তু এখনো রেকর্ড হয়নি? আগে সেটি রেকর্ড করুন, তারপর আবার চেষ্টা করুন। তা না হলে অফিসের সাথে কথা বলে নিন, তারপর সঠিক টাকার অঙ্ক দিয়ে পার্সেলটি নিজে বুক করুন।",
  "An earlier parcel of this order was cancelled here but may still be at the courier. Check the courier portal before booking again.":
    "এই অর্ডারের আগের একটি পার্সেল এখানে বাতিল করা হয়েছে, কিন্তু কুরিয়ারের কাছে এখনো থাকতে পারে। আবার বুক করার আগে কুরিয়ার পোর্টালে দেখে নিন।",
  "This parcel has a test booking that was not finished. Click the courier's Book button to finish it, or cancel this parcel here and pack it again.":
    "এই পার্সেলের একটি টেস্ট বুকিং শেষ হয়নি। শেষ করতে কুরিয়ারের বুক করার বাটনে ক্লিক করুন, অথবা এখানে এই পার্সেলটি বাতিল করে আবার প্যাক করুন।",
  "The courier was switched between test and live mode since this page was opened. Nothing was booked: check the button and click it again.":
    "এই পেজ খোলার পর কুরিয়ারটি টেস্ট ও লাইভ মোডের মধ্যে বদলানো হয়েছে। কিছুই বুক হয়নি: বাটনটি দেখে নিয়ে আবার ক্লিক করুন।",
  "This parcel was booked while the courier was in the other mode (test or live). Switch the mode back to go on with it, or handle it by hand on the courier's website.":
    "কুরিয়ার অন্য মোডে (টেস্ট বা লাইভ) থাকার সময় এই পার্সেলটি বুক হয়েছিল। কাজ চালিয়ে যেতে কুরিয়ারটি আগের মোডে ফিরিয়ে নিন, অথবা কুরিয়ারের ওয়েবসাইটে গিয়ে কাজটি করুন।",
  "The courier gave no clear answer. The parcel may or may not be cancelled: check it on the courier's website.":
    "কুরিয়ারের কাছ থেকে স্পষ্ট উত্তর পাওয়া যায়নি। পার্সেলটি বাতিল হয়েও থাকতে পারে, নাও হতে পারে: কুরিয়ারের ওয়েবসাইটে দেখে নিন।",
  "This parcel is being booked with a courier right now. Wait two minutes, open the order again, and mark it shipped by hand only if it was not booked.":
    "এই পার্সেলটি এখনই কুরিয়ারে বুক হচ্ছে। দুই মিনিট অপেক্ষা করে অর্ডারটি আবার খুলুন। বুক না হয়ে থাকলে তবেই ট্র্যাকিং নম্বর লিখে “কুরিয়ারে দেওয়া হয়েছে বলে মার্ক করুন” বাটনে ক্লিক করুন।",
  // Parcel events: lib/parcel-events.ts and the events route (issue 483)
  "This parcel is cancelled.": "এই পার্সেলটি বাতিল হয়েছে।",
  "This is a test booking: only a note for staff can be added.":
    "এটি টেস্ট বুকিং: শুধু স্টাফের জন্য নোট লেখা যাবে।",
  "This parcel is already delivered: only a note can be added.":
    "এই পার্সেলটি ডেলিভারি হয়ে গেছে: এখন শুধু নোট লেখা যাবে।",
  "The courier reports the status of this parcel: only a note can be added.":
    "এই পার্সেলের স্ট্যাটাস কুরিয়ার থেকে নিজে থেকেই আসে: এখানে শুধু নোট লেখা যাবে।",
  "Mark the parcel as sent first. Until then only a note can be added.":
    "আগে পার্সেলটি পাঠানো হয়েছে বলে মার্ক করুন। তার আগে শুধু নোট লেখা যাবে।",
  "This was already entered for about the same time.": "প্রায় একই সময়ের জন্য এটি আগেই লেখা হয়েছে।",
  "This form was already saved. Look at the parcel's updates above; if something is missing, enter it again.":
    "এই ফর্মটি আগেই একবার সেভ হয়েছে। ওপরে পার্সেলের আপডেটগুলো দেখুন; কিছু বাদ পড়ে থাকলে আবার লিখুন।",
  "The time cannot be in the future.": "ভবিষ্যতের সময় দেওয়া যাবে না।",
  "The time cannot be before the parcel was packed.": "পার্সেল প্যাক করার আগের সময় দেওয়া যাবে না।",
  "This parcel is already shipped or cancelled.":
    "এই পার্সেলটি আগেই কুরিয়ারে দেওয়া হয়েছে বা বাতিল হয়েছে।",
  "The delivery address has no valid mobile number. Book this parcel by hand.":
    "ডেলিভারির ঠিকানায় সঠিক মোবাইল নম্বর নেই। পার্সেলটি কুরিয়ারের ওয়েবসাইটে বুক করুন।",
  "This courier is not set up for booking from here. Book by hand.":
    "এই কুরিয়ার এখান থেকে বুক করার জন্য সেট করা হয়নি। কুরিয়ারের ওয়েবসাইটে বুক করুন।",
  "This courier cannot cancel a parcel from here. Cancel it on its website.":
    "এই কুরিয়ারের পার্সেল এখান থেকে বাতিল করা যায় না। কুরিয়ারের ওয়েবসাইটে বাতিল করুন।",
  "Fulfilment not found": "পার্সেলটি পাওয়া যায়নি। পেজটি রিফ্রেশ করে আবার দেখুন।",
  // lib/courier-api/ecourier.ts
  "eCourier's API books only parcels with an amount to collect. Book this one in the eCourier panel and enter its tracking number by hand.":
    "এখান থেকে eCourier-এ শুধু সেই পার্সেল বুক করা যায় যেটিতে ক্যাশ নিতে হবে। এটি eCourier-এর ওয়েবসাইটে বুক করুন, তারপর অর্ডারের পেজে ট্র্যাকিং নম্বর দিন।",
  [FALLBACK]: "কিছু একটা সমস্যা হয়েছে। আবার চেষ্টা করুন।",
  "Your role does not allow this.": "আপনার রোলে এটি করা যায় না।",
  "Only the Owner can do this.": "শুধু মালিক এটি করতে পারেন।",
  // lib/parcel-link-text.ts
  [PARCEL_LINK_REFUSED]:
    "কিছু সেভ হয়নি: এই ট্র্যাকিং লিংকটি https:// দিয়ে শুরু হয়নি, অথবা এটি এমন কোনো কুরিয়ারের ওয়েবসাইটের নয়, যার লিংক Settings → Business & legal → কুরিয়ার ট্যাবে সেভ করা আছে। লিংকটি ঠিক করুন, অথবা ঘরটি ফাঁকা রাখুন। কুরিয়ারের লিংক কি সেখানে এখনো সেভ করা নেই? মালিককে যোগ করতে বলুন।",
  [PARCEL_NUMBER_ADDRESS]:
    "কিছু সেভ হয়নি: ট্র্যাকিং নম্বরের ঘরে ওয়েব ঠিকানা দেওয়া যাবে না। শুধু নম্বরটি লিখুন।",
  [COURIER_NAME_ADDRESS]:
    "কিছু সেভ হয়নি: কুরিয়ারের নামে ওয়েব ঠিকানা দেওয়া যাবে না। আপনি ওয়েব ঠিকানা লিখতে না চাইলে ডটের পরে একটি স্পেস দিন।",
  // lib/tax-setting-text.ts
  [TAX_OWNER_ONLY]:
    "কিছুই সেভ হয়নি। ভ্যাটের সেটিংস (দামের মধ্যে ভ্যাট ধরা আছে কি না, আর ভ্যাট নিজে থেকে যোগ হবে কি না), শপের মুদ্রাগুলো এবং রিজিয়নের মুদ্রা ও দেশ শুধু মালিক বদলাতে পারেন। এগুলো যেমন আছে তেমনই রাখুন, অথবা মালিককে বলুন।",
  [TAX_BUSY]: "কিছু সেভ হয়নি: ভ্যাটের সেটিংসের আরেকটি সেভ এখনো চলছে। একটু পরে আবার চেষ্টা করুন।",
  [CURRENCY_LIST_REFUSED]:
    "কিছু সেভ হয়নি: তালিকায় একই মুদ্রা দুইবার আছে, অথবা কোনো মুদ্রার কোডে স্পেস আছে।",
  // lib/api-key-revoke.ts
  "Not revoked: a key is revoked at once, without a time. Leave out “revoke_in”.":
    "বাতিল হয়নি: API কী সাথে সাথেই বাতিল হয়, পরের কোনো সময় দেওয়া যায় না। “revoke_in” বাদ দিন।",
  "This staff account is switched off. Ask the Owner.": "এই স্টাফ অ্যাকাউন্টটি বন্ধ আছে। মালিককে বলুন।",
  [`${TWO_FACTOR} Set it up in your profile first.`]:
    "আপনার রোলে টু-ফ্যাক্টর বাধ্যতামূলক। আগে আপনার প্রোফাইলে সেটআপ করুন।",
  [`${TWO_FACTOR} Sign in again with a code.`]:
    "আপনার রোলে টু-ফ্যাক্টর বাধ্যতামূলক। কোড দিয়ে আবার লগইন করুন।",
  "This cannot be switched on yet: the server is not ready for two-factor authentication. Tell our support.":
    "এটি এখনো চালু করা যাবে না: সার্ভার টু-ফ্যাক্টরের জন্য তৈরি নয়। আমাদের সাপোর্টকে জানান।",
  "Set up two-factor authentication for yourself first and sign in with a code. Then you can require it for the Owner role.":
    "আগে নিজের টু-ফ্যাক্টর সেটআপ করে কোড দিয়ে লগইন করুন। তারপর মালিকের রোলে এটি বাধ্যতামূলক করা যাবে।",
  'You cannot remove your own two-factor setup here. Use "Disable" in your profile.':
    'নিজের টু-ফ্যাক্টর সেটআপ এখান থেকে মুছে ফেলা যায় না। আপনার প্রোফাইলে "Disable" চাপুন।',
  'No new recovery codes were made: they are shown only once, during setup. To get new ones, press "Disable" under "Two-factor authentication" in your profile, type a code from the app, then set up two-factor authentication again. No phone any more? Ask another Owner to remove the setup.':
    'নতুন রিকভারি কোড তৈরি হয়নি: কোডগুলো শুধু একবার, সেটআপের সময় দেখানো হয়। নতুন কোড পেতে আপনার প্রোফাইলে "Two-factor authentication"-এর নিচে "Disable" চাপুন, অ্যাপের একটি কোড লিখুন, তারপর টু-ফ্যাক্টর আবার সেটআপ করুন। ফোনটি আর নেই? অন্য কোনো মালিককে সেটআপটি মুছে দিতে বলুন।',
  "This person has not set up two-factor authentication.": "তিনি এখনো টু-ফ্যাক্টর সেটআপ করেননি।",
  "Your session has ended. Sign in again.": "আপনার সেশন শেষ হয়ে গেছে। আবার লগইন করুন।",
  "This account has no role yet. Ask the Owner to assign one.":
    "এই অ্যাকাউন্টে এখনো রোল দেওয়া হয়নি। মালিককে একটি রোল দিতে বলুন।",
  "You cannot switch off your own account.": "নিজের অ্যাকাউন্ট নিজে বন্ধ করা যায় না।",
  "The shop needs an active Owner: give another user the Owner role first.":
    "দোকানে একজন সক্রিয় মালিক থাকতে হবে: আগে অন্য কাউকে মালিকের রোল দিন।",
  "A default role cannot be changed or deleted. Duplicate it and change the copy.":
    "ডিফল্ট রোল বদলানো বা মুছে ফেলা যায় না। রোলটি ডুপ্লিকেট করে কপিটি বদলান।",
  "The Owner and Developer roles cannot be duplicated.": "মালিক ও ডেভেলপার রোল ডুপ্লিকেট করা যায় না।",
  "Another role already has this name, in English or Bangla. Choose a different name.":
    "ইংরেজি বা বাংলায় এই নামে আরেকটি রোল আছে। অন্য একটি নাম দিন।",
  "This name has characters that cannot be used. Type it yourself with ordinary letters or numbers instead of pasting it.":
    "এই নামে এমন অক্ষর আছে যা ব্যবহার করা যায় না। পেস্ট না করে সাধারণ অক্ষর বা সংখ্যা দিয়ে নামটি নিজে লিখুন।",
  "A “View” permission is missing. Switch on “View” as well for everything this role may create or change, then save again.":
    "একটি দেখার অনুমতি বাদ আছে। এই রোল যা যা তৈরি বা পরিবর্তন করতে পারে, সেগুলোর দেখার অনুমতিও চালু করুন, তারপর আবার সেভ করুন।",
  "Only a default role can be put back to its default.": "শুধু ডিফল্ট রোল ডিফল্টে ফিরিয়ে নেওয়া যায়।",
  "Someone still has this role. Give them another role first.":
    "কারও এখনো এই রোল আছে। আগে তাঁকে অন্য রোল দিন।",
  "An invite with this role is still waiting. Cancel the invite first.":
    "এই রোলের একটি আমন্ত্রণ এখনো অপেক্ষায় আছে। আগে আমন্ত্রণটি বাতিল করুন।",
  "You can give only the Sales / Showroom or Warehouse / Stock role.":
    "আপনি শুধু সেলস / শোরুম বা ওয়্যারহাউস / স্টক রোল দিতে পারেন।",
  "A metrics refresh is already running.": "একটি মেট্রিক্স রিফ্রেশ ইতিমধ্যে চলছে।",
  "Choose a start and end date (YYYY-MM-DD), at most a year apart.":
    "শুরু ও শেষের তারিখ বেছে নিন, দুটির মধ্যে সর্বোচ্চ এক বছর।",
  "Only a notified or failed alert can be re-armed":
    "শুধু জানানো হয়েছে বা ইমেইল যায়নি এমন অ্যালার্ট আবার চালু করা যায়।",
  "This customer is already waiting for this product":
    "এই গ্রাহক ইতিমধ্যে এই পণ্যের জন্য অপেক্ষায় আছেন।",
  "Metrics were refreshed in the last 5 minutes. Try again later.":
    "গত 5 মিনিটের মধ্যে মেট্রিক্স রিফ্রেশ হয়েছে। একটু পরে আবার চেষ্টা করুন।",
  "The keyword list can have at most 50 keywords.":
    "কীওয়ার্ডের তালিকায় সর্বোচ্চ 50টি কীওয়ার্ড থাকতে পারে।",
  "The storefront address is not set, so the sitemaps could not be read.":
    "স্টোরফ্রন্টের ঠিকানা নেই, তাই সাইটম্যাপ পড়া যায়নি।",
  "The sitemap could not be read.": "সাইটম্যাপ পড়া যায়নি।",
  "A sitemap count is already running.": "একটি সাইটম্যাপ গণনা ইতিমধ্যে চলছে।",
  "A report is already running.": "একটি রিপোর্ট ইতিমধ্যে চলছে।",
  // api/admin/customers/[id]/erase and lib/personal-data.ts (issue 223)
  "This customer still has open returns, warranties or amounts. Read them and confirm first.":
    "এই গ্রাহকের রিটার্ন, ওয়ারেন্টি বা টাকার হিসাব এখনো চলমান। আগে এগুলো দেখে নিশ্চিত করুন।",
  "Nothing was erased. This order has a customer now, or its personal data was already erased. Reload the page.":
    "কিছুই মোছা হয়নি। এই অর্ডারে এখন একজন গ্রাহক যুক্ত আছেন, অথবা এর ব্যক্তিগত তথ্য আগেই মুছে ফেলা হয়েছে। পেজটি আবার লোড করুন।",
  "This customer's personal data was already erased. Reload the page.":
    "এই গ্রাহকের ব্যক্তিগত তথ্য আগেই মুছে ফেলা হয়েছে। পেজটি আবার লোড করুন।",
  "The customer withdrew the request, or it was closed. Nothing was erased.":
    "গ্রাহক অনুরোধটি ফিরিয়ে নিয়েছেন, অথবা এটি বন্ধ করা হয়েছে। কিছুই মোছা হয়নি।",
  "The customer has asked for this meanwhile. Reload the page and check the request.":
    "এর মধ্যে গ্রাহক নিজেই অনুরোধ করেছেন। পেজটি রিলোড করে অনুরোধটি দেখুন।",
  "This request is not open any more.": "এই অনুরোধটি আর চলমান নেই।",
  // src/lib/payments/open-sessions.ts
  "Switch this connection off and save first.": "আগে এই সংযোগটি বন্ধ করে সেভ করুন।",
  // src/modules/integrations/catalog.ts
  "The sender name can have at most 70 characters.": "প্রেরকের নাম সর্বোচ্চ 70 অক্ষরের হতে পারে।",
  "Write the sender name in normal letters, without line breaks or hidden characters.":
    "প্রেরকের নাম সাধারণ অক্ষরে লিখুন; নতুন লাইন বা লুকানো অক্ষর দেওয়া যাবে না।",
  "The reply-to email is too long: at most 64 characters before the @, and 254 in all.":
    "উত্তর পাঠানোর ইমেইল বেশি লম্বা: @-এর আগে সর্বোচ্চ 64 অক্ষর, সব মিলিয়ে সর্বোচ্চ 254 অক্ষর।",
  // src/api/admin/integrations/[slug]/secrets/[field]/route.ts
  "This connection is in use. Save a new key instead, or empty one of its required text boxes and save first.":
    "এই সংযোগটি চালু আছে। বদলে নতুন কী সেভ করুন, অথবা আগে একটি আবশ্যক লেখার ঘর ফাঁকা করে সেভ করুন।",
  // The public staff name (issue 1736): api/admin/reviews/helpers.ts, lib/comparisons.ts
  "Add your name (up to 80 characters) in your profile first: the product page shows it with the answer.":
    "আগে আপনার প্রোফাইলে নাম দিন (সর্বোচ্চ 80 অক্ষর): পণ্যের পেজে উত্তরের সাথে এটি দেখায়।",
  "The name in your profile cannot be an email address or a user id: the product page shows it with the answer.":
    "আপনার প্রোফাইলের নাম ইমেইল ঠিকানা বা ইউজার আইডি হতে পারবে না: পণ্যের পেজে উত্তরের সাথে এটি দেখায়।",
  "The author name cannot be an email address or a user id: customers see it.":
    "লেখকের নাম ইমেইল ঠিকানা বা ইউজার আইডি হতে পারবে না: গ্রাহকরা এটি দেখেন।",
  // src/lib/connector-lock.ts
  "Someone else is changing this integration right now. Nothing was saved. Try again in a moment.":
    "এই মুহূর্তে অন্য কেউ এই ইন্টিগ্রেশন পরিবর্তন করছেন। কিছু সেভ হয়নি। একটু পরে আবার চেষ্টা করুন।",
  "This integration was changed while the test ran. Test it again.":
    "টেস্ট চলার সময় এই ইন্টিগ্রেশনটি পরিবর্তন করা হয়েছে। আবার টেস্ট করুন।",
  // src/lib/builder-settings.ts (issue 606)
  "A glass door needs a U-bracket, and this product's Bracket type is not set to U.":
    "কাচের দরজায় U-ব্র্যাকেট লাগে, কিন্তু এই পণ্যের ব্র্যাকেটের ধরন U দেওয়া নেই।",
  // src/workflows/settings/update-shop-setting.ts (issue 606)
  "Someone else changed these settings after you opened them. Press Cancel to load the new ones, then make your change again.":
    "আপনি খোলার পরে অন্য কেউ এই সেটিংস বদলেছেন। নতুন সেটিংস দেখতে “বাতিল” বাটনে চাপুন, তারপর আপনার পরিবর্তনটি আবার করুন।",
  // src/lib/builder/attribute-rules.ts (issue 606)
  "Your role cannot change the door fields of a product. Ask the Owner if you need it.":
    "আপনার রোলে পণ্যের দরজার ঘরগুলো বদলানো যায় না। দরকার হলে মালিককে বলুন।",
  // src/lib/rbac/product-write.ts (issue 287)
  "Nothing was saved: your role cannot change prices, or whether a product is sold by the piece or by the metre. It needs the permission “Change selling prices”. Ask the Owner if you need it.":
    "কিছু সেভ হয়নি: আপনার রোলে দাম বদলানো যায় না। পণ্য পিস হিসেবে না মিটার হিসেবে বিক্রি হবে, তা-ও বদলানো যায় না। এর জন্য “বিক্রির দাম বদলানো” অনুমতি লাগে। দরকার হলে মালিককে বলুন।",
  "Nothing was saved: your role cannot change stock settings. It needs the permission “Adjust and count stock”. Ask the Owner if you need it.":
    "কিছু সেভ হয়নি: আপনার রোলে স্টকের সেটিংস বদলানো যায় না। এর জন্য “স্টক সমন্বয় ও গণনা করা” অনুমতি লাগে। দরকার হলে মালিককে বলুন।",
  "Nothing was saved: your role cannot change prices, stock settings, or whether a product is sold by the piece or by the metre. It needs the permissions “Change selling prices” and “Adjust and count stock”. Ask the Owner if you need them.":
    "কিছু সেভ হয়নি: আপনার রোলে দাম ও স্টকের সেটিংস বদলানো যায় না। পণ্য পিস হিসেবে না মিটার হিসেবে বিক্রি হবে, তা-ও বদলানো যায় না। এর জন্য “বিক্রির দাম বদলানো” ও “স্টক সমন্বয় ও গণনা করা” অনুমতি লাগে। দরকার হলে মালিককে বলুন।",
  // src/lib/price-margin-text.ts (issue 2435)
  [NEEDS_COST_VIEW]:
    "সেভ হয়নি। আপনার রোলে কেনা দাম দেখা যায় না, তাই কেনা দাম দেওয়া আছে এমন পণ্যে নতুন বা আগের চেয়ে কম দাম দেওয়া যায় না। মালিক বা ম্যানেজারকে বলুন।",
  [ORDER_NEEDS_COST_VIEW]: ORDER_NEEDS_COST_VIEW_BN,
  [`${ORDER_NEEDS_COST_VIEW} ${MORE_PIECES}`]: `${ORDER_NEEDS_COST_VIEW_BN} ${MORE_PIECES_BN}`,
  [`${ORDER_NEEDS_COST_VIEW} ${FEWER_PIECES}`]: `${ORDER_NEEDS_COST_VIEW_BN} ${FEWER_PIECES_BN}`,
  [`${ORDER_NEEDS_COST_VIEW} ${MORE_PIECES} ${FEWER_PIECES}`]: `${ORDER_NEEDS_COST_VIEW_BN} ${MORE_PIECES_BN} ${FEWER_PIECES_BN}`,
  [BELOW_ZERO]:
    "সেভ হয়নি: টাকার অঙ্ক 0-এর নিচে হতে পারে না। ছাড় দিতে শুধু এই অর্ডারে পণ্যটির দাম কমিয়ে লিখুন, অথবা কুপন ব্যবহার করুন।",
  [NOT_CONVERTED]:
    "ড্রাফটটি অর্ডারে বদলানো হয়নি: একটি টাকার অঙ্ক 0-এর নিচে। ড্রাফট থেকে সেই আইটেম বা ডেলিভারি সরিয়ে দিন, তারপর আবার “Convert to order” চাপুন।",
  [OTHER_CURRENCY]: "সেভ হয়নি: অর্ডার শুধু টাকায় (BDT) করা যায়।",
  [TOO_MANY_PRICES]:
    "কিছু সেভ হয়নি। একটি ভ্যারিয়েন্টের নিজের সর্বোচ্চ 50টি দাম থাকতে পারে, আর একটি প্রাইস লিস্টে তার সর্বোচ্চ 50টি দাম।",
  [PRICE_TWICE]: "কিছু সেভ হয়নি। এই দামগুলোর একটি একই সেভে দুইবার আছে। পেজটি আবার লোড করুন।",
  [PRICE_NOT_HERE]:
    "কিছু সেভ হয়নি। এই দামগুলোর একটি আর নেই, অথবা সেটি অন্য কিছুর দাম। পেজটি আবার লোড করুন।",
  [RESTRICTED_PRICES]:
    "কিছু সেভ হয়নি। এই ভ্যারিয়েন্টের অন্তত একটি পাইকারি দাম শুধু একটি কাস্টমার গ্রুপ বা একটি রিজিয়নের জন্য। পেজটি আবার লোড করুন: কী করতে হবে, তা তখন কার্ডে লেখা থাকবে।",
  [RULED_PRICE]:
    "কিছু সেভ হয়নি। আপনি এমন একটি দাম বদলেছেন, যা শুধু একটি কাস্টমার গ্রুপ বা একটি রিজিয়নের জন্য। এমন দাম এখানে বদলানো যায় না, শুধু মোছা যায়। সেভ করা দামগুলো দেখতে পেজটি আবার লোড করুন। একটি গ্রুপের জন্য আলাদা দাম রাখতে চাইলে মালিক বা আমাদের সাপোর্টকে বলুন।",
  // src/lib/variant-price-lock.ts
  "Another save of these prices is still running. Try again in a moment.":
    "এই দামগুলোর আরেকটি সেভ এখনো চলছে। একটু পরে আবার চেষ্টা করুন।",
  // src/lib/product-photo-lock.ts (issue 2480), product-stale-write.ts (issue 2482)
  [PHOTOS_BUSY_MESSAGE]:
    "কিছু সেভ হয়নি: এই পণ্যের ছবিতে আরেকটি পরিবর্তন এখনো চলছে। একটু পরে পেজটি আবার লোড করুন, তারপর আপনার পরিবর্তনটি আবার করুন।",
  // src/lib/product-photo-lock.ts, media.ts (issue 2489)
  [PHOTO_DELETED_MESSAGE]:
    "কিছু সেভ হয়নি: এই ছবিগুলোর একটি মিডিয়া লাইব্রেরি থেকে মুছে ফেলা হয়েছে। পেজটি আবার লোড করুন, তারপর অন্য একটি ছবি বেছে নিন।",
  [PHOTO_FILE_BUSY_MESSAGE]:
    "কিছু সেভ হয়নি: এই ছবিগুলোর একটি এই মুহূর্তে আরেকটি সেভে বা ইমপোর্টে ব্যবহার হচ্ছে, অথবা মুছে ফেলা হচ্ছে। পেজটি খোলা রাখুন, কয়েক মিনিট পরে আবার চেষ্টা করুন।",
  [FILE_BUSY_MESSAGE]:
    "কিছু মোছা হয়নি: যে পণ্যে এই ফাইলটি আছে, সেটি এই মুহূর্তে সেভ হচ্ছে। একটু পরে আবার চেষ্টা করুন।",
  [PRODUCT_CHANGED_MESSAGE]:
    "আপনি এডিট করার সময় পণ্যটি বদলে গেছে। পেজটি আবার লোড করে দেখুন। দরকার হলে আপনার বদলটি আবার করে সেভ করুন।",
  // src/lib/record-version.ts (issue 2429)
  [PROMOTION_BUSY_MESSAGE]: "এই প্রমোশনের আরেকটি সেভ এখনো চলছে। একটু পরে আবার চেষ্টা করুন।",
  "This promotion changed while you were editing. Load it again, check and save again.":
    "আপনি এডিট করার সময় প্রমোশনটি বদলে গেছে। পেজটি আবার লোড করে দেখুন। দরকার হলে আপনার বদলটি আবার করে সেভ করুন।",
  "This price list changed while you were editing. Load it again, check and save again.":
    "আপনি এডিট করার সময় প্রাইস লিস্টটি বদলে গেছে। পেজটি আবার লোড করে দেখুন। দরকার হলে আপনার বদলটি আবার করে সেভ করুন।",
  // src/lib/stock-lock.ts (issue 1622)
  "Someone else is changing this stock right now. Try again in a moment.":
    "এই মুহূর্তে অন্য কেউ এই স্টক পরিবর্তন করছেন। একটু পরে আবার চেষ্টা করুন।",
  // src/lib/stock-count.ts (issue 1726)
  "Stock has changed since the preview. Count the products that were sold or received again, then upload.":
    "প্রিভিউ করার পরে স্টক বদলেছে। যেসব পণ্য বিক্রি হয়েছে বা এসেছে সেগুলো আবার গুনে আপলোড করুন।",
  // src/lib/stock-edit-check.ts (issue 1813)
  "The quantity must be a whole number from 0 to 1,000,000.":
    "পরিমাণ 0 থেকে 10,00,000 এর মধ্যে একটি পূর্ণ সংখ্যা হতে হবে।",
  // src/workflows/stock/transfer-stock.ts (issue 317) and the location rule in src/lib/rbac/guard.ts
  "An earlier try of this transfer went through with other values. Nothing was moved now. Reload the page and check the stock before you transfer more.":
    "এই স্থানান্তরটি আগের চেষ্টায় অন্য তথ্য দিয়ে হয়ে গেছে। এখন কোনো স্টক সরানো হয়নি। আরও স্টক সরানোর আগে পেজটি রিলোড করে স্টক দেখে নিন।",
  // src/workflows/stock/expected-restock.ts (issue 319)
  "This record is already received and can no longer be changed.":
    "এই স্টক আগেই বুঝে নেওয়া হয়েছে, এটি আর বদলানো যায় না।",
  "This record is already cancelled and can no longer be changed.":
    "এই আসন্ন স্টক আগেই বাতিল করা হয়েছে, এটি আর বদলানো যায় না।",
  "This record was changed meanwhile. Reload the page.":
    "এর মধ্যে এই রেকর্ডটি বদলে গেছে। পেজটি রিলোড করুন।",
  "Pick two different locations.": "দুটি আলাদা লোকেশন বেছে নিন।",
  "Stock location not found.": "স্টক লোকেশনটি পাওয়া যায়নি।",
  "Product variant not found": "পণ্যটি পাওয়া যায়নি।",
  "This product's stock is not tracked, so it cannot be transferred.":
    "এই পণ্যের স্টক হিসাব রাখা হয় না, তাই এটি স্থানান্তর করা যায় না।",
  "This product is sold as a set: transfer the stock of its parts in Inventory.":
    "এই পণ্যটি সেট হিসেবে বিক্রি হয়: ইনভেন্টরি থেকে এর অংশগুলোর স্টক স্থানান্তর করুন।",
  "Your role can change stock at your own location only.":
    "আপনার রোলে শুধু নিজের লোকেশনের স্টক বদলানো যায়।",
};

/** A quantity changed in place that somebody else changed first (src/lib/stock-edit-check.ts). */
const STOCK_CHANGED =
  /^This stock changed while you were editing: it is now (-?\d+(?:\.\d+)?)\. Check the number and save again\.$/;

/** The stock there is now, when the server refused a quantity because it had changed; else null. */
export function stockNow(err: unknown): number | null {
  const [, now] = STOCK_CHANGED.exec(errorMessage(err)) ?? [];
  return isConflict(err) && now ? Number(now) : null;
}

/** `marginRefusal` in src/lib/promotion-margin-guard.ts (issue 352). */
export const MARGIN_REFUSAL =
  /^Not saved\. This promotion would sell (\d+) products? below cost plus your minimum margin\./;

/** `belowMarginMessage` in src/lib/price-margin-text.ts (issue 2435). */
const BELOW_MARGIN =
  /^Not saved\. Below cost plus your minimum margin: (.+)\. Only the Owner can set such a price, with a reason: in the Price box on the product's page, or for a bulk price in the Bulk prices card\. Price list: save it as Draft, then switch it on in the Margin card on its page\.$/;
/** A price the Owner may still save, with a reason. */
export const isBelowMargin = (err: unknown) => BELOW_MARGIN.test(errorMessage(err));
/** `orderBelowMarginMessage` in src/lib/price-margin-text.ts. */
const ORDER_BELOW_MARGIN =
  /^Not saved\. Too low for: (.+)\. Only the Owner can sell below cost plus your minimum margin, with a reason\. Give a higher price, or ask the Owner\.( For more pieces at the shop's current price, add the product again as a new item\.)?( The bulk price was for more pieces\. For fewer pieces, remove the item and add the product again as a new item: it then gets the shop's current price for that number\.)?$/;
/** `specialPriceMessage` in src/lib/special-prices.ts (issue 2444). */
const SPECIAL_PRICE =
  /^Not saved\. This save would remove a special price, for example for a customer group or from a certain quantity, of: (.+)\. Change the normal price in the box "Price" on the product's page: the special price stays\. To remove a special price, see "Change a price" in the staff guide or ask our support\.$/;
/**
 * Any refusal for the minimum margin, of a price with a rule (price list page, product save), of a
 * price named twice, or while another save of the promotion or of the product's photos runs: shown longer, and in the chosen language (lib/margin-refusal.ts).
 */
export const isMarginRefusal = (err: unknown) =>
  isBelowMargin(err) ||
  MARGIN_REFUSAL.test(errorMessage(err)) ||
  SPECIAL_PRICE.test(errorMessage(err)) ||
  ORDER_BELOW_MARGIN.test(errorMessage(err)) ||
  errorMessage(err).startsWith(ORDER_NEEDS_COST_VIEW) ||
  [
    BELOW_ZERO,
    NOT_CONVERTED,
    OTHER_CURRENCY,
    NEEDS_COST_VIEW,
    RULED_PRICE,
    PRICE_TWICE,
    PROMOTION_BUSY_MESSAGE,
    PHOTOS_BUSY_MESSAGE,
    PHOTO_FILE_BUSY_MESSAGE,
    PHOTO_DELETED_MESSAGE,
  ].includes(errorMessage(err));

/**
 * Why a save of photos in Medusa's own screens was refused, null for anything else. Of Medusa's
 * forms only those send the version of the product (issue 2482, patches/@medusajs__dashboard), so
 * "this product changed" is about the photos there.
 */
export function photosNotSaved(err: unknown): Text | null {
  const refusals = [PHOTOS_BUSY_MESSAGE, PHOTO_FILE_BUSY_MESSAGE, PHOTO_DELETED_MESSAGE];
  if (refusals.includes(errorMessage(err))) return errorText(err);
  if (errorMessage(err) !== PRODUCT_CHANGED_MESSAGE) return null;
  return {
    en: "Nothing was saved: this product's photos changed while this page was open. Load the page again and repeat your change. Did you choose new photos here? They disappear when you load the page again: choose them once more.",
    bn: "কিছুই সেভ হয়নি: এই পেজ খোলা থাকার সময় পণ্যটির ছবি বদলে গেছে। পেজটি আবার লোড করে আপনার বদলটি আবার করুন। এখানে নতুন ছবি বেছে নিয়েছিলেন? পেজ আবার লোড করলে সেগুলো চলে যাবে, তাই আবার বেছে নিতে হবে।",
  };
}

/** A save refused for the VAT values in it: Medusa's own forms show it in English only. */
export const isTaxRefusal = (err: unknown) =>
  [TAX_OWNER_ONLY, TAX_BUSY, CURRENCY_LIST_REFUSED].includes(errorMessage(err));

/** The shop's name was refused (lib/shop-text-guard.ts); Settings → Store is Medusa's own form too. */
export const isShopTextRefusal = (err: unknown) =>
  /^Nothing was saved: “.+” .*The shop's name and showroom address/.test(errorMessage(err));

/** The names as `namesOf` (src/lib/price-margin-guard.ts) lists them, "and 4 more" in বাংলা. */
const namesBn = (names: string) => names.replace(/ and (\d+) more$/, " এবং আরও $1টি");

/** "2400.5" → "৳2,400.50". Not ./money: the server's typecheck reads this file and cannot take that one. */
const taka = (amount: string) =>
  `৳${Number(amount).toLocaleString("en-IN", {
    minimumFractionDigits: Number.isInteger(Number(amount)) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;

/** Known server messages with a number or name in them (written as the server sends it). */
const KNOWN_BN_WITH_VALUES: [RegExp, (...values: string[]) => string][] = [
  // shopTextRefused in lib/notifications/gate.ts
  [
    /^Nothing was saved: “(.+)” is not on the shop's own website\. The shop's name and showroom address are in every email to customers, so a web address in them can only be the shop's own\. If you did not mean to write a web address, put a space after the full stop\. If a word is stuck to the shop's own address, put a space between them\.$/,
    (address) =>
      `কিছু সেভ হয়নি: “${address}” শপের নিজের ওয়েবসাইটের ঠিকানা নয়। শপের নাম ও শোরুমের ঠিকানা গ্রাহকের প্রতিটি ইমেইলে যায়, তাই সেখানে শুধু শপের নিজের ওয়েব ঠিকানা দেওয়া যায়। আপনি ওয়েব ঠিকানা লিখতে না চাইলে ডটের পরে একটি স্পেস দিন। শপের নিজের ঠিকানার সাথে অন্য লেখা লেগে থাকলে মাঝে একটি স্পেস দিন।`,
  ],
  // addressRefused in lib/notifications/gate.ts
  [
    /^Nothing was saved: “(.+)” is not on the shop's own website\. In a message to customers,/,
    (address) =>
      `কিছু সেভ হয়নি: “${address}” শপের নিজের ওয়েবসাইটের ঠিকানা নয়। গ্রাহককে পাঠানো মেসেজে শুধু শপের নিজের ওয়েব ঠিকানা দিন। অথবা “ভেরিয়েবল” লাইনে { } চিহ্নের ভেতরে _url দিয়ে শেষ হওয়া কোনো লিংক থাকলে সেটি দিন। আপনি ওয়েব ঠিকানা লিখতে না চাইলে ডটের পরে একটি স্পেস দিন। শপের নিজের ঠিকানার সাথে অন্য লেখা লেগে থাকলে মাঝে একটি স্পেস দিন।`,
  ],
  // lib/erase-refusals.ts
  [
    /^Nothing was erased\. The shop still holds online money of order #(\d+) that is not settled\. Go to Orders → Order queue and settle it in the list at the top\. After that you can erase\.( A new payment can take 15 minutes to appear\.)?$/,
    (n, soon) =>
      `কিছুই মোছা হয়নি। অর্ডার #${n}-এর অনলাইন পেমেন্টের কিছু টাকা এখনো শপের কাছে আছে, এর ব্যবস্থা করা হয়নি। Orders → Order queue পেজে গিয়ে ওপরের তালিকায় আগে এর কাজ শেষ করুন। এরপর তথ্য মুছতে পারবেন।${soon ? " নতুন পেমেন্ট তালিকায় আসতে 15 মিনিট লাগতে পারে।" : ""}`,
  ],
  [
    /^Nothing was erased\. A refund of order #(\d+) is not finished, or it is not known whether it was sent\. Go to Orders → Order queue and settle that in the list at the top\. After that you can erase\. A new refund can take 10 minutes to appear there\. If it finishes by itself, it does not appear: then just try again\.$/,
    (n) =>
      `কিছুই মোছা হয়নি। অর্ডার #${n}-এর একটি রিফান্ড শেষ হয়নি, অথবা সেটি পাঠানো হয়েছে কি না জানা যায়নি। Orders → Order queue পেজে গিয়ে ওপরের তালিকায় আগে এর কাজ শেষ করুন। এরপর তথ্য মুছতে পারবেন। নতুন রিফান্ড ওই তালিকায় আসতে 10 মিনিট লাগতে পারে। রিফান্ডটি নিজে থেকে শেষ হয়ে গেলে তালিকায় আসবে না: তখন শুধু আবার চেষ্টা করুন।`,
  ],
  // acceptedTooLate in lib/courier-api/booking.ts
  [
    /^The courier accepted booking (.+)\. Cancel it there\.$/,
    (n) => `কুরিয়ার বুকিং ${n} গ্রহণ করেছে। কুরিয়ারের কাছে এটি বাতিল করুন।`,
  ],
  // The courier's own error comes first, then what to do about it (lib/courier-api/booking.ts).
  [
    /^[\s\S]*The parcel may still have been booked: check the courier portal for reference (.+) before booking again\.$/,
    (n) =>
      `কুরিয়ারের কাছ থেকে স্পষ্ট উত্তর পাওয়া যায়নি। পার্সেলটি বুক হয়েও থাকতে পারে: আবার বুক করার আগে কুরিয়ার পোর্টালে ${n} রেফারেন্সটি খুঁজুন।`,
  ],
  // A courier's own refusal (lib/courier-api/<courier>.ts). After the unclear answer above, which
  // can start with the same words.
  [
    /^(\S+) did not book the parcel\. ([\s\S]+)$/,
    (courier, why) => `${courier} পার্সেলটি বুক করেনি। কারণ: ${why}`,
  ],
  [
    /^(\S+) did not accept the saved (?:keys|token \(wrong or expired\))\. Check (?:them|it) under Settings → Integrations\.$/,
    (courier) =>
      `সেভ করা কী দিয়ে ${courier}-এ ঢোকা যাচ্ছে না। মালিককে সেটিংস → ইন্টিগ্রেশনে দেখতে বলুন।`,
  ],
  [
    /^An earlier booking got no clear answer\. Check the courier portal for reference (.+) before booking again\.$/,
    (n) =>
      `আগের বুকিংয়ের স্পষ্ট উত্তর পাওয়া যায়নি। আবার বুক করার আগে কুরিয়ার পোর্টালে ${n} রেফারেন্সটি খুঁজুন।`,
  ],
  // `alreadyBooked` in lib/courier-api/booking.ts.
  [
    /^This parcel is already booked with a courier \((.+)\)\. Mark it shipped with exactly that tracking number\. To send it another way, cancel it on the courier's website, cancel this parcel here and pack it again\.$/,
    (n) =>
      `এই পার্সেলটি আগেই কুরিয়ারে বুক করা হয়েছে (${n})। ঠিক এই ট্র্যাকিং নম্বর দিয়েই কুরিয়ারে দেওয়া হয়েছে বলে মার্ক করুন। অন্যভাবে পাঠাতে চাইলে কুরিয়ারের ওয়েবসাইটে বাতিল করুন, এখানে এই পার্সেলটি বাতিল করুন, তারপর আবার প্যাক করুন।`,
  ],
  [
    /^Only (\d+) can be moved from this location \(stocked minus reserved\)\.$/,
    (n) => `এই লোকেশন থেকে সর্বোচ্চ ${n}টি স্থানান্তর করা যাবে (মোট স্টক থেকে সংরক্ষিত বাদে)।`,
  ],
  [
    /^One stock change can name at most (\d+) products\. Send it in smaller parts\.$/,
    (n) => `একবারে সর্বোচ্চ ${n}টি পণ্যের স্টক বদলানো যায়। ছোট ছোট ভাগে পাঠান।`,
  ],
  // src/lib/payments/open-sessions.ts
  [
    /^A customer may still be paying\. Try again after (\d+ [A-Z][a-z]{2} \d{4}, \d\d:\d\d)\.$/,
    (time) => `কোনো গ্রাহক হয়তো এখনও পেমেন্ট করছেন। ${bnMonth(time)}-এর পরে আবার চেষ্টা করুন।`,
  ],
  [
    /^You can stop emails for (\d+) addresses an hour\. Try again later\.$/,
    (n) => `এক ঘণ্টায় সর্বোচ্চ ${n}টি ঠিকানার ইমেইল বন্ধ করা যায়। পরে আবার চেষ্টা করুন।`,
  ],
  [
    STOCK_CHANGED,
    (n) => `আপনি বদলানোর সময় এই স্টক বদলে গেছে: এখন ${n}টি আছে। সংখ্যাটি দেখে আবার সেভ করুন।`,
  ],
  [
    BELOW_MARGIN,
    (names) =>
      `সেভ হয়নি। কেনা দাম ও ন্যূনতম মার্জিনের নিচে: ${namesBn(names)}। এমন দাম শুধু মালিক দিতে পারেন, কারণ লিখে: পণ্যের পেজে “দাম” বক্সে, আর পাইকারি দাম হলে “পাইকারি দাম” কার্ডে। প্রাইস লিস্ট হলে আগে Draft করে সেভ করুন, তারপর তার পেজে “মার্জিন” কার্ড থেকে চালু করুন।`,
  ],
  [
    ORDER_BELOW_MARGIN,
    (names, more, fewer) =>
      `সেভ হয়নি। দাম খুব কম: ${namesBn(names)}। কেনা দাম ও ন্যূনতম মার্জিনের নিচে শুধু মালিক বিক্রি করতে পারেন, কারণ লিখে। বেশি দাম দিন, অথবা মালিককে বলুন।${more ? ` ${MORE_PIECES_BN}` : ""}${fewer ? ` ${FEWER_PIECES_BN}` : ""}`,
  ],
  [
    SPECIAL_PRICE,
    (names) =>
      `সেভ হয়নি। এভাবে সেভ করলে এসব পণ্যের বিশেষ দাম মুছে যেত: ${namesBn(names)}। বিশেষ দাম মানে, যেমন, কোনো কাস্টমার গ্রুপের জন্য, বা নির্দিষ্ট পরিমাণ বা তার বেশি কিনলে, আলাদা দাম। সাধারণ দাম বদলান পণ্যের পেজের “দাম” বক্সে: বিশেষ দাম আগের মতোই থাকবে। বিশেষ দাম মুছতে চাইলে স্টাফ গাইডের “দাম বদলানো” অংশ দেখুন, বা আমাদের সাপোর্টকে বলুন।`,
  ],
  [
    MARGIN_REFUSAL,
    (n) =>
      `সেভ হয়নি। এই প্রমোশনে ${n}টি পণ্যের দাম কেনা দাম ও ন্যূনতম মার্জিনের নিচে নেমে যাবে। স্ট্যাটাস Draft করে সেভ করুন। তারপর প্রমোশনের পেজে "মার্জিন" কার্ডে "তবু চালু করুন" চাপুন।`,
  ],
  // src/lib/stock-count.ts (issue 1813)
  [
    /^Line (\d+): more than one location is called "(.+)"\. Nothing was read\./,
    (line, name) =>
      `লাইন ${line}: "${name}" নামে একাধিক লোকেশন আছে। ফাইলের কিছুই নেওয়া হয়নি। শিটের location কলামে লোকেশনের ID লিখুন (Settings → Locations & Shipping-এ লোকেশনটি খুললে পেজের ঠিকানার শেষ অংশ), অথবা লোকেশনগুলোর আলাদা নাম দিন।`,
  ],
  // src/lib/quantity-prices.ts, assertSaneTiers (issue 2415)
  [
    /^Each bulk price must be lower than the one before it \(([\d.]+)\); got ([\d.]+)\.$/,
    (before, got) =>
      `পরিমাণ যত বেশি, প্রতিটির দাম তত কম হতে হবে। প্রথম পাইকারি দামটি সাধারণ দামের চেয়ে কম হতে হবে। আপনি ${taka(got)} দিয়েছেন, কিন্তু এটি ${taka(before)}-এর চেয়ে কম হতে হবে।`,
  ],
  // assertCardFitsNewPrice in src/workflows/pricing/set-variant-shop-price.ts (issue 2350)
  [
    /^This price leaves the card price \((\d+)\) outside (\d+)–(\d+) \(1 to 1\.5 × the cash price\)\. Change or remove the card price first, then set this price\.$/,
    (card, low, high) =>
      `এই দামে কার্ডে দাম (${card}) ${low}–${high} সীমার (নগদ দামের 1 থেকে 1.5 গুণ) বাইরে চলে যায়। আগে কার্ডে দাম বদলান বা মুছুন, তারপর এই দাম সেভ করুন।`,
  ],
  // src/lib/builder-settings.ts (issue 566)
  [
    /^(\S+): this product variant does not exist$/,
    (place) => `${place}: এই পণ্যটি আর নেই। অন্য পণ্য বেছে নিন।`,
  ],
  // src/lib/builder-settings.ts (issue 606): the labels of the `door_part` attribute
  [
    /^(.+) is not marked as "(.+)"\. Set its "Part of a door" value first, or choose another product\.$/,
    (title, part) =>
      `${title}-এর "দরজার অংশ" ঘরে "${DOOR_PART_BN[part!] ?? part}" দেওয়া নেই। আগে সেটি ঠিক করুন, অথবা অন্য পণ্য বেছে নিন।`,
  ],
];

const DOOR_PART_BN: Record<string, string> = {
  "Exit button": "এক্সিট বাটন",
  Lock: "লক",
  "Lock bracket": "লকের ব্র্যাকেট",
  "Power supply": "পাওয়ার সাপ্লাই",
  "Backup battery": "ব্যাকআপ ব্যাটারি",
};

/** A connector's error has the box's key before it: our own sentences name the box themselves. */
const withoutKey = (en: string) => en.replace(/^[a-z\d_]+: ✖ /, "");

function knownBn(message: string): string | undefined {
  const en = withoutKey(message);
  if (KNOWN_BN[en]) return KNOWN_BN[en];
  for (const [pattern, bn] of KNOWN_BN_WITH_VALUES) {
    const found = pattern.exec(en);
    if (found) return bn(...found.slice(1));
  }
  return undefined;
}

/** A server message shown as it is, with its বাংলা when we know it. */
export const knownText = (message: string): Text => {
  const bn = knownBn(message);
  return bn ? { en: withoutKey(message), bn } : { en: message, bn: message };
};

/**
 * The error in both languages for `t()`: known server messages and common statuses get বাংলা;
 * anything else keeps the server's English.
 */
export function errorText(err: unknown): Text {
  const en = errorMessage(err);
  const known = knownText(en);
  if (known.bn !== en) return known;
  const status = err instanceof FetchError ? err.status : undefined;
  if (status === 401) return { en, bn: "আবার লগইন করুন।" };
  if (status === 403) return { en, bn: "আপনার রোলে এটি করা যায় না।" };
  if (status !== undefined && status >= 500) {
    return { en, bn: "সার্ভারে সমস্যা হয়েছে। একটু পরে আবার চেষ্টা করুন।" };
  }
  return { en, bn: en };
}
