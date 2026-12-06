import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminProductCategory, DetailWidgetProps } from "@medusajs/framework/types";
import { Container, Select, Text, toast } from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PageHeader } from "../components/notices";
import type { Text as Copy } from "../lib/i18n";
import { useLang } from "../lib/i18n";
import { usePermissions } from "../lib/permissions";
import { apiGet, apiPost, errorText } from "../lib/sdk";

type Display = "checkbox" | "range" | "chip";

const DISPLAYS: { value: Display; label: Copy }[] = [
  { value: "checkbox", label: { en: "Checkboxes", bn: "চেকবক্স" } },
  { value: "range", label: { en: "Range", bn: "রেঞ্জ" } },
  { value: "chip", label: { en: "Pills", bn: "পিল" } },
];

type Row = {
  id: string;
  key: string;
  label: Copy;
  category: { rank: number; is_facet: boolean; display: Display };
};

/** How each facet is drawn on the category page (issue 969). Saving needs `catalogue.edit`. */
const CategoryFacetsWidget = ({ data: category }: DetailWidgetProps<AdminProductCategory>) => {
  const { t } = useLang();
  const { can } = usePermissions();
  const qc = useQueryClient();
  const facets = useQuery({
    queryKey: ["category-facets", category.id],
    queryFn: () => apiGet<{ attributes: Row[] }>("/admin/attributes", { category_id: category.id }),
  });
  const save = useMutation({
    mutationFn: (body: { attribute_id: string; display: Display }) =>
      apiPost(`/admin/categories/${category.id}/attributes`, body),
    onSuccess: () => {
      toast.success(t({ en: "Filter display saved", bn: "ফিল্টারের চেহারা সেভ হয়েছে" }));
      qc.invalidateQueries({ queryKey: ["category-facets", category.id] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });

  const rows = (facets.data?.attributes ?? []).filter((a) => a.category.is_facet);
  const labelOf = (display: string) => DISPLAYS.find((d) => d.value === display)?.label;

  return (
    <Container className="divide-y p-0">
      <PageHeader
        level="h2"
        title={{ en: "Filter display", bn: "ফিল্টারের চেহারা" }}
        help={{
          en: "How each filter is drawn in the category sidebar.",
          bn: "ক্যাটাগরির সাইডবারে প্রতিটি ফিল্টার কীভাবে দেখাবে।",
        }}
      />
      <div className="flex flex-col gap-y-3 px-6 py-4">
        {facets.isError ? (
          <Text size="small" className="text-ui-fg-error">
            {t(errorText(facets.error))}
          </Text>
        ) : facets.isPending ? null : rows.length === 0 ? (
          <Text size="small">
            {t({ en: "No filters on this category.", bn: "এই ক্যাটাগরিতে কোনো ফিল্টার নেই।" })}
          </Text>
        ) : (
          rows.map((row) => {
            const name = t(row.label);
            const current = labelOf(row.category.display);
            return (
              <div key={row.id} className="flex items-center justify-between gap-x-4">
                <Text size="small">{name}</Text>
                {can("catalogue.edit") ? (
                  <Select
                    value={row.category.display}
                    onValueChange={(display) =>
                      save.mutate({ attribute_id: row.id, display: display as Display })
                    }
                    disabled={save.isPending}
                  >
                    <Select.Trigger
                      aria-label={`${name}, ${t({ en: "Filter display", bn: "ফিল্টারের চেহারা" })}`}
                    >
                      <Select.Value />
                    </Select.Trigger>
                    <Select.Content>
                      {DISPLAYS.map((d) => (
                        <Select.Item key={d.value} value={d.value}>
                          {t(d.label)}
                        </Select.Item>
                      ))}
                    </Select.Content>
                  </Select>
                ) : (
                  <Text size="small">{current ? t(current) : row.category.display}</Text>
                )}
              </div>
            );
          })
        )}
      </div>
    </Container>
  );
};

export const config = defineWidgetConfig({ zone: "product_category.details.after" });

export default CategoryFacetsWidget;
