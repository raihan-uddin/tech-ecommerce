import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminProduct, DetailWidgetProps } from "@medusajs/framework/types";
import { Button, Container, Label, Switch, Text, toast } from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { SeoFields, TextField } from "../components/content-fields";
import { SerpPreview } from "../components/serp-preview";
import { Help, PageHeader } from "../components/notices";
import {
  changedKeys,
  CONTENT_LIMITS,
  contentErrors,
  noindexFromMetadata,
  seoTextFromMetadata,
  type SeoText,
} from "../lib/content";
import { useLang } from "../lib/i18n";
import { usePermissions } from "../lib/permissions";
import { canonicalWarning, CANONICAL_FALLBACK_NOTE, type CanonicalProblem } from "../lib/seo";
import { apiGet, apiPost, errorText } from "../lib/sdk";

/** The product-only SEO fields (issue 304), as the form holds them. */
type ProductExtra = { canonical_url: string; gtin: string; mpn: string; merchant_feed: boolean };

const text = (v: unknown) => (typeof v === "string" ? v : "");
const extraFromMetadata = (m: Record<string, unknown> | null | undefined): ProductExtra => ({
  canonical_url: text(m?.canonical_url),
  gtin: text(m?.gtin),
  mpn: text(m?.mpn),
  // Listed unless staff switched it off.
  merchant_feed: m?.merchant_feed !== false,
});

/**
 * The product page's search overrides (issue 304): title, description (English and Bangla) and
 * the sharing image; the canonical page, the Merchant Center / Meta feed switch, GTIN and MPN.
 * Saved through `POST /admin/products/:id/seo`, which checks them with the storefront's own read
 * rules and records who changed what. A search result preview shows the title and description
 * about as Google cuts them. "Hide from Google" is the product's `seo_noindex` flag on the
 * product route; it also needs `content.publish` (or `catalogue.edit`).
 */
const ProductSeoWidget = ({ data: product }: DetailWidgetProps<AdminProduct>) => {
  const { t } = useLang();
  const { can, canAny } = usePermissions();
  const qc = useQueryClient();
  const saved = seoTextFromMetadata(product.metadata);
  const savedNoindex = noindexFromMetadata(product.metadata);
  const [form, setForm] = useState<SeoText>(saved);
  const [noindex, setNoindex] = useState(savedNoindex);
  const savedExtra = extraFromMetadata(product.metadata);
  const [extra, setExtra] = useState<ProductExtra>(savedExtra);
  useEffect(() => {
    setForm(seoTextFromMetadata(product.metadata));
    setNoindex(noindexFromMetadata(product.metadata));
    setExtra(extraFromMetadata(product.metadata));
  }, [product.metadata]);

  const canEdit = canAny("catalogue.edit_content", "catalogue.edit");
  const canNoindex = can("catalogue.edit") || can("catalogue.edit_content", "content.publish");
  const textPatch = changedKeys(saved, form);
  const extraPatch = changedKeys(savedExtra, extra);
  const patch = textPatch || extraPatch ? { ...textPatch, ...extraPatch } : null;
  const errors = patch ? contentErrors("product_seo", patch) : {};
  // A full link is checked by the server (is it this shop?) and saved as its path.
  if (/^https?:\/\//i.test(extra.canonical_url.trim())) delete errors.canonical_url;
  const invalid = Object.keys(errors).length > 0;
  const noindexChanged = noindex !== savedNoindex;

  // Warn when the canonical page is hidden from Google, redirects or does not exist (issue 1324).
  // The server judges; the field is checked a moment after typing stops.
  const [typedCanonical, setTypedCanonical] = useState(extra.canonical_url.trim());
  useEffect(() => {
    const id = setTimeout(() => setTypedCanonical(extra.canonical_url.trim()), 500);
    return () => clearTimeout(id);
  }, [extra.canonical_url]);
  const canonicalCheck = useQuery({
    queryKey: ["canonical-check", typedCanonical, product.handle],
    queryFn: () =>
      apiGet<{ problem: CanonicalProblem | null }>("/admin/seo/canonical-check", {
        path: typedCanonical,
        handle: product.handle,
      }),
    enabled: typedCanonical.startsWith("/"),
    retry: false,
  });
  const canonicalNote = typedCanonical.startsWith("/")
    ? canonicalWarning(canonicalCheck.data?.problem)
    : null;

  // The shop's address for the preview's link line (the Home banners defaults carry it, as on
  // Campaign pages). A role without `content.view` sees the path alone.
  const site = useQuery({
    queryKey: ["home-banners-defaults"],
    queryFn: () => apiGet<{ site_url: string | null }>("/admin/home-banners/defaults"),
    enabled: can("content.view"),
    retry: false,
  });
  const siteUrl = site.data?.site_url;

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
        <SerpPreview
          lang="en"
          title={form.seo_title || product.title}
          description={form.seo_description || product.description || ""}
          path={`/${product.handle}`}
          siteUrl={siteUrl}
        />
        <SerpPreview
          lang="bn"
          title={form.seo_title_bn || form.seo_title || product.title}
          description={form.seo_description_bn || form.seo_description || product.description || ""}
          path={`/bn/${product.handle}`}
          siteUrl={siteUrl}
        />
        <TextField
          id="product_canonical_url"
          label={{ en: "Canonical page", bn: "ক্যানোনিকাল পেজ" }}
          value={extra.canonical_url}
          onChange={(canonical_url) => setExtra({ ...extra, canonical_url })}
          error={errors.canonical_url}
          disabled={!canEdit}
          max={CONTENT_LIMITS.url}
          placeholder={`/${product.handle}`}
        />
        <Help
          en="Leave empty: this page is its own canonical. Only another page of this shop is allowed."
          bn="ফাঁকা রাখলে এই পেজই ক্যানোনিকাল। শুধু এই দোকানের অন্য পেজ দেওয়া যাবে।"
        />
        {canonicalNote && (
          <Text size="small" className="text-ui-fg-error" role="alert" id="canonical_warning">
            {t(canonicalNote)} {t(CANONICAL_FALLBACK_NOTE)}
          </Text>
        )}
        <div className="grid grid-cols-2 gap-x-3">
          <TextField
            id="product_gtin"
            label={{ en: "GTIN (barcode)", bn: "GTIN (বারকোড)" }}
            value={extra.gtin}
            onChange={(gtin) => setExtra({ ...extra, gtin })}
            error={errors.gtin}
            disabled={!canEdit}
            max={20}
            placeholder="EAN / UPC"
          />
          <TextField
            id="product_mpn"
            label={{ en: "MPN (maker's part number)", bn: "MPN (নির্মাতার পার্ট নম্বর)" }}
            value={extra.mpn}
            onChange={(mpn) => setExtra({ ...extra, mpn })}
            error={errors.mpn}
            disabled={!canEdit}
            max={70}
          />
        </div>
        <div className="flex items-center justify-between gap-x-2">
          <div>
            <Label htmlFor="merchant_feed">
              {t({
                en: "List in Google Merchant Center and Meta",
                bn: "Google Merchant Center ও Meta-তে দেখান",
              })}
            </Label>
            <Help
              en="Off: the product is left out of both product feeds. The page itself is not affected."
              bn="বন্ধ করলে পণ্যটি দুটি প্রোডাক্ট ফিডেই থাকবে না। পেজটির কোনো পরিবর্তন হবে না।"
            />
          </div>
          <Switch
            className="shrink-0"
            id="merchant_feed"
            checked={extra.merchant_feed}
            disabled={!canEdit}
            onCheckedChange={(merchant_feed) => setExtra({ ...extra, merchant_feed })}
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
            className="shrink-0"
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
