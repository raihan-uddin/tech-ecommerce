import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminProductVariant, DetailWidgetProps } from "@medusajs/framework/types";
import { Button, Container, Input, Label, Text, toast, usePrompt } from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { MarginReason } from "../components/margin-reason";
import { Help, PageHeader } from "../components/notices";
import { parseTaka } from "../lib/catalogue";
import { bulkListNotes, type BulkListInfo } from "../lib/bulk-list-notes";
import { useLang } from "../lib/i18n";
import { lowText } from "../lib/margin-guard-text";
import { formatTaka } from "../lib/money";
import { usePermissions } from "../lib/permissions";
import { belowMinMargin, lowestAllowedPrice } from "@technova/clients/pricing-guard";
import { apiGet, apiPost, errorText, isBelowMargin, isMarginRefusal } from "../lib/sdk";

type Tier = { min_quantity: number; amount: number };
type QuantityPrices = {
  enabled: boolean;
  amount: number | null;
  tiers: Tier[];
  /** One is for a customer group or region only: shown, not changed here. */
  restricted?: boolean;
  list?: BulkListInfo | null;
  other_lists?: BulkListInfo[];
};
type Row = { quantity: string; amount: string };
/** The parts of GET /admin/variants/:id/pricing the margin guard needs (`cost.view` only). */
type Guard = { cost_amount?: number | null; min_margin_pct?: number };

const MAX_TIERS = 4; // the server allows the same

/** Whole number from 2 up, or undefined. */
function parseQuantity(text: string): number | undefined {
  const n = Number(text.trim());
  return /^\d+$/.test(text.trim()) && n >= 2 ? n : undefined;
}

/**
 * Bulk prices for one variant (issue 905): "from 10 units, ৳2,750 each". Saved with
 * `prices.edit` through POST /admin/variants/:id/quantity-prices, audited, charged by the cart
 * at once. Shown only for a client with `features.quantityPrices`. A bulk price below cost plus the
 * shop's minimum margin is marked for roles with `cost.view` (#753); only the Owner saves it, with a
 * reason (issue 2435).
 */
