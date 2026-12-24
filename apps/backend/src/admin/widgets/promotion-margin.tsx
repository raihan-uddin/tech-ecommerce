import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminPromotion, DetailWidgetProps } from "@medusajs/framework/types";
import { Button, Label, Text, Textarea, toast } from "@medusajs/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { MarginCheckCard } from "../components/margin-check";
import { useLang } from "../lib/i18n";
import { useMarginRefusal } from "../lib/margin-refusal";
import { usePermissions } from "../lib/permissions";
import { apiPost, errorText } from "../lib/sdk";

/**
 * "Margin" on a promotion's page (issue 352). One that sells below the limit cannot be switched on
 * in Medusa's form; here the Owner can, with a reason that goes to the activity log.
 */
const PromotionMarginWidget = ({ data: promotion }: DetailWidgetProps<AdminPromotion>) => {
  const { t } = useLang();
  const { can } = usePermissions();
  const qc = useQueryClient();
  const [reason, setReason] = useState("");
  useMarginRefusal();
  const activate = useMutation({
    mutationFn: () =>
      apiPost(`/admin/promotions/${promotion.id}/activate`, { reason: reason.trim() }),
    onSuccess: async () => {
      setReason("");
      await qc.invalidateQueries();
      toast.success(t({ en: "The promotion is switched on", bn: "প্রমোশনটি চালু হয়েছে" }));
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
  if (!can("cost.view")) return null;

  return (
    <MarginCheckCard
      path={`/admin/promotions/${promotion.id}/margin-check`}
      version={promotion}
      note={{
        en: "Only this promotion is checked, at today's prices. Together with another one, a price can go lower.",
        bn: "আজকের দামে শুধু এই প্রমোশনটি যাচাই করা হয়েছে। সাথে আরেকটি প্রমোশন চললে দাম আরও কমতে পারে।",
      }}
    >
      {promotion.status === "active" ? null : (
        <div className="flex flex-col gap-y-2 px-6 py-4">
          <Label htmlFor="margin-reason" size="small">
            {t({ en: "Why switch it on anyway?", bn: "তবু কেন চালু করবেন?" })}
          </Label>
          <Textarea
            id="margin-reason"
            rows={2}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <Text size="small" className="text-ui-fg-subtle">
            {t({
              en: "The reason goes to the activity log. Don't write cost prices here.",
              bn: "কারণটি অ্যাক্টিভিটি লগে থাকবে। এখানে কেনা দাম লিখবেন না।",
            })}
          </Text>
          <Button
            size="small"
            variant="secondary"
            className="self-start"
            disabled={reason.trim().length < 3}
            isLoading={activate.isPending}
            onClick={() => activate.mutate()}
          >
            {t({ en: "Switch on anyway", bn: "তবু চালু করুন" })}
          </Button>
        </div>
      )}
    </MarginCheckCard>
  );
};

export const config = defineWidgetConfig({ zone: "promotion.details.after" });

export default PromotionMarginWidget;
