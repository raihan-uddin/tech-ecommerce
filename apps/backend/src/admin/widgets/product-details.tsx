import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminProduct, DetailWidgetProps } from "@medusajs/framework/types";
import { Button, Container, Label, Switch, Text, toast } from "@medusajs/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { TextField } from "../components/content-fields";
import { Help, PageHeader } from "../components/notices";
import {
  CONTENT_LIMITS,
  contentErrors,
  productDetailsFormFrom,
  productDetailsPatch,
  type ProductDetailsForm,
} from "../lib/content";
import { useLang, type Text as Copy } from "../lib/i18n";
import { usePermissions } from "../lib/permissions";
import { apiPost, errorText } from "../lib/sdk";

const L = CONTENT_LIMITS;

/**
 * The product facts the product page prints from metadata (issue 297): model number, MPN,
 * warranty months, key features, the extra spec rows and the "no photo yet" flag. They come from
 * the one-time import; this is where staff correct them. Saved through
 * `POST /admin/products/:id/details`, which checks every value and records who changed what.
 * Needs `catalogue.edit_content` or `catalogue.edit`; the warranty needs `catalogue.edit`.
 * Also the home page's "Featured" switch (issue 1118), which needs `catalogue.edit` too.
 */
const ProductDetailsWidget = ({ data: product }: DetailWidgetProps<AdminProduct>) => {
  const { t } = useLang();
  const { can, canAny } = usePermissions();
  const qc = useQueryClient();
  const saved = productDetailsFormFrom(product.metadata);
  const [form, setForm] = useState<ProductDetailsForm>(saved);
  useEffect(() => setForm(productDetailsFormFrom(product.metadata)), [product.metadata]);

  const canEdit = canAny("catalogue.edit_content", "catalogue.edit");
  const patch = productDetailsPatch(saved, form);
  const errors = patch ? contentErrors("product_details", patch) : {};
  const invalid = Object.keys(errors).length > 0;
  const set = (next: Partial<ProductDetailsForm>) => setForm({ ...form, ...next });
  /** A list's own error, or the first error of one of its lines, named by the line. */
  const listError = (key: string): Copy | undefined => {
    if (errors[key]) return errors[key];
    const line = Object.entries(errors).find(([path]) => path.startsWith(`${key}.`));
    if (!line) return undefined;
    const name = line[0].slice(key.length + 1);
    return key === "key_specs"
      ? { en: `“${name}”: ${line[1].en}`, bn: `“${name}”: ${line[1].bn}` }
      : line[1];
  };

  const save = useMutation({
    mutationFn: () => apiPost(`/admin/products/${product.id}/details`, patch!),
    onSuccess: () => {
      toast.success(t({ en: "Product details saved", bn: "পণ্যের তথ্য সেভ হয়েছে" }));
      qc.invalidateQueries({ queryKey: ["product", product.id] });
      qc.invalidateQueries({ queryKey: ["products"] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });

  return (
    <Container className="divide-y p-0">
      <PageHeader
        level="h2"
        langSwitch={false}
        title={{ en: "Model, warranty and key specs", bn: "মডেল, ওয়ারেন্টি ও মূল স্পেক" }}
        help={{
          en: "Shown on the product page. Plain text. Anything you leave empty is not shown.",
          bn: "পণ্যের পেজে দেখায়। সাধারণ লেখা। যা ফাঁকা রাখবেন, তা দেখাবে না।",
        }}
      />
      <div className="flex flex-col gap-y-3 px-6 py-4">
        <TextField
          id="product_details_model_number"
          label={{ en: "Model number", bn: "মডেল নম্বর" }}
          value={form.model_number}
          max={L.model}
          disabled={!canEdit}
          error={errors.model_number}
          onChange={(model_number) => set({ model_number })}
        />
        <TextField
          id="product_details_mpn"
          label={{ en: "Maker's part number (MPN)", bn: "নির্মাতার পার্ট নম্বর (MPN)" }}
          value={form.mpn}
          max={L.model}
          disabled={!canEdit}
          error={errors.mpn}
          onChange={(mpn) => set({ mpn })}
        />
        <Help
          en="The model number is printed on the page and used in the Google title. The part number is only sent to Google; leave it empty if you do not know it."
          bn="মডেল নম্বর পেজে দেখায় এবং Google টাইটেলে ব্যবহার হয়। পার্ট নম্বর শুধু Google-কে পাঠানো হয়; জানা না থাকলে ফাঁকা রাখুন।"
        />
        <TextField
          id="product_details_warranty"
          label={{ en: "Warranty (months)", bn: "ওয়ারেন্টি (মাস)" }}
          value={form.warranty}
          placeholder="12"
          disabled={!can("catalogue.edit")}
          error={errors.warranty}
          onChange={(warranty) => set({ warranty })}
        />
        <Help
          en="Whole months, such as 12 or 24. Empty = the page promises no warranty. Only write what the maker or the shop really gives."
          bn="পূর্ণ মাস লিখুন, যেমন 12 বা 24। ফাঁকা রাখলে পেজে কোনো ওয়ারেন্টির কথা থাকবে না। নির্মাতা বা দোকান সত্যিই যা দেয়, শুধু তা-ই লিখুন।"
        />
      </div>
      <div className="flex flex-col gap-y-3 px-6 py-4">
        <TextField
          id="product_details_features"
          label={{ en: "Key features", bn: "মূল বৈশিষ্ট্য" }}
          value={form.features}
          rows={4}
          disabled={!canEdit}
          error={listError("features")}
          onChange={(features) => set({ features })}
        />
        <Help
          en={`One feature per line, at most ${L.list_items} lines.`}
          bn={`প্রতি লাইনে একটি বৈশিষ্ট্য, সর্বোচ্চ ${L.list_items} লাইন।`}
        />
        <TextField
          id="product_details_key_specs"
          label={{ en: "Extra spec rows", bn: "বাড়তি স্পেকের সারি" }}
          value={form.key_specs}
          rows={6}
          placeholder="Resolution: 4MP"
          disabled={!canEdit}
          error={listError("key_specs")}
          onChange={(key_specs) => set({ key_specs })}
        />
        <Help
          en="One row per line, written as “Name: value”, for example “Resolution: 4MP”. These rows come after the ones in the Specifications card; a row with the same name as one there is not shown twice."
          bn="প্রতি লাইনে একটি সারি, “নাম: মান” আকারে লিখুন, যেমন “Resolution: 4MP”। এই সারিগুলো স্পেসিফিকেশন কার্ডের সারির পরে দেখায়; সেখানে একই নামের সারি থাকলে দুবার দেখাবে না।"
        />
      </div>
      <div className="flex flex-col gap-y-3 px-6 py-4">
        <div className="flex items-center justify-between gap-x-4">
          <div>
            <Label htmlFor="product_details_needs_photo">
              {t({ en: "No real photo yet", bn: "এখনো আসল ছবি নেই" })}
            </Label>
            <Help
              en="On: the shop shows its “no photo” picture and keeps the product out of Google. After you upload a real photo in Media, switch this off; if the product is still hidden from Google, also switch off “Hide from Google” in the SEO card."
              bn="চালু থাকলে দোকানে “ছবি নেই” ছবিটি দেখায় এবং পণ্যটি Google-এ দেখায় না। মিডিয়াতে আসল ছবি আপলোড করার পর এটি বন্ধ করুন; এরপরও পণ্যটি Google থেকে লুকানো থাকলে SEO কার্ডে “Google থেকে লুকান” বন্ধ করুন।"
            />
          </div>
          <Switch
            className="shrink-0"
            id="product_details_needs_photo"
            checked={form.needs_photo}
            disabled={!canEdit}
            onCheckedChange={(needs_photo) => set({ needs_photo })}
          />
        </div>
        <div className="flex items-center justify-between gap-x-4">
          <div>
            <Label htmlFor="product_details_featured">
              {t({
                en: "Show first in Featured on the home page",
                bn: "হোম পেজের “বাছাই করা পণ্য” অংশে আগে দেখান",
              })}
            </Label>
            <Help
              en="On: this product comes before the newest ones in the home page's Featured row. A product hidden from Google is not shown there."
              bn="চালু থাকলে হোম পেজের “বাছাই করা পণ্য” সারিতে এই পণ্যটি নতুন পণ্যগুলোর আগে দেখায়। Google থেকে লুকানো পণ্য সেখানে দেখায় না।"
            />
          </div>
          <Switch
            className="shrink-0"
            id="product_details_featured"
            checked={form.featured}
            disabled={!can("catalogue.edit")}
            onCheckedChange={(featured) => set({ featured })}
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
              disabled={!patch || invalid}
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

export const config = defineWidgetConfig({ zone: "product.details.after" });

export default ProductDetailsWidget;
