import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminPromotion, DetailWidgetProps } from "@medusajs/framework/types";
import { Container, Label, Switch, toast } from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Help, PageHeader } from "../components/notices";
import { useLang } from "../lib/i18n";
import { apiGet, apiPost, errorText } from "../lib/sdk";

/**
 * "Offers page" for a coupon code (issue 243): whether the shop's /offers page lists this code
 * with a Copy button. Opt-in: off for every code until staff switch it on, which saves
 * `show_on_offers: true` in the promotion's metadata (Medusa's own form has no metadata field).
 * So a private code (one customer, staff, a partner) never goes public by accident. Saved
 * through Medusa's promotion API like every promotion change.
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
  const shown = metadata.show_on_offers === true;
  const save = useMutation({
    mutationFn: (show: boolean) =>
      apiPost(`/admin/promotions/${promotion.id}`, {
        metadata: { ...metadata, show_on_offers: show },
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
              className="shrink-0"
              id="promotion_offers_page"
              checked={shown}
              disabled={save.isPending}
              onCheckedChange={(v) => save.mutate(v)}
            />
            <Label htmlFor="promotion_offers_page">
              {t({
                en: "Publish this code on the Offers & Deals page",
                bn: "এই কোডটি অফার ও ডিল পেজে প্রকাশ করুন",
              })}
            </Label>
          </div>
          <Help
            en="Off by default: a code stays private until you switch this on. When it is on and the promotion is active and inside its campaign dates, the shop's Offers & Deals page (/offers) lists the code with a Copy button, its discount and its minimum order. Only publish codes meant for every shopper. Codes limited to customer groups or other conditions are never listed, even when switched on."
            bn="শুরুতে বন্ধ থাকে: এটি চালু না করা পর্যন্ত কোডটি গোপন থাকে। চালু থাকলে এবং প্রমোশন সক্রিয় ও ক্যাম্পেইনের তারিখের মধ্যে থাকলে শপের অফার ও ডিল পেজে (/offers) কোডটি কপি বাটন, ছাড় ও সর্বনিম্ন অর্ডারসহ দেখায়। কেবল সব ক্রেতার জন্য দেওয়া কোডই প্রকাশ করুন। কাস্টমার গ্রুপ বা অন্য শর্তযুক্ত কোড চালু করলেও দেখানো হয় না।"
          />
        </div>
      )}
    </Container>
  );
};

export const config = defineWidgetConfig({ zone: "promotion.details.side.after" });

export default PromotionOffersPageWidget;
