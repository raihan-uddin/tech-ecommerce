import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminPriceList, DetailWidgetProps } from "@medusajs/framework/types";
import { Text, toast } from "@medusajs/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { MarginCheckCard } from "../components/margin-check";
import { MarginReason } from "../components/margin-reason";
import { useLang } from "../lib/i18n";
import { useMarginRefusal } from "../lib/margin-refusal";
import { usePermissions } from "../lib/permissions";
import { apiPost, errorText } from "../lib/sdk";

/**
 * A price list, also a flash deal, below cost plus the minimum margin (issue 352). One that is
 * switched off can only be switched on by the Owner, here, with a reason (issue 2435).
 */
const PriceListMarginWidget = ({ data: list }: DetailWidgetProps<AdminPriceList>) => {
  const { t } = useLang();
  const { can } = usePermissions();
  const qc = useQueryClient();
  useMarginRefusal();
  const activate = useMutation({
    mutationFn: (reason: string) =>
      apiPost(`/admin/price-lists/${list.id}`, { status: "active", below_margin_reason: reason }),
    onSuccess: async () => {
      await qc.invalidateQueries();
      toast.success(t({ en: "The price list is switched on", bn: "প্রাইস লিস্টটি চালু হয়েছে" }));
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
  if (!can("prices.view") || !can("cost.view")) return null;
  return (
    <MarginCheckCard path={`/admin/price-lists/${list.id}/margin-check`} version={list}>
      <div className="flex flex-col gap-y-3 px-6 py-4">
        <Text size="small" className="text-ui-fg-subtle">
          {t(
            list.status === "active"
              ? {
                  en: "To lower its prices or run it longer, switch this list off, change it, and the Owner switches it on again here with a reason.",
                  bn: "এর দাম কমাতে বা মেয়াদ বাড়াতে আগে লিস্টটি বন্ধ করে বদলান, তারপর মালিক এখানে কারণ লিখে আবার চালু করবেন।",
                }
              : {
                  en: "Only the Owner can switch this list on, with a reason.",
                  bn: "এই লিস্ট শুধু মালিক চালু করতে পারেন, কারণ লিখে।",
                },
          )}
        </Text>
        {list.status === "active" ? null : (
          <MarginReason
            id="price-list-margin-reason"
            label={{ en: "Why switch it on anyway?", bn: "তবু কেন চালু করবেন?" }}
            button={{ en: "Switch on anyway", bn: "তবু চালু করুন" }}
            pending={activate.isPending}
            onSave={(reason) => activate.mutate(reason)}
          />
        )}
      </div>
    </MarginCheckCard>
  );
};

export const config = defineWidgetConfig({ zone: "price_list.details.after" });

export default PriceListMarginWidget;
