import { defineWidgetConfig } from "@medusajs/admin-sdk";
import { Button, FocusModal, Heading, Text } from "@medusajs/ui";
import { useEffect, useRef, useState } from "react";
import { MarginReason } from "../components/margin-reason";
import { useLang } from "../lib/i18n";
import { useMarginRefusal } from "../lib/margin-refusal";
import { formatTakaExact } from "../lib/money";
import { watchOrderPrices, type LowLine } from "../lib/order-price-check";
import { usePermissions } from "../lib/permissions";

const TITLE = { en: "Sell below the lowest price?", bn: "সর্বনিম্ন দামের চেয়ে কমে বিক্রি করবেন?" };
const WHAT_TO_DO = {
  en: "These products would be sold below cost plus your minimum margin. Give a reason to save, or go back and change the price.",
  bn: "এই পণ্যগুলো কেনা দাম ও ন্যূনতম মার্জিনের নিচে বিক্রি হবে। সেভ করতে কারণ লিখুন, অথবা ফিরে গিয়ে দাম বদলান।",
};

/** For Medusa's own pop-up, which it always shows. */
const WENT_BACK = { en: "Nothing was saved yet.", bn: "এখনো কিছু সেভ হয়নি।" };

/**
 * The Owner's reason for a price that is too low on a staff order or an order edit, asked when
 * Medusa's own Save is refused. Draws nothing else. The page of the order stays open under Medusa's
 * edit pages, so this covers them.
 */
const OrderTypedPriceWidget = () => {
  const { lang, t } = useLang();
  const { me } = usePermissions();
  useMarginRefusal();
  const [asked, setAsked] = useState<LowLine[] | null>(null);
  const [reason, setReason] = useState("");
  const answer = useRef<((reason: string | null) => void) | null>(null);
  const text = useRef(t);
  text.current = t;
  const isOwner = me?.role === "owner";

  const close = (given: string | null) => {
    answer.current?.(given);
    answer.current = null;
    setAsked(null);
  };
  useEffect(() => {
    if (!isOwner) return;
    const undo = watchOrderPrices(
      (lines) =>
        new Promise((resolve) => {
          answer.current?.(null);
          answer.current = resolve;
          setAsked(lines);
        }),
      () => text.current(WENT_BACK),
      () => setReason(""),
    );
    return () => {
      undo();
      answer.current?.(null);
      answer.current = null;
    };
  }, [isOwner]);

  return (
    <FocusModal open={!!asked} onOpenChange={(open) => !open && close(null)}>
      <FocusModal.Content
        lang={lang}
        // It stays until the Owner answers: a click beside it, or on a pop-up, does nothing.
        onInteractOutside={(e) => e.preventDefault()}
        className="inset-x-2 inset-y-auto top-1/2 mx-auto max-h-[calc(100%-16px)] max-w-xl -translate-y-1/2"
      >
        <div className="border-ui-border-base flex flex-col gap-y-1 border-b px-6 py-4">
          <FocusModal.Title asChild>
            <Heading level="h2">{t(TITLE)}</Heading>
          </FocusModal.Title>
          <FocusModal.Description asChild>
            <Text size="small" className="text-ui-fg-subtle">
              {t(WHAT_TO_DO)}
            </Text>
          </FocusModal.Description>
        </div>
        <FocusModal.Body className="flex flex-col gap-y-4 overflow-y-auto px-6 py-4">
          <ul className="flex list-disc flex-col gap-y-2 pl-4">
            {asked?.map((line, i) => (
              <li key={i}>
                <Text size="small" className="break-words">
                  {t({
                    en: `${line.name}, quantity ${line.quantity}: the customer pays ${formatTakaExact(line.price)} each. Lowest price: ${formatTakaExact(line.lowest_price)}.`,
                    bn: `${line.name}, পরিমাণ ${line.quantity}: গ্রাহক প্রতিটির জন্য ${formatTakaExact(line.price)} দেবেন। সর্বনিম্ন দাম: ${formatTakaExact(line.lowest_price)}।`,
                  })}
                </Text>
              </li>
            ))}
          </ul>
          <MarginReason
            id="order-price-reason"
            value={reason}
            onChange={setReason}
            onSave={close}
          />
        </FocusModal.Body>
        <FocusModal.Footer>
          <FocusModal.Close asChild>
            <Button size="small" variant="secondary">
              {t({ en: "Go back", bn: "ফিরে যান" })}
            </Button>
          </FocusModal.Close>
        </FocusModal.Footer>
      </FocusModal.Content>
    </FocusModal>
  );
};

export const config = defineWidgetConfig({
  zone: ["order.details.after", "draft_order.details.after"],
});

export default OrderTypedPriceWidget;
