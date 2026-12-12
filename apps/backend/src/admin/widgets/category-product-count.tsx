import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminProductCategory, DetailWidgetProps } from "@medusajs/framework/types";
import { Container, Text } from "@medusajs/ui";
import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "../components/notices";
import { useLang } from "../lib/i18n";
import { apiGet, errorText } from "../lib/sdk";

type Counts = Record<string, { own: number; total: number }>;
type Child = { id: string; name: string };

/**
 * How many products the category holds (issue 1160, Figma A06): its own, the total with its
 * sub-categories, and each sub-category's count. Numbers come from `GET
 * /admin/categories/product-counts`; drafts are included.
 */
const CategoryProductCountWidget = ({
  data: category,
}: DetailWidgetProps<AdminProductCategory>) => {
  const { t } = useLang();
  const counts = useQuery({
    queryKey: ["category-product-counts"],
    queryFn: () => apiGet<{ counts: Counts }>("/admin/categories/product-counts"),
  });
  const children = useQuery({
    queryKey: ["category-children", category.id],
    queryFn: () =>
      apiGet<{ product_categories: Child[] }>("/admin/product-categories", {
        parent_category_id: category.id,
        fields: "id,name",
        limit: "200",
      }),
  });

  const all = counts.data?.counts;
  const mine = all?.[category.id];
  const subs = children.data?.product_categories ?? [];

  return (
    <Container className="divide-y p-0">
      <PageHeader
        level="h2"
        title={{ en: "Products in this category", bn: "এই ক্যাটাগরির পণ্য" }}
        help={{
          en: "Counts every product, drafts included. A product in several sub-categories is counted once.",
          bn: "ড্রাফট সহ সব পণ্য গোনা হয়। একাধিক সাব-ক্যাটাগরিতে থাকা পণ্য একবারই গোনা হয়।",
        }}
      />
      <div className="flex flex-col gap-y-3 px-6 py-4">
        {counts.isError ? (
          <Text size="small" className="text-ui-fg-error">
            {t(errorText(counts.error))}
          </Text>
        ) : !mine ? null : (
          <>
            <div className="flex items-center justify-between">
              <Text size="small">{t({ en: "In this category", bn: "এই ক্যাটাগরিতে" })}</Text>
              <Text size="small" weight="plus">
                {mine.own}
              </Text>
            </div>
            <div className="flex items-center justify-between">
              <Text size="small">{t({ en: "With sub-categories", bn: "সাব-ক্যাটাগরি সহ" })}</Text>
              <Text size="small" weight="plus">
                {mine.total}
              </Text>
            </div>
            {subs.map((c) => (
              <div key={c.id} className="flex items-center justify-between pl-4">
                <Text size="small" className="text-ui-fg-subtle">
                  {c.name}
                </Text>
                <Text size="small">{all?.[c.id]?.total ?? 0}</Text>
              </div>
            ))}
          </>
        )}
      </div>
    </Container>
  );
};

export const config = defineWidgetConfig({ zone: "product_category.details.before" });

export default CategoryProductCountWidget;
