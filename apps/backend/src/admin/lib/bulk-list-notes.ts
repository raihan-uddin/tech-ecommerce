import { shortDate } from "./dates";
import type { Text } from "./i18n";

/** A bulk price list, from GET /admin/variants/:id/quantity-prices (issue 2442). */
export type BulkListInfo = {
  title: string;
  state: "on" | "off" | "ended" | "off_ended";
  starts_at: string | null;
  ends_at: string | null;
  groups: string[];
  limited: boolean;
};

/** For whom, and from or until when: "only for the customer group Dealers, until 31 Jan 2027, 23:59". */
function terms(l: BulkListInfo): Text {
  const whom = l.limited
    ? { en: "only for some customers or one region", bn: "শুধু কিছু গ্রাহক বা একটি রিজিয়নের জন্য" }
    : l.groups.length
      ? {
          en: `only for the customer group${l.groups.length > 1 ? "s" : ""} ${l.groups.join(", ")}`,
          bn: `শুধু ${l.groups.map((g) => `“${g}”`).join(", ")} কাস্টমার গ্রুপের জন্য`,
        }
      : { en: "for every customer", bn: "সব গ্রাহকের জন্য" };
  const from = l.starts_at && {
    en: `from ${shortDate(l.starts_at)}`,
    bn: `${shortDate(l.starts_at, "bn")} থেকে`,
  };
  const until = l.ends_at && {
    en: `until ${shortDate(l.ends_at)}`,
    bn: `${shortDate(l.ends_at, "bn")} পর্যন্ত`,
  };
  const noEnd = { en: "no end date", bn: "শেষ তারিখ নেই" };
  const say = (lang: "en" | "bn") => {
    const when =
      from && until
        ? [`${from[lang]} ${until[lang]}`]
        : [...(from ? [from[lang]] : []), (until || noEnd)[lang]];
    return [whom[lang], ...when].join(", ");
  };
  return { en: say("en"), bn: say("bn") };
}

/** What the Bulk prices card says about its own price list and the others that sell the variant. */
export function bulkListNotes(d: {
  list?: BulkListInfo | null;
  other_lists?: BulkListInfo[];
}): Text[] {
  const notes: Text[] = [];
  const own = d.list;
  if (own?.state === "off") {
    notes.push({
      en: `Customers do not pay the prices in this card: their price list “${own.title}” is switched off. To switch it on, open it under Price Lists and set its status to Active. Not sure? Ask the Owner or our support.`,
      bn: `গ্রাহকরা এই কার্ডের দাম পান না: এগুলোর প্রাইস লিস্ট “${own.title}” বন্ধ আছে। চালু করতে Price Lists থেকে লিস্টটি খুলে স্ট্যাটাস Active করুন। নিশ্চিত না হলে মালিক বা আমাদের সাপোর্টকে বলুন।`,
    });
  } else if (own?.state === "ended") {
    notes.push({
      en: `Customers do not pay the prices in this card any more: their price list “${own.title}” ended on ${shortDate(own.ends_at!)}. To use them again, open it under Price Lists and change its end date. Not sure? Ask the Owner or our support.`,
      bn: `গ্রাহকরা এই কার্ডের দাম আর পান না: এগুলোর প্রাইস লিস্ট “${own.title}” ${shortDate(own.ends_at!, "bn")}-এ শেষ হয়েছে। আবার চালু করতে Price Lists থেকে লিস্টটি খুলে শেষ তারিখ বদলান। নিশ্চিত না হলে মালিক বা আমাদের সাপোর্টকে বলুন।`,
    });
  } else if (own?.state === "off_ended") {
    notes.push({
      en: `Customers do not pay the prices in this card: their price list “${own.title}” is switched off, and it ended on ${shortDate(own.ends_at!)}. To use them again, open it under Price Lists, set its status to Active and change its end date. Not sure? Ask the Owner or our support.`,
      bn: `গ্রাহকরা এই কার্ডের দাম পান না: এগুলোর প্রাইস লিস্ট “${own.title}” বন্ধ আছে, আর ${shortDate(own.ends_at!, "bn")}-এ শেষ হয়েছে। আবার চালু করতে Price Lists থেকে লিস্টটি খুলে স্ট্যাটাস Active করুন, আর শেষ তারিখ বদলান। নিশ্চিত না হলে মালিক বা আমাদের সাপোর্টকে বলুন।`,
    });
  } else if (own && (own.starts_at || own.ends_at || own.limited || own.groups.length)) {
    const { en, bn } = terms(own);
    notes.push({
      en: `The prices in this card are in the price list “${own.title}”: ${en}.`,
      bn: `এই কার্ডের দাম “${own.title}” প্রাইস লিস্টে আছে: ${bn}।`,
    });
  }
  for (const l of d.other_lists ?? []) {
    const { en, bn } = terms(l);
    notes.push({
      en: `Another bulk price list has prices for this variant too: “${l.title}” (${en}). They are not in this card. To see or change them, open that list under Price Lists.`,
      bn: `আরেকটি পাইকারি প্রাইস লিস্টেও এই ভ্যারিয়েন্টের দাম আছে: “${l.title}” (${bn})। সেই দামগুলো এই কার্ডে নেই। দেখতে বা বদলাতে Price Lists থেকে ওই লিস্টটি খুলুন।`,
    });
  }
  return notes;
}
