import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminPromotion, DetailWidgetProps } from "@medusajs/framework/types";
import { Alert, Button, Container, toast } from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLang } from "../lib/i18n";
import { categoryGaps, type CategoryNode, type PromotionRule } from "../lib/promotion-categories";
import { apiGet, apiPost, errorText } from "../lib/sdk";

type Method = { target_rules?: PromotionRule[]; buy_rules?: PromotionRule[] } | null;

/**
 * Names the subcategories a promotion's "Product Category" conditions leave out, and adds exactly
 * those on request (issue 2048), through Medusa's own rule API: the same right as any change to a
 * promotion, and audited. Shown only when something is missing, so also when a subcategory is made
 * later.
 */
const PromotionSubcategoriesWidget = ({ data: promotion }: DetailWidgetProps<AdminPromotion>) => {
  const { t, lang } = useLang();
  const qc = useQueryClient();
  const rules = useQuery({
    // Under Medusa's own key: a condition changed on this page is read again here too.
    queryKey: ["promotions", "detail", promotion.id, "subcategories"],
    queryFn: () =>
      apiGet<{ promotion: { application_method?: Method } }>(`/admin/promotions/${promotion.id}`),
  });
  const tree = useQuery({
    queryKey: ["promotion-category-tree"],
    queryFn: () =>
      apiGet<{ product_categories: CategoryNode[] }>("/admin/product-categories", {
        fields: "id,name,parent_category_id",
        limit: 1000,
      }),
  });
  const method = rules.data?.promotion.application_method;
  const categories = tree.data?.product_categories ?? [];
  const lists = [
    { path: "target-rules", gaps: categoryGaps(method?.target_rules ?? [], categories) },
    { path: "buy-rules", gaps: categoryGaps(method?.buy_rules ?? [], categories) },
  ].filter((l) => l.gaps.length);
  const missing = new Map(
    lists.flatMap((l) => l.gaps.flatMap((g) => g.missing.map((c) => [c.id, c.name]))),
  );
  const names = [...missing.values()].join(", ");

  const add = useMutation({
    mutationFn: async () => {
      for (const { path, gaps } of lists) {
        await apiPost(`/admin/promotions/${promotion.id}/${path}/batch`, {
          update: gaps.map((g) => ({ id: g.ruleId, values: g.values })),
        });
      }
    },
    onSuccess: () => toast.success(t({ en: "Saved", bn: "সেভ হয়েছে" })),
    onError: (e) => toast.error(t(errorText(e))),
    onSettled: () => qc.invalidateQueries({ queryKey: ["promotions"] }),
  });

  if (!missing.size) return null;
  return (
    <Container className="flex flex-col gap-y-3 px-6 py-4">
      <Alert variant="warning" lang={lang}>
        {t({
          en: `The condition on this promotion leaves out subcategories: ${names}. Products that are only in a subcategory listed here do not count.`,
          bn: `এই প্রমোশনের শর্তে কিছু সাব-ক্যাটাগরি নেই: ${names}। যেসব পণ্য শুধু এই তালিকার সাব-ক্যাটাগরিতে আছে, সেগুলো ধরা হয় না।`,
        })}
      </Alert>
      <div className="flex justify-end">
        <Button
          size="small"
          variant="secondary"
          isLoading={add.isPending}
          onClick={() => add.mutate()}
        >
          {t({ en: "Add subcategories", bn: "সাব-ক্যাটাগরি যোগ করুন" })}
        </Button>
      </div>
    </Container>
  );
};

export const config = defineWidgetConfig({ zone: "promotion.details.before" });

export default PromotionSubcategoriesWidget;
