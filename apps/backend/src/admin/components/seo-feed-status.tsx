import { Badge, Text } from "@medusajs/ui";
import { useQuery } from "@tanstack/react-query";
import { formatTaka } from "../lib/money";
import { useLang, type Text as Pair } from "../lib/i18n";
import { apiGet, isApiMissing, errorText } from "../lib/sdk";

// Feed counts on the current SEO page (issues 504 and 510). When the A09 screen lands, put
// this into that screen's feed card instead of keeping a second section.

const LINK = "text-ui-fg-interactive-hover hover:underline";

type FeedView = {
  available: boolean;
  site_url: string | null;
  included?: number;
  excluded?: Record<string, number>;
  shipping?: "shown" | "missing";
  inside?: number | null;
  outside?: number | null;
};

const REASON: Record<string, Pair> = {
  no_photo: { en: "No photo", bn: "ছবি নেই" },
  noindex: { en: "Hidden from Google", bn: "Google থেকে লুকানো" },
  call_for_price: { en: "Call for price", bn: "দাম জানতে কল" },
  no_price: { en: "No price", bn: "দাম নেই" },
  no_description: { en: "No description", bn: "বিবরণ নেই" },
  unknown_stock: { en: "Stock unknown", bn: "স্টক জানা নেই" },
  several_variants: { en: "Several variants", bn: "একাধিক ভ্যারিয়েন্ট" },
  per_metre: { en: "Sold per metre", bn: "মিটার হিসেবে বিক্রি" },
  merchant_feed_off: { en: "Kept out of the feed", bn: "ফিড থেকে বাদ" },
  category_handle: { en: "Handle is a category", bn: "হ্যান্ডেলটি একটি ক্যাটাগরি" },
};

export function SeoFeedStatus() {
  const { t } = useLang();
  const status = useQuery({
    queryKey: ["seo-feeds"],
    queryFn: () => apiGet<FeedView>("/admin/seo/feeds"),
  });
  const data = status.data;
  const site = data?.site_url;
  const leftOut = Object.entries(data?.excluded ?? {}).filter(([, n]) => n > 0);

  return (
    <div className="flex flex-col gap-y-3 px-6 py-4">
      <div className="flex items-center gap-x-2">
        <Text weight="plus">{t({ en: "Product feeds", bn: "প্রোডাক্ট ফিড" })}</Text>
        <Badge size="2xsmall" color="grey">
          {t({ en: "Not submitted", bn: "জমা দেওয়া হয়নি" })}
        </Badge>
      </div>
      <Text size="small" className="text-ui-fg-subtle">
        {t({
          en: "Google and Meta use the same products. Shipping on the Google feed is the inside and outside Dhaka fee from checkout. A fee of 0 is free. A missing fee leaves shipping out. The sale price is the price on the product page.",
          bn: "Google ও Meta একই পণ্য ব্যবহার করে। Google ফিডের শিপিং হলো চেকআউটের ঢাকার ভিতরে ও বাইরের ফি। ফি 0 মানে ফ্রি। ফি না থাকলে শিপিং বাদ থাকে। সেল দাম পণ্যের পাতার দাম।",
        })}
      </Text>
      {status.isError && (
        <Text size="small" className="text-ui-fg-error">
          {isApiMissing(status.error)
            ? t({
                en: "The feed status is not installed on this server yet.",
                bn: "এই সার্ভারে ফিডের অবস্থা এখনো ইনস্টল করা হয়নি।",
              })
            : t(errorText(status.error))}
        </Text>
      )}
      {data && !data.available && (
        <Text size="small" className="text-ui-fg-subtle">
          {t({
            en: "The feed counts could not be read.",
            bn: "ফিডের হিসাব পড়া যায়নি।",
          })}
        </Text>
      )}
      {data?.available && (
        <>
          <Text size="small">
            {t({
              en: `${data.included ?? 0} in the feed`,
              bn: `${data.included ?? 0}টি ফিডে আছে`,
            })}
          </Text>
          {leftOut.length === 0 ? (
            <Text size="small" className="text-ui-fg-subtle">
              {t({ en: "Nothing left out.", bn: "কিছু বাদ যায়নি।" })}
            </Text>
          ) : (
            <ul className="flex list-disc flex-col gap-y-1 pl-5">
              {leftOut.map(([reason, n]) => (
                <li key={reason}>
                  <Text size="small">
                    {t(REASON[reason] ?? { en: reason, bn: reason })} · {n}
                  </Text>
                </li>
              ))}
            </ul>
          )}
          <Text size="small">
            {data.shipping === "shown"
              ? t({
                  en: `Shipping shown · Inside Dhaka ${formatTaka(data.inside)} · Outside Dhaka ${formatTaka(data.outside)}`,
                  bn: `শিপিং দেখানো হচ্ছে · ঢাকার ভিতরে ${formatTaka(data.inside)} · ঢাকার বাইরে ${formatTaka(data.outside)}`,
                })
              : t({
                  en: "Delivery fees are missing, so the Google feed leaves shipping out.",
                  bn: "ডেলিভারি ফি নেই, তাই Google ফিডে শিপিং নেই।",
                })}
          </Text>
        </>
      )}
      {site && (
        <Text size="small">
          <a href={`${site}/feeds/google.xml`} target="_blank" rel="noreferrer" className={LINK}>
            google.xml
          </a>
          {" · "}
          <a href={`${site}/feeds/meta.csv`} target="_blank" rel="noreferrer" className={LINK}>
            meta.csv
          </a>
        </Text>
      )}
    </div>
  );
}
