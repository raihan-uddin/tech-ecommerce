import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminProductCategory, DetailWidgetProps } from "@medusajs/framework/types";
import { ArrowDownMini, ArrowUpMini } from "@medusajs/icons";
import { Container, IconButton, Select, Switch, Text, toast } from "@medusajs/ui";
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

type Change = { attribute_id: string; display?: Display; is_facet?: boolean } | { order: string[] };

const SHOWN: Copy = { en: "Shown as a filter", bn: "ফিল্টার হিসেবে দেখায়" };
const HIDDEN: Copy = { en: "Not shown", bn: "দেখায় না" };

/**
 * The category's filters (issues 969, 1078): which spec attributes are shown in the category
 * sidebar, in what order, and how each is drawn. Saving needs `catalogue.edit`.
 */
const CategoryFacetsWidget = ({ data: category }: DetailWidgetProps<AdminProductCategory>) => {
  const { t } = useLang();
  const { can } = usePermissions();
  const qc = useQueryClient();
  const facets = useQuery({
    queryKey: ["category-facets", category.id],
    queryFn: () => apiGet<{ attributes: Row[] }>("/admin/attributes", { category_id: category.id }),
  });
  const save = useMutation({
    mutationFn: (body: Change) => apiPost(`/admin/categories/${category.id}/attributes`, body),
    onSuccess: () => {
      toast.success(t({ en: "Filters saved", bn: "ফিল্টার সেভ হয়েছে" }));
      qc.invalidateQueries({ queryKey: ["category-facets", category.id] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });

  const rows = facets.data?.attributes ?? [];
  const canEdit = can("catalogue.edit");
  const labelOf = (display: string) => DISPLAYS.find((d) => d.value === display)?.label;
  /** Swaps a row with its neighbour and saves the whole order. */
  const move = (from: number, to: number) => {
    const order = rows.map((r) => r.id);
    [order[from], order[to]] = [order[to]!, order[from]!];
    save.mutate({ order });
  };

  return (
    <Container className="divide-y p-0">
      <PageHeader
        level="h2"
        title={{ en: "Filters", bn: "ফিল্টার" }}
        help={{
          en: "The filters in this category's sidebar: which ones are shown, in what order, and how each is drawn. Brand, price and stock filters are always there.",
          bn: "এই ক্যাটাগরির সাইডবারের ফিল্টার: কোনগুলো দেখাবে, কোন ক্রমে, এবং প্রতিটি কীভাবে দেখাবে। ব্র্যান্ড, দাম ও স্টকের ফিল্টার সবসময় থাকে।",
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
          rows.map((row, i) => {
            const name = t(row.label);
            const current = labelOf(row.category.display);
            const shown = row.category.is_facet;
            return (
              <div key={row.id} className="flex items-center justify-between gap-x-4">
                <Text size="small" className={shown ? "" : "text-ui-fg-muted"}>
                  {name}
                </Text>
                {canEdit ? (
                  <div className="flex items-center gap-x-2">
                    <Switch
                      className="shrink-0"
                      checked={shown}
                      onCheckedChange={(is_facet) =>
                        save.mutate({ attribute_id: row.id, is_facet })
                      }
                      disabled={save.isPending}
                      aria-label={`${name}, ${t(SHOWN)}`}
                    />
                    <Select
                      value={row.category.display}
                      onValueChange={(display) =>
                        save.mutate({ attribute_id: row.id, display: display as Display })
                      }
                      disabled={save.isPending || !shown}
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
                    <IconButton
                      size="small"
                      variant="transparent"
                      disabled={save.isPending || i === 0}
                      onClick={() => move(i, i - 1)}
                      aria-label={`${name}, ${t({ en: "Move up", bn: "ওপরে নিন" })}`}
                    >
                      <ArrowUpMini />
                    </IconButton>
                    <IconButton
                      size="small"
                      variant="transparent"
                      disabled={save.isPending || i === rows.length - 1}
                      onClick={() => move(i, i + 1)}
                      aria-label={`${name}, ${t({ en: "Move down", bn: "নিচে নিন" })}`}
                    >
                      <ArrowDownMini />
                    </IconButton>
                  </div>
                ) : (
                  <Text size="small">
                    {shown ? (current ? t(current) : row.category.display) : t(HIDDEN)}
                  </Text>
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
