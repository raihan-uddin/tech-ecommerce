import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminPromotion, DetailWidgetProps } from "@medusajs/framework/types";
import { Container, Label, Switch, toast } from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Help, PageHeader } from "../components/notices";
import { useLang } from "../lib/i18n";
import { apiGet, apiPost, errorText } from "../lib/sdk";

/**
 * "Offers page" for a coupon code (issue 243): whether the shop's /offers page lists this code
 * with a Copy button. On by default for a live code without conditions; switching it off saves
 * `hide_from_offers: true` in the promotion's metadata (Medusa's own form has no metadata
 * field), so a private code stays private. Saved through Medusa's promotion API like every
 * promotion change.
 */
const PromotionOffersPageWidget = ({ data: promotion }: DetailWidgetProps<AdminPromotion>) => {
  const { t } = useLang();
  const qc = useQueryClient();
  const key = ["promotion-offers-page", promotion.id];
  const q = useQuery({
    queryKey: key,
    queryFn: () =>
      apiGet<{ promotion: { metadata?: Record<string, unknown> | null } }>(
        `/admin/promotions/${promotion.id}`,
        { fields: "id,metadata" },
      ),
  });
  const metadata = q.data?.promotion.metadata ?? {};
  const shown = metadata.hide_from_offers !== true;
  const save = useMutation({
    mutationFn: (show: boolean) =>
      apiPost(`/admin/promotions/${promotion.id}`, {
        metadata: { ...metadata, hide_from_offers: !show },
      }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: key });
      toast.success(t({ en: "Saved", bn: "সেভ হয়েছে" }));
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
  if (promotion.is_automatic) return null;

  return (
    <Container className="divide-y p-0">
      <PageHeader title={{ en: "Offers page", bn: "অফার পেজ" }} level="h2" />
      {q.isError ? null : !q.data ? null : (
        <div className="flex flex-col gap-y-3 px-6 py-4">
          <div className="flex items-center gap-x-2">
            <Switch
              id="promotion_offers_page"
              checked={shown}
              disabled={save.isPending}
              onCheckedChange={(v) => save.mutate(v)}
            />
            <Label htmlFor="promotion_offers_page">
              {t({ en: "Show this code on /offers", bn: "এই কোডটি /offers-এ দেখান" })}
            </Label>
          </div>
          <Help
            en="While the promotion is active and inside its campaign dates, the code is listed on the shop's Offers & Deals page with a Copy button, its discount and its minimum order. Switch this off for a private code. Codes limited to customer groups or other conditions are never listed."
            bn="প্রমোশন চালু ও ক্যাম্পেইনের তারিখের মধ্যে থাকলে কোডটি শপের অফার ও ডিল পেজে কপি বাটন, ছাড় ও সর্বনিম্ন অর্ডারসহ দেখায়। গোপন কোডের জন্য এটি বন্ধ করুন। কাস্টমার গ্রুপ বা অন্য শর্তযুক্ত কোড কখনো দেখানো হয় না।"
          />
        </div>
      )}
    </Container>
  );
};

export const config = defineWidgetConfig({ zone: "promotion.details.side.after" });

export default PromotionOffersPageWidget;
