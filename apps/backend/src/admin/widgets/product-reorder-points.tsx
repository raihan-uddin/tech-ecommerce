import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminProduct, DetailWidgetProps } from "@medusajs/framework/types";
import { Button, Container, Heading, Input, Table, Text, toast } from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Help } from "../components/notices";
import { ScrollTable } from "../components/scroll-table";
import { useLang } from "../lib/i18n";
import { usePermissions } from "../lib/permissions";
import {
  cellKey,
  changedPoints,
  pointText,
  savedTexts,
  type ProductReorderPoints,
} from "../lib/reorder-points";
import { apiGet, apiPost, errorText } from "../lib/sdk";

/**
 * Reorder points of a product (issue 316): for each variant whose stock is tracked, the stock
 * at which it should be reordered, over all locations and at each location. An empty box = no
 * point. Read with `stock.view`; saved with `stock.edit` through POST /admin/reorder-points,
 * one changed box at a time (staff limited to a location can change their own location's box
 * only; the server checks again and writes each change to the activity log).
 */
const ProductReorderPointsWidget = ({ data: product }: DetailWidgetProps<AdminProduct>) => {
  const { t, lang } = useLang();
  const { can } = usePermissions();
  const qc = useQueryClient();
  const queryKey = ["product-reorder-points", product.id];
  const q = useQuery({
    queryKey,
    queryFn: () => apiGet<ProductReorderPoints>(`/admin/products/${product.id}/reorder-points`),
    enabled: can("stock.view"),
  });
  const saved = useMemo(() => savedTexts(q.data?.reorder_points ?? []), [q.data]);
  const [draft, setDraft] = useState<Record<string, string>>({});
  useEffect(() => setDraft(saved), [saved]);
  const changes = changedPoints(saved, draft);

  const save = useMutation({
    mutationFn: async () => {
      for (const body of changes ?? []) await apiPost("/admin/reorder-points", body);
    },
    onSuccess: () => toast.success(t({ en: "Reorder points saved", bn: "রিঅর্ডার সীমা সেভ হয়েছে" })),
    onError: (e) => toast.error(t(errorText(e))),
    // Also after a failure: the boxes saved before it must show as saved.
    onSettled: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey }),
        qc.invalidateQueries({ queryKey: ["stock-by-location"] }),
      ]),
  });

  if (!can("stock.view") || !q.data || !q.data.variants.length) return null;
  const { variants, locations, all_locations_editable } = q.data;
  const columns = [
    {
      id: null as string | null,
      name: t({ en: "All locations", bn: "সব লোকেশন" }),
      editable: all_locations_editable,
    },
    ...locations,
  ];
  const editable = columns.some((c) => c.editable);

  return (
    <Container className="divide-y p-0" lang={lang}>
      <div className="flex flex-col gap-y-1 px-6 py-4">
        <Heading level="h2">{t({ en: "Reorder points", bn: "রিঅর্ডার সীমা" })}</Heading>
        <Help
          en="Reorder this product when no more than this many can be sold. Leave a box empty for no reorder point. “All locations” counts together the stock of all the locations the shop sells from."
          bn="যতগুলো বিক্রি করা যায় তা এই সংখ্যায় বা তার নিচে নামলে পণ্যটি আবার অর্ডার করতে হবে। রিঅর্ডার সীমা না চাইলে ঘরটি খালি রাখুন। “সব লোকেশন” মানে দোকান যেসব লোকেশন থেকে বিক্রি করে, সেগুলোর স্টক একসাথে।"
        />
      </div>
      <ScrollTable label={{ en: "Reorder points", bn: "রিঅর্ডার সীমা" }}>
        <Table.Header>
          <Table.Row>
            <Table.HeaderCell>{t({ en: "Variant", bn: "ভ্যারিয়েন্ট" })}</Table.HeaderCell>
            {columns.map((c) => (
              <Table.HeaderCell key={c.id ?? "all"}>{c.name}</Table.HeaderCell>
            ))}
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {variants.map((v) => {
            const name = v.sku || v.title || v.id;
            return (
              <Table.Row key={v.id}>
                <Table.Cell>
                  {v.title}
                  {v.sku && (
                    <Text size="xsmall" className="text-ui-fg-subtle">
                      {v.sku}
                    </Text>
                  )}
                </Table.Cell>
                {columns.map((c) => {
                  const key = cellKey(v.id, c.id);
                  const text = draft[key] ?? "";
                  return (
                    <Table.Cell key={c.id ?? "all"}>
                      <Input
                        size="small"
                        inputMode="numeric"
                        className="w-24"
                        aria-label={`${t({ en: "Reorder at", bn: "রিঅর্ডার সীমা" })}: ${name}, ${c.name}`}
                        aria-invalid={!pointText(text).ok}
                        disabled={!c.editable}
                        value={text}
                        onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
                      />
                    </Table.Cell>
                  );
                })}
              </Table.Row>
            );
          })}
        </Table.Body>
      </ScrollTable>
      {editable && (
        <div className="flex items-center gap-x-3 px-6 py-4">
          <Button
            size="small"
            variant="secondary"
            disabled={!changes?.length}
            isLoading={save.isPending}
            onClick={() => save.mutate()}
          >
            {t({ en: "Save reorder points", bn: "রিঅর্ডার সীমা সেভ করুন" })}
          </Button>
          {changes === null && (
            <Text size="xsmall" className="text-ui-fg-error" role="alert">
              {t({
                en: "Enter a whole number from 0 to 1,000,000, or leave the box empty.",
                bn: "0 থেকে 10,00,000 এর মধ্যে একটি পূর্ণ সংখ্যা লিখুন, অথবা ঘরটি খালি রাখুন।",
              })}
            </Text>
          )}
        </div>
      )}
    </Container>
  );
};

export const config = defineWidgetConfig({ zone: "product.details.after" });

export default ProductReorderPointsWidget;
