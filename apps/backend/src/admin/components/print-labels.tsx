import { Button } from "@medusajs/ui";
import { useLang } from "../lib/i18n";
import {
  LABEL_SIZES,
  LABEL_STATUSES,
  labelsUrl,
  MAX_LABEL_ORDERS,
  type LabelSize,
} from "../lib/parcel-label";
import { Help } from "./notices";

const SIZE_TEXT: Record<LabelSize, { en: string; bn: string }> = {
  "100x150": { en: "Print labels (100 × 150 mm)", bn: "লেবেল প্রিন্ট করুন (100 × 150 মিমি)" },
  a4: { en: "Print labels (A4)", bn: "লেবেল প্রিন্ট করুন (A4)" },
};

/**
 * Bulk parcel labels for the ticked orders (issue 495): one PDF, in a new tab, per paper size.
 * Only a packed parcel has a label, so the buttons wait until every ticked order is packed.
 */
export function PrintLabels({ rows }: { rows: { id: string; status: string }[] }) {
  const { lang, t } = useLang();
  const packed = rows.every((r) => LABEL_STATUSES.includes(r.status));
  return (
    <>
      {LABEL_SIZES.map((size) => {
        const url = packed
          ? labelsUrl(
              rows.map((r) => r.id),
              size,
              lang,
            )
          : null;
        return url ? (
          <Button key={size} size="small" variant="secondary" asChild>
            <a href={url} target="_blank" rel="noreferrer">
              {t(SIZE_TEXT[size])}
            </a>
          </Button>
        ) : (
          <Button key={size} size="small" variant="secondary" disabled>
            {t(SIZE_TEXT[size])}
          </Button>
        );
      })}
      {rows.length > 0 && !packed && (
        <Help
          en="Labels print for packed and shipped orders. Untick the others or mark them packed first."
          bn="প্যাক করা ও কুরিয়ারে দেওয়া অর্ডারের লেবেল প্রিন্ট হয়। বাকিগুলোর টিক তুলে দিন অথবা আগে প্যাক হয়েছে বলে মার্ক করুন।"
        />
      )}
      {rows.length > MAX_LABEL_ORDERS && (
        <Help
          en={`Labels for up to ${MAX_LABEL_ORDERS} orders print at once.`}
          bn={`একবারে সর্বোচ্চ ${MAX_LABEL_ORDERS}টি অর্ডারের লেবেল প্রিন্ট করা যায়।`}
        />
      )}
    </>
  );
}