const VariantQuantityPricesWidget = ({ data: variant }: DetailWidgetProps<AdminProductVariant>) => {
  const { t } = useLang();
  const { can } = usePermissions();
  const qc = useQueryClient();
  const prompt = usePrompt();
  const key = ["variant-quantity-prices", variant.id];
  // Same query (and cache) as the pricing widget: cost and the minimum margin arrive only for
  // roles with `cost.view`, so everyone else gets no guard (#753).
  const guardQ = useQuery({
    queryKey: ["variant-pricing", variant.id],
    queryFn: () => apiGet<{ pricing: Guard }>(`/admin/variants/${variant.id}/pricing`),
    enabled: can("prices.view"),
  });
  const q = useQuery({
    queryKey: key,
    queryFn: () =>
      apiGet<{ quantity_prices: QuantityPrices }>(`/admin/variants/${variant.id}/quantity-prices`),
    enabled: can("prices.view"),
  });
  const saved = q.data?.quantity_prices;
  const [rows, setRows] = useState<Row[]>([]);
  const [reason, setReason] = useState("");
  useEffect(() => {
    if (!saved) return;
    setRows(
      saved.tiers.map((x) => ({ quantity: String(x.min_quantity), amount: String(x.amount) })),
    );
  }, [saved]);

  const tiers = rows.map((r) => ({
    min_quantity: parseQuantity(r.quantity),
    amount: parseTaka(r.amount) || undefined,
  }));
  const valid = tiers.every((x) => x.min_quantity !== undefined && x.amount !== undefined);
  const g = guardQ.data?.pricing;
  const guardOn = !!g && typeof g.cost_amount === "number" && g.min_margin_pct !== undefined;
  const tooLow = (amount: number | undefined) =>
    guardOn && belowMinMargin(amount, g.cost_amount, g.min_margin_pct);
  const low = () =>
    lowText(g!.min_margin_pct!, lowestAllowedPrice(g!.cost_amount as number, g!.min_margin_pct));
  const save = useMutation({
    mutationFn: (why?: string) =>
      apiPost<{ quantity_prices: QuantityPrices }>(
        `/admin/variants/${variant.id}/quantity-prices`,
        {
          tiers,
          ...(why ? { below_margin_reason: why } : {}),
        },
      ),
    onSuccess: (res) => {
      qc.setQueryData(key, res);
      setReason("");
      toast.success(t({ en: "Saved", bn: "সেভ হয়েছে" }));
    },
    // A price below the minimum margin has its own notice (lib/margin-refusal.ts).
    onError: (e) => {
      if (!isMarginRefusal(e)) toast.error(t(errorText(e)));
    },
  });
  // With a minimum margin the server decides, and the Owner goes on with a reason (issue 2435).
  // Without one a price below cost only asks.
  const confirmSave = async () => {
    if (g?.min_margin_pct === 0 && tiers.some((x) => tooLow(x.amount))) {
      const ok = await prompt({
        title: t({ en: "A bulk price is too low", bn: "একটি পাইকারি দাম খুব কম" }),
        description: t(low()),
        confirmText: t({ en: "Save anyway", bn: "তবুও সেভ করুন" }),
        cancelText: t({ en: "Go back", bn: "ফিরে যান" }),
      });
      if (!ok) return;
    }
    save.mutate(undefined);
  };

  if (!can("prices.view") || (saved && !saved.enabled)) return null;
  const canEdit = can("prices.edit") && !saved?.restricted;
  const changed =
    saved &&
    JSON.stringify(tiers) !==
      JSON.stringify(saved.tiers.map((x) => ({ min_quantity: x.min_quantity, amount: x.amount })));
  const change = (next: Row[]) => {
    setRows(next);
    save.reset();
  };
  const set = (i: number, patch: Partial<Row>) =>
    change(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <Container className="divide-y p-0">
      <PageHeader title={{ en: "Bulk prices", bn: "পাইকারি দাম" }} level="h2" />
      {q.isError ? (
        <Text className="text-ui-fg-error px-6 py-4">{t(errorText(q.error))}</Text>
      ) : !saved ? null : (
        <div className="flex flex-col gap-y-3 px-6 py-4">
          <Text size="small" className="text-ui-fg-subtle">
            {t({ en: "Normal price (1 unit)", bn: "সাধারণ দাম (1টি)" })}: {formatTaka(saved.amount)}
          </Text>
          {bulkListNotes(saved).map((note) => (
            <Text key={note.en} size="small">
              {t(note)}
            </Text>
          ))}
          {saved.restricted && (
            <Text size="small">
              {t({
                en: "At least one of these prices is for one customer group or one region only, so they cannot be changed here. To keep that price, or if you are not sure which one it is, remove nothing and ask the Owner or our support. To remove it: open “Bulk pricing” under Price Lists and press “Edit prices” in the Products box. Press the small icon in the price cell of the variant, remove the row with its X and press “Save”, then save the page too. After that you can change the prices here again. Prices in this card are for every customer: do not type the price of one group here.",
                bn: "এই দামগুলোর অন্তত একটি শুধু একটি কাস্টমার গ্রুপ বা একটি রিজিয়নের জন্য, তাই এখানে বদলানো যায় না। সেই দামটি রাখতে চাইলে, বা কোনটি সেই দাম তা নিশ্চিত না হলে, কিছু মুছবেন না: মালিক বা আমাদের সাপোর্টকে বলুন। মুছতে চাইলে Price Lists থেকে “Bulk pricing” খুলুন, তারপর Products বক্সে “Edit prices” চাপুন। ভ্যারিয়েন্টের দামের ঘরে ছোট আইকনটি চাপুন, সারিটির X চেপে সেটি মুছে “Save” চাপুন, তারপর পেজটিও সেভ করুন। এরপর এখানে আবার দাম বদলানো যাবে। এই কার্ডের দাম সব গ্রাহকের জন্য: একটি গ্রুপের দাম এখানে লিখবেন না।",
              })}
            </Text>
          )}
          {rows.map((r, i) => (
            <div key={i} className="flex items-end gap-x-3">
              <div className="flex flex-1 flex-col gap-y-1">
                <Label htmlFor={`bulk_quantity_${i}`}>
                  {t({ en: "From quantity", bn: "যত পরিমাণ থেকে" })}
                </Label>
                <Input
                  id={`bulk_quantity_${i}`}
                  inputMode="numeric"
                  value={r.quantity}
                  disabled={!canEdit}
                  onChange={(e) => set(i, { quantity: e.target.value })}
                />
              </div>
              <div className="flex flex-1 flex-col gap-y-1">
                <Label htmlFor={`bulk_amount_${i}`}>
                  {t({ en: "Price each (৳)", bn: "প্রতিটির দাম (৳)" })}
                </Label>
                <Input
                  id={`bulk_amount_${i}`}
                  inputMode="numeric"
                  value={r.amount}
                  disabled={!canEdit}
                  onChange={(e) => set(i, { amount: e.target.value })}
                />
                {tooLow(tiers[i]?.amount) && (
                  <Text size="xsmall" className="text-ui-fg-error">
                    {t(low())}
                  </Text>
                )}
              </div>
              {canEdit && (
                <Button
                  size="small"
                  variant="transparent"
                  onClick={() => change(rows.filter((_, j) => j !== i))}
                >
                  {t({ en: "Remove", bn: "বাদ দিন" })}
                </Button>
              )}
            </div>
          ))}
          {!valid && (
            <Text size="xsmall" className="text-ui-fg-error">
              {t({
                en: "Quantity: a whole number from 2. Price: whole taka, above 0.",
                bn: "পরিমাণ: 2 বা তার বেশি পূর্ণ সংখ্যা। দাম: পূর্ণ টাকা, 0-এর বেশি।",
              })}
            </Text>
          )}
          <Help
            en="Each row is a lower price per unit from that quantity up, until the next row (from 5: ৳2,800; from 10: ৳2,750). Each price must be lower than the one before it. The cart charges it by itself, and the product page shows a bulk price table. On a variant sold by the metre the quantity is metres."
            bn="প্রতিটি সারি হলো ওই পরিমাণ থেকে পরের সারি পর্যন্ত প্রতি ইউনিটের কম দাম (5 থেকে: ৳2,800; 10 থেকে: ৳2,750)। প্রতিটি দাম আগেরটির চেয়ে কম হতে হবে। কার্ট নিজে থেকেই এই দাম ধরে, আর পণ্যের পাতায় পাইকারি দামের টেবিল দেখায়। মিটার হিসেবে বিক্রি হওয়া ভ্যারিয়েন্টে পরিমাণ মানে মিটার।"
          />
          {canEdit && valid && isBelowMargin(save.error) && (
            <MarginReason
              id="bulk-margin-reason"
              value={reason}
              onChange={setReason}
              onSave={(why) => save.mutate(why)}
            />
          )}
          {canEdit && (
            <div className="flex justify-between">
              <Button
                size="small"
                variant="secondary"
                disabled={rows.length >= MAX_TIERS || saved.amount === null}
                onClick={() => change([...rows, { quantity: "", amount: "" }])}
              >
                {t({ en: "Add a bulk price", bn: "পাইকারি দাম যোগ করুন" })}
              </Button>
              <Button
                size="small"
                disabled={!changed || !valid}
                isLoading={save.isPending}
                onClick={() => void confirmSave()}
              >
                {t({ en: "Save", bn: "সেভ করুন" })}
              </Button>
            </div>
          )}
        </div>
      )}
    </Container>
  );
};

export const config = defineWidgetConfig({ zone: "product_variant.details.side.after" });

export default VariantQuantityPricesWidget;
