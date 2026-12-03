import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminProduct, DetailWidgetProps } from "@medusajs/framework/types";
import { Container, Heading, Select, Text, toast } from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiPending, Help } from "../components/notices";
import { usePermissions } from "../lib/permissions";
import { apiGet, apiPost, errorMessage, isApiMissing } from "../lib/sdk";

type Brand = { id: string; name: string };
const NONE = "__none";

/** Brand picker on the product page (#299). Changing the brand needs `catalogue.edit`. */
const ProductBrandWidget = ({ data: product }: DetailWidgetProps<AdminProduct>) => {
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
    queryFn: () => apiGet<{ brands: Brand[] }>("/admin/brands", { limit: 500 }),
    enabled: can("catalogue.edit"),
  });
  const save = useMutation({
    mutationFn: (brandId: string | null) =>
      apiPost(`/admin/products/${product.id}`, { additional_data: { brand_id: brandId } }),
    onSuccess: () => {
      toast.success("Brand saved");
      qc.invalidateQueries({ queryKey: ["product-brand", product.id] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const brand = current.data?.product.brand ?? null;
  return (
    <Container className="divide-y p-0">
      <div className="px-6 py-4">
        <Heading level="h2">Brand · ব্র্যান্ড</Heading>
      </div>
      <div className="flex flex-col gap-y-2 px-6 py-4">
        {brands.isError && isApiMissing(brands.error) ? (
          <ApiPending api="GET /admin/brands" />
        ) : can("catalogue.edit") ? (
          <Select
            value={brand?.id ?? NONE}
            onValueChange={(v) => save.mutate(v === NONE ? null : v)}
            disabled={save.isPending || !brands.data}
          >
            <Select.Trigger aria-label="Brand">
              <Select.Value />
            </Select.Trigger>
            <Select.Content>
              <Select.Item value={NONE}>No brand</Select.Item>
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
        <Help
          en="Shown on the product page and used for brand filters."
          bn="পণ্যের পাতায় দেখায় এবং ব্র্যান্ড ফিল্টারে ব্যবহার হয়।"
        />
      </div>
    </Container>
  );
};

export const config = defineWidgetConfig({ zone: "product.details.side.before" });

export default ProductBrandWidget;
