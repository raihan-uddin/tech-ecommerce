import type { Text } from "./i18n";
import { formatTaka } from "./money";

/** `GET /admin/orders/:id/parcel-cash`: whole taka; null = not certain. */
export type ParcelCash = {
  parcels: {
    id: string;
    cod_amount: number | null;
    /** The same for a booking in test mode. */
    test_cod_amount?: number | null;
    sent: number | null;
  }[];
  uncollected: number | null;
};

/** What one parcel's courier collects, for the order page; null when the server names no such parcel. */
export function parcelCashText(
  cash: ParcelCash | undefined,
  f: { id: string; delivered_at?: string | null },
  test = false,
): Text | null {
  const found = cash?.parcels.find((x) => x.id === f.id);
  if (!found) return null;
  if (test) {
    const text = amountText({ cod_amount: found.test_cod_amount ?? null, sent: found.sent });
    return { en: `Test booking: ${text.en}`, bn: `টেস্ট বুকিং: ${text.bn}` };
  }
  // Delivered and nothing to collect: no news for staff.
  return f.delivered_at && found.cod_amount === 0 ? null : amountText(found);
}

function amountText(p: Pick<ParcelCash["parcels"][number], "cod_amount" | "sent">): Text {
  if (p.cod_amount === 0 && p.sent) {
    const amount = formatTaka(p.sent);
    return {
      en: `Paid. This parcel was sent out with ${amount}: if it is not delivered yet, tell the courier to collect nothing.`,
      bn: `পেমেন্ট হয়ে গেছে। কিন্তু এই পার্সেলে কুরিয়ারকে ${amount} নিতে বলা ছিল: এখনো ডেলিভারি না হলে কুরিয়ারকে কোনো টাকা না নিতে বলুন।`,
    };
  }
  if (p.cod_amount === 0) return { en: "Collect no cash", bn: "কোনো ক্যাশ নিতে হবে না" };
  if (p.cod_amount !== null) {
    const amount = formatTaka(p.cod_amount);
    return { en: `Cash to collect: ${amount}`, bn: `ক্যাশ নিতে হবে: ${amount}` };
  }
  return p.sent
    ? {
        en: `Cash to collect: check with the office (it was sent out with ${formatTaka(p.sent)})`,
        bn: `ক্যাশ: অফিসে জেনে নিন (পাঠানোর সময় ${formatTaka(p.sent)} নিতে বলা ছিল)`,
      }
    : { en: "Cash to collect: check with the office", bn: "ক্যাশ: অফিসে জেনে নিন" };
}

/** Cash that is due but on no parcel: the one that was to carry it will not, or left without it. */
export function uncollectedText(cash: ParcelCash | undefined): Text | null {
  if (!cash?.uncollected) return null;
  const amount = formatTaka(cash.uncollected);
  return {
    en: `${amount} is still to be collected and no parcel on its way collects it: the parcel that was to do so was cancelled, is coming back, was booked in test mode or was sent out without this amount to collect. Arrange with the customer how to pay it. Record the payment only when the money is in the shop.`,
    bn: `${amount} এখনো নেওয়া বাকি, কিন্তু পথে থাকা কোনো পার্সেল এই টাকা নেবে না: যে পার্সেলের নেওয়ার কথা ছিল সেটি বাতিল হয়েছে, ফেরত আসছে বা টেস্ট মোডে বুক করা হয়েছিল, অথবা সেটি পাঠানোর সময় এই টাকা নিতে বলা হয়নি। গ্রাহক কীভাবে এই টাকা দেবেন, তা তাঁর সাথে কথা বলে ঠিক করুন। টাকা দোকানে পৌঁছালে তবেই পেমেন্ট রেকর্ড করুন।`,
  };
}
