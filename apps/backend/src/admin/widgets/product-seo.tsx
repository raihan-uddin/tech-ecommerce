import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminProduct, DetailWidgetProps } from "@medusajs/framework/types";
import { Button, Container, Input, Label, Switch, Text, Textarea, toast } from "@medusajs/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Help, PageHeader } from "../components/notices";
import { useLang } from "../lib/i18n";
import { SEO_LIMITS, seoFromMetadata, seoPatch, type Seo } from "../lib/catalogue";
import { usePermissions } from "../lib/permissions";
import { apiPost, errorText } from "../lib/sdk";

/**
 * SEO title, description and "hide from Google" on the product page. Stored in product metadata
 * through the core product route; content editors may save these keys, `seo_noindex` also needs
 * `content.publish` (or `catalogue.edit`), as the server checks.
 */
const ProductSeoWidget = ({ data: product }: DetailWidgetProps<AdminProduct>) => {
  const { t } = useLang();
  const { can, canAny } = usePermissions();
  const qc = useQueryClient();
  const saved = seoFromMetadata(product.metadata);
  const [form, setForm] = useState<Seo>(saved);
  useEffect(() => setForm(seoFromMetadata(product.metadata)), [product.metadata]);

  const canEdit = canAny("catalogue.edit_content", "catalogue.edit");
  const canNoindex = can("catalogue.edit") || can("catalogue.edit_content", "content.publish");
  const patch = seoPatch(saved, form);
  const save = useMutation({
    mutationFn: () => apiPost(`/admin/products/${product.id}`, { metadata: patch! }),
    onSuccess: () => {
      toast.success(t({ en: "SEO saved", bn: "SEO সেভ হয়েছে" }));
      qc.invalidateQueries({ queryKey: ["product", product.id] });
      qc.invalidateQueries({ queryKey: ["products"] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });

  const counter = (k: keyof typeof SEO_LIMITS) => (
    <Text
      size="xsmall"
      className={form[k].length > SEO_LIMITS[k] ? "text-ui-fg-error" : "text-ui-fg-muted"}
    >
      {form[k].length}/{SEO_LIMITS[k]}
    </Text>
  );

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
        <div className="flex flex-col gap-y-1">
          <div className="flex justify-between">
            <Label htmlFor="seo_title">{t({ en: "SEO title", bn: "SEO টাইটেল" })}</Label>
            {counter("seo_title")}
          </div>
          <Input
            id="seo_title"
            value={form.seo_title}
            disabled={!canEdit}
            onChange={(e) => setForm({ ...form, seo_title: e.target.value })}
          />
        </div>
        <div className="flex flex-col gap-y-1">
          <div className="flex justify-between">
            <Label htmlFor="seo_description">{t({ en: "SEO description", bn: "SEO বিবরণ" })}</Label>
            {counter("seo_description")}
          </div>
          <Textarea
            id="seo_description"
            rows={3}
            value={form.seo_description}
            disabled={!canEdit}
            onChange={(e) => setForm({ ...form, seo_description: e.target.value })}
          />
        </div>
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
            checked={form.seo_noindex}
            disabled={!canNoindex}
            onCheckedChange={(v) => setForm({ ...form, seo_noindex: v })}
          />
        </div>
        {canEdit && (
          <div className="flex justify-end">
            <Button
              size="small"
              disabled={!patch}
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
