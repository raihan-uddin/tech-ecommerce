import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminProduct, DetailWidgetProps } from "@medusajs/framework/types";
import { Container, Select, Text, toast } from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PageHeader } from "../components/notices";
import { useLang } from "../lib/i18n";
import { usePermissions } from "../lib/permissions";
import { apiGet, apiPost, errorText } from "../lib/sdk";

type Brand = { id: string; name: string };
const NONE = "__none";

/** Brand picker on the product page (#299). Changing the brand needs `catalogue.edit`. */
const ProductBrandWidget = ({ data: product }: DetailWidgetProps<AdminProduct>) => {
  const { t } = useLang();
  const { can } = usePermissions();
  const qc = useQueryClient();
  const current = useQuery({
    queryKey: ["product-brand", product.id],
    queryFn: () =>
      apiGet<{ product: { brand?: Brand | null } }>(`/admin/products/${product.id}`, {
        fields: "id,+brand.id,+brand.name",
      }),
  });
  const brands = useQuery({
    queryKey: ["brands", "all"],
    queryFn: () => apiGet<{ brands: Brand[] }>("/admin/brands", { limit: 200 }),
    enabled: can("catalogue.edit"),
  });
  const save = useMutation({
    mutationFn: (brandId: string | null) =>
      apiPost(`/admin/products/${product.id}`, { additional_data: { brand_id: brandId } }),
    onSuccess: () => {
      toast.success(t({ en: "Brand saved", bn: "ব্র্যান্ড সেভ হয়েছে" }));
      qc.invalidateQueries({ queryKey: ["product-brand", product.id] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });

  const brand = current.data?.product.brand ?? null;
  return (
    <Container className="divide-y p-0">
      <PageHeader
        level="h2"
        title={{ en: "Brand", bn: "ব্র্যান্ড" }}
        help={{
          en: "Shown on the product page and used for brand filters.",
          bn: "পণ্যের পেজে দেখায় এবং ব্র্যান্ড ফিল্টারে ব্যবহার হয়।",
        }}
      />
      <div className="flex flex-col gap-y-2 px-6 py-4">
        {brands.isError ? (
          <Text size="small" className="text-ui-fg-error">
            {t(errorText(brands.error))}
          </Text>
        ) : can("catalogue.edit") ? (
          <Select
            value={brand?.id ?? NONE}
            onValueChange={(v) => save.mutate(v === NONE ? null : v)}
            disabled={save.isPending || !brands.data}
          >
            <Select.Trigger aria-label={t({ en: "Brand", bn: "ব্র্যান্ড" })}>
              <Select.Value />
            </Select.Trigger>
            <Select.Content>
              <Select.Item value={NONE}>{t({ en: "No brand", bn: "কোনো ব্র্যান্ড নেই" })}</Select.Item>
              {brands.data?.brands.map((b) => (
                <Select.Item key={b.id} value={b.id}>
                  {b.name}
                </Select.Item>
              ))}
            </Select.Content>
          </Select>
        ) : (
          <Text size="small">{brand?.name ?? "—"}</Text>
        )}
      </div>
    </Container>
  );
};

export const config = defineWidgetConfig({ zone: "product.details.side.before" });

export default ProductBrandWidget;
