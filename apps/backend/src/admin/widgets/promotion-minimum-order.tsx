import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminPromotion, DetailWidgetProps } from "@medusajs/framework/types";
import { Button, Container, Input, Label, Text, toast } from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Help, PageHeader } from "../components/notices";
import { useLang } from "../lib/i18n";
import { apiGet, apiPost, errorText } from "../lib/sdk";

/** The same attribute as the backend's `MIN_SPEND_ATTRIBUTE` (src/lib/coupon.ts). */
const MIN_SPEND_ATTRIBUTE = "original_item_total";

type Rule = { id: string; attribute?: string; operator?: string; values?: { value?: string }[] };

/** Whole taka, 1 to 99,999,999; "" = no minimum; undefined when it is neither. */
function parseAmount(text: string): number | null | undefined {
  const v = text.trim();
  if (!v) return null;
  const n = Number(v);
  return /^\d{1,8}$/.test(v) && n >= 1 ? n : undefined;
}

/**
 * "Minimum order" for a promotion (issue 912). Medusa's own Conditions list has no cart amount,
 * so this card writes one rule through Medusa's promotion API (`…/rules/batch`, Owner only and
 * audited like every promotion change): the cart's items before discounts must be at least
 * this much. The website then tells a shopper under it "This coupon needs an order of ৳… or
 * more".
 */
const PromotionMinimumOrderWidget = ({ data: promotion }: DetailWidgetProps<AdminPromotion>) => {
  const { t } = useLang();
  const qc = useQueryClient();
  const key = ["promotion-minimum-order", promotion.id];
  const q = useQuery({
    queryKey: key,
    queryFn: () => apiGet<{ promotion: { rules?: Rule[] } }>(`/admin/promotions/${promotion.id}`),
  });
  const rule = q.data?.promotion.rules?.find((r) => r.attribute === MIN_SPEND_ATTRIBUTE);
  const saved = rule?.values?.[0]?.value ?? "";
  const [amount, setAmount] = useState("");
  useEffect(() => setAmount(saved), [saved]);

  const parsed = parseAmount(amount);
  const save = useMutation({
    mutationFn: () => {
      const values = [String(parsed)];
      return apiPost(
        `/admin/promotions/${promotion.id}/rules/batch`,
        parsed === null
          ? { delete: rule ? [rule.id] : [] }
          : rule
            ? { update: [{ id: rule.id, operator: "gte", values }] }
            : { create: [{ attribute: MIN_SPEND_ATTRIBUTE, operator: "gte", values }] },
      );
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: key });
      await qc.invalidateQueries({ queryKey: ["margin-check"] });
      toast.success(t({ en: "Saved", bn: "সেভ হয়েছে" }));
    },
    onError: (e) => toast.error(t(errorText(e))),
  });

  return (
    <Container className="divide-y p-0">
      <PageHeader title={{ en: "Minimum order", bn: "সর্বনিম্ন অর্ডার" }} level="h2" />
      {q.isError ? (
        <Text className="text-ui-fg-error px-6 py-4">{t(errorText(q.error))}</Text>
      ) : !q.data ? null : (
        <div className="flex flex-col gap-y-3 px-6 py-4">
          <div className="flex flex-col gap-y-1">
            <Label htmlFor="promotion_minimum_order">
              {t({ en: "Items total from (৳)", bn: "পণ্যের মোট দাম কমপক্ষে (৳)" })}
            </Label>
            <Input
              id="promotion_minimum_order"
              inputMode="numeric"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </div>
          {parsed === undefined && (
            <Text size="xsmall" className="text-ui-fg-error">
              {t({
                en: "Whole taka, or empty for no minimum",
                bn: "পূর্ণ টাকা লিখুন, অথবা খালি রাখুন",
              })}
            </Text>
          )}
          <Help
            en="The code works only when the cart's items (before the discount, without delivery) come to this amount or more. Leave it empty for no minimum."
            bn="কার্টের পণ্যের মোট দাম (ছাড়ের আগে, ডেলিভারি ছাড়া) এই পরিমাণ বা তার বেশি হলেই কোডটি কাজ করবে। সর্বনিম্ন না চাইলে খালি রাখুন।"
          />
          <div className="flex justify-end">
            <Button
              size="small"
              disabled={parsed === undefined || amount.trim() === saved}
              isLoading={save.isPending}
              onClick={() => save.mutate()}
            >
              {t({ en: "Save", bn: "সেভ করুন" })}
            </Button>
          </div>
        </div>
      )}
    </Container>
  );
};

export const config = defineWidgetConfig({ zone: "promotion.details.side.after" });

export default PromotionMinimumOrderWidget;
