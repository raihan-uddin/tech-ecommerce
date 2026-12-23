import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminProduct, DetailWidgetProps } from "@medusajs/framework/types";
import { Button, Container, Heading, Input, Label, Text, toast } from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Help } from "../components/notices";
import { useLang } from "../lib/i18n";
import { usePermissions } from "../lib/permissions";
import { STOCK_DEFAULT, type StockSettings } from "../lib/settings";
import { productThreshold, thresholdText } from "../lib/stock-threshold";
import { apiGet, apiPost, errorText } from "../lib/sdk";

/**
 * This product's own "low stock" level (issue 817): `metadata.in_stock_min`, overriding Settings →
 * Business & legal → Stock for this product only. Empty = the shop's level. Saved through
 * `POST /admin/products/:id/stock-threshold` (`stock.edit`), which audits and refreshes the
 * website and search.
 */
const ProductStockThresholdWidget = ({ data: product }: DetailWidgetProps<AdminProduct>) => {
  const { t } = useLang();
  const { can } = usePermissions();
  const qc = useQueryClient();
  const editable = can("stock.edit");
  const saved = productThreshold(product.metadata);
  const [text, setText] = useState(saved === null ? "" : String(saved));
  useEffect(() => setText(saved === null ? "" : String(saved)), [product.id, saved]);

  const shop = useQuery({
    queryKey: ["settings", "stock"],
    queryFn: () => apiGet<{ value: StockSettings | null }>("/admin/settings/stock"),
  });
  const shopMin = shop.data?.value?.in_stock_min ?? STOCK_DEFAULT.in_stock_min;
  const value = thresholdText(text);

  const save = useMutation({
    mutationFn: () =>
      apiPost(`/admin/products/${product.id}/stock-threshold`, { in_stock_min: value.value }),
    onSuccess: () => {
      toast.success(t({ en: "Low-stock level saved", bn: "স্টক সীমিতের সীমা সেভ হয়েছে" }));
      qc.invalidateQueries({ queryKey: ["product", product.id] });
      qc.invalidateQueries({ queryKey: ["products"] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });

  return (
    <Container className="flex flex-col gap-y-3 px-6 py-4">
      <Heading level="h2">{t({ en: "Low stock level", bn: "স্টক সীমিতের সীমা" })}</Heading>
      <div className="flex items-end gap-x-2">
        <div className="flex flex-col gap-y-1">
          <Label htmlFor="product_in_stock_min">
            {t({ en: "“In stock” from this many units", bn: "কমপক্ষে এতগুলো থাকলে “স্টকে আছে”" })}
          </Label>
          <Input
            id="product_in_stock_min"
            type="number"
            min={1}
            step={1}
            className="w-32"
            placeholder={String(shopMin)}
            value={text}
            disabled={!editable}
            aria-invalid={!value.ok}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
        {editable && (
          <Button
            size="small"
            variant="secondary"
            disabled={!value.ok || value.value === saved}
            isLoading={save.isPending}
            onClick={() => save.mutate()}
          >
            {t({ en: "Save", bn: "সেভ করুন" })}
          </Button>
        )}
      </div>
      {value.ok ? (
        <Help
          en={`Leave it empty to use the shop's level (${shopMin}). Below it, customers see “Only N left”.`}
          bn={`খালি রাখলে দোকানের সীমা (${shopMin}) ব্যবহার হবে। এর কম থাকলে গ্রাহক দেখেন “মাত্র Nটি বাকি”।`}
        />
      ) : (
        <Text size="xsmall" className="text-ui-fg-error">
          {t({
            en: "Enter a whole number from 1 to 1000, or leave it empty.",
            bn: "১ থেকে ১০০০ এর মধ্যে একটি পূর্ণ সংখ্যা লিখুন, অথবা খালি রাখুন।",
          })}
        </Text>
      )}
    </Container>
  );
};

export const config = defineWidgetConfig({ zone: "product.details.side.after" });

export default ProductStockThresholdWidget;
