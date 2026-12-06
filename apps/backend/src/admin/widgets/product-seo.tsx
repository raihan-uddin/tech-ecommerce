import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminProduct, DetailWidgetProps } from "@medusajs/framework/types";
import { Button, Container, Label, Switch, Text, toast } from "@medusajs/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { SeoFields } from "../components/content-fields";
import { Help, PageHeader } from "../components/notices";
import {
  changedKeys,
  contentErrors,
  noindexFromMetadata,
  seoTextFromMetadata,
  type SeoText,
} from "../lib/content";
import { useLang } from "../lib/i18n";
import { usePermissions } from "../lib/permissions";
import { apiPost, errorText } from "../lib/sdk";

/**
 * The product page's search overrides (issue 304): title, description (English and Bangla) and
 * the sharing image, saved through `POST /admin/products/:id/seo`, which checks them with the
 * storefront's own read rules and records who changed what. "Hide from Google" is the product's
 * `seo_noindex` flag on the product route; it also needs `content.publish` (or `catalogue.edit`).
 */
const ProductSeoWidget = ({ data: product }: DetailWidgetProps<AdminProduct>) => {
  const { t } = useLang();
  const { can, canAny } = usePermissions();
  const qc = useQueryClient();
  const saved = seoTextFromMetadata(product.metadata);
  const savedNoindex = noindexFromMetadata(product.metadata);
  const [form, setForm] = useState<SeoText>(saved);
  const [noindex, setNoindex] = useState(savedNoindex);
  useEffect(() => {
    setForm(seoTextFromMetadata(product.metadata));
    setNoindex(noindexFromMetadata(product.metadata));
  }, [product.metadata]);

  const canEdit = canAny("catalogue.edit_content", "catalogue.edit");
  const canNoindex = can("catalogue.edit") || can("catalogue.edit_content", "content.publish");
  const patch = changedKeys(saved, form);
  const errors = patch ? contentErrors("product_seo", patch) : {};
  const invalid = Object.keys(errors).length > 0;
  const noindexChanged = noindex !== savedNoindex;

  const save = useMutation({
    mutationFn: async () => {
      if (patch) await apiPost(`/admin/products/${product.id}/seo`, patch);
      if (noindexChanged) {
        await apiPost(`/admin/products/${product.id}`, { metadata: { seo_noindex: noindex } });
      }
    },
    onSuccess: () => toast.success(t({ en: "SEO saved", bn: "SEO সেভ হয়েছে" })),
    onError: (e) => toast.error(t(errorText(e))),
    // Also after an error: the first of the two saves may have gone through.
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["product", product.id] });
      qc.invalidateQueries({ queryKey: ["products"] });
    },
  });

  return (
    <Container className="divide-y p-0">
      <PageHeader
        level="h2"
        langSwitch={false}
        title={{ en: "Search engines (SEO)", bn: "সার্চ ইঞ্জিন (SEO)" }}
        help={{
          en: "Leave empty to use the product name and description.",
          bn: "ফাঁকা রাখলে পণ্যের নাম ও বিবরণ ব্যবহার হবে।",
        }}
      />
      <div className="flex flex-col gap-y-3 px-6 py-4">
        <SeoFields
          idPrefix="product"
          form={form}
          onChange={(next) => setForm({ ...form, ...next })}
          errors={errors}
          disabled={!canEdit}
        />
        <div className="flex items-center justify-between gap-x-2">
          <div>
            <Label htmlFor="seo_noindex">
              {t({ en: "Hide from Google (noindex)", bn: "Google থেকে লুকান (noindex)" })}
            </Label>
            <Help
              en="Only for pages that must not appear in search."
              bn="শুধু যে পেজ সার্চে দেখানো যাবে না, তার জন্য চালু করুন।"
            />
          </div>
          <Switch
            id="seo_noindex"
            checked={noindex}
            disabled={!canNoindex}
            onCheckedChange={setNoindex}
          />
        </div>
        {canEdit && (
          <div className="flex items-center justify-end gap-x-3">
            {invalid && (
              <Text size="small" className="text-ui-fg-error" role="alert">
                {t({
                  en: "Fix the fields marked in red, then save.",
                  bn: "লাল চিহ্নিত ঘরগুলো ঠিক করে সেভ করুন।",
                })}
              </Text>
            )}
            <Button
              size="small"
              disabled={(!patch && !noindexChanged) || invalid}
              isLoading={save.isPending}
              onClick={() => save.mutate()}
            >
              {t({ en: "Save", bn: "সেভ করুন" })}
            </Button>
          </div>
        )}
      </div>
    </Container>
  );
};

export const config = defineWidgetConfig({ zone: "product.details.side.after" });

export default ProductSeoWidget;
