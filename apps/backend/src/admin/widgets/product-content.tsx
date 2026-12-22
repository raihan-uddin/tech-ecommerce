import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminProduct, DetailWidgetProps } from "@medusajs/framework/types";
import { Button, Container, Text, toast } from "@medusajs/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { TextField } from "../components/content-fields";
import { Help, PageHeader } from "../components/notices";
import {
  CONTENT_LIMITS,
  contentErrors,
  dhakaToday,
  linesOf,
  productContentFormFrom,
  productContentPatch,
  type ProductContentForm,
} from "../lib/content";
import { useLang, type Text as Copy } from "../lib/i18n";
import { usePermissions } from "../lib/permissions";
import { apiPost, errorText } from "../lib/sdk";

const L = CONTENT_LIMITS;

const LISTS: { key: "pros" | "cons" | "best_for" | "in_box"; label: Copy }[] = [
  { key: "pros", label: { en: "What is good", bn: "ভালো দিক" } },
  { key: "cons", label: { en: "What to know before buying", bn: "কেনার আগে যা জানা দরকার" } },
  { key: "best_for", label: { en: "Best for", bn: "যাদের জন্য ভালো" } },
  { key: "in_box", label: { en: "In the box", bn: "বক্সে যা থাকে" } },
];

/**
 * The shop's own notes on the product page (issue 303): good points, things to know, who it suits,
 * what is in the box, a Bangla summary, products to compare with, products bought together, a
 * video (YouTube, Vimeo or an uploaded MP4), the 360° view's photos (issue 733) and the spec
 * sheet (issue 907 added the bought-together list and the video). Saved through
 * `POST /admin/products/:id/content`, which checks every value with the storefront's own read
 * rules and records who changed what. Needs `catalogue.edit_content` or `catalogue.edit`.
 */
const ProductContentWidget = ({ data: product }: DetailWidgetProps<AdminProduct>) => {
  const { t } = useLang();
  const { canAny } = usePermissions();
  const qc = useQueryClient();
  const saved = productContentFormFrom(product.metadata);
  const [form, setForm] = useState<ProductContentForm>(saved);
  useEffect(() => setForm(productContentFormFrom(product.metadata)), [product.metadata]);

  const canEdit = canAny("catalogue.edit_content", "catalogue.edit");
  const patch = productContentPatch(saved, form);
  const errors = patch ? contentErrors("product_content", patch) : {};
  const invalid = Object.keys(errors).length > 0;
  const set = (next: Partial<ProductContentForm>) => setForm({ ...form, ...next });
  /** A list's own error, or the first error of one of its lines ("pros.2"). */
  const listError = (key: string) =>
    errors[key] ?? Object.entries(errors).find(([path]) => path.startsWith(`${key}.`))?.[1];

  const save = useMutation({
    mutationFn: () => apiPost(`/admin/products/${product.id}/content`, patch!),
    onSuccess: () => {
      toast.success(t({ en: "Product notes saved", bn: "পণ্যের নোট সেভ হয়েছে" }));
      qc.invalidateQueries({ queryKey: ["product", product.id] });
      qc.invalidateQueries({ queryKey: ["products"] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });

  const lines = (key: keyof ProductContentForm, label: Copy, max: number) => (
    <div key={key} className="flex flex-col gap-y-1">
      <TextField
        id={`product_content_${key}`}
        label={label}
        value={form[key]}
        rows={3}
        disabled={!canEdit}
        error={listError(key)}
        onChange={(value) => set({ [key]: value })}
      />
      <Text size="xsmall" className="text-ui-fg-muted">
        {t({
          en: `${linesOf(form[key]).length} of ${max} lines`,
          bn: `${max} লাইনের মধ্যে ${linesOf(form[key]).length}টি`,
        })}
      </Text>
    </div>
  );

  return (
    <Container className="divide-y p-0">
      <PageHeader
        level="h2"
        langSwitch={false}
        title={{ en: "Our notes on this product", bn: "এই পণ্য নিয়ে আমাদের নোট" }}
        help={{
          en: 'Shown on the product page in the "Our take" card. Plain text, one point per line. Anything you leave empty is not shown.',
          bn: "পণ্যের পেজে “Our take” কার্ডে দেখায়। সাধারণ লেখা, প্রতি লাইনে একটি পয়েন্ট। যা ফাঁকা রাখবেন, তা দেখাবে না।",
        }}
      />
      <div className="flex flex-col gap-y-3 px-6 py-4">
        <TextField
          id="product_content_take_note"
          label={{ en: "Shop note (English)", bn: "দোকানের নোট (ইংরেজি)" }}
          value={form.take_note}
          max={L.intro}
          rows={3}
          disabled={!canEdit}
          error={errors.take_note}
          onChange={(take_note) => set({ take_note })}
        />
        <TextField
          id="product_content_take_note_bn"
          label={{ en: "Shop note (Bangla)", bn: "দোকানের নোট (বাংলা)" }}
          value={form.take_note_bn}
          max={L.intro}
          rows={3}
          lang="bn"
          disabled={!canEdit}
          error={errors.take_note_bn}
          onChange={(take_note_bn) => set({ take_note_bn })}
        />
        <TextField
          id="product_content_reviewed_by"
          label={{ en: "Reviewed by", bn: "রিভিউ করেছেন" }}
          value={form.reviewed_by}
          max={L.name}
          disabled={!canEdit}
          error={errors.reviewed_by}
          onChange={(reviewed_by) => set({ reviewed_by })}
        />
        <Help
          en="Shown publicly on the product page. Use a team name if you prefer."
          bn="পণ্যের পেজে সবার জন্য দেখায়। চাইলে টিমের নাম ব্যবহার করুন।"
        />
        <TextField
          id="product_content_reviewed_at"
          label={{ en: "Reviewed on", bn: "রিভিউয়ের তারিখ" }}
          value={form.reviewed_at}
          type="date"
          maxDate={dhakaToday()}
          disabled={!canEdit}
          error={errors.reviewed_at}
          onChange={(reviewed_at) => set({ reviewed_at })}
        />
        {LISTS.map(({ key, label }) => lines(key, label, L.list_items))}
        <TextField
          id="product_content_summary_bn"
          label={{ en: "Short summary in Bangla", bn: "বাংলায় সংক্ষিপ্ত বিবরণ" }}
          value={form.summary_bn}
          max={L.summary}
          rows={3}
          lang="bn"
          disabled={!canEdit}
          error={errors.summary_bn}
          onChange={(summary_bn) => set({ summary_bn })}
        />
      </div>
      <div className="flex flex-col gap-y-3 px-6 py-4">
        {lines(
          "compare_with",
          { en: "Compare with (product handles)", bn: "তুলনা করুন (পণ্যের হ্যান্ডেল)" },
          L.compare_with,
        )}
        <Help
          en="One handle per line: the last part of a product's page address, shown as “Handle” on its admin page. The products must exist."
          bn="প্রতি লাইনে একটি হ্যান্ডেল: পণ্যের পেজের ঠিকানার শেষ অংশ, অ্যাডমিন পেজে “Handle” নামে দেখায়। পণ্যগুলো থাকতে হবে।"
        />
        {lines(
          "bought_with",
          {
            en: "Frequently bought together (product handles)",
            bn: "প্রায়ই একসাথে কেনা হয় (পণ্যের হ্যান্ডেল)",
          },
          L.bought_with,
        )}
        <Help
          en="The products customers usually buy with this one, such as the NVR, cable or hard disk for a camera. Shown with a bundle total and “Add all to cart”; products that are out of stock or call for price are left out."
          bn="এই পণ্যের সাথে গ্রাহকরা সাধারণত যা কেনেন, যেমন ক্যামেরার সাথে NVR, কেবল বা হার্ডডিস্ক। মোট দাম আর “সব কার্টে যোগ করুন” সহ দেখায়; স্টকে নেই বা দামের জন্য কল করতে হয় এমন পণ্য বাদ যায়।"
        />
        <TextField
          id="product_content_video_url"
          label={{ en: "Product video", bn: "পণ্যের ভিডিও" }}
          value={form.video_url}
          max={L.url}
          placeholder="https://www.youtube.com/watch?v="
          disabled={!canEdit}
          error={errors.video_url}
          onChange={(video_url) => set({ video_url })}
        />
        <Help
          en="A YouTube or Vimeo link, or the link of an .mp4 video uploaded to this shop's media storage. Nothing of the video loads until a customer taps play."
          bn="YouTube বা Vimeo লিংক, অথবা এই দোকানের মিডিয়া স্টোরেজে আপলোড করা .mp4 ভিডিওর লিংক। গ্রাহক প্লে না চাপা পর্যন্ত ভিডিওর কিছুই লোড হয় না।"
        />
        {lines(
          "view_360",
          { en: "360° view (photo links)", bn: "360° ভিউ (ছবির লিংক)" },
          L.view_360,
        )}
        <Help
          en="8 to 72 photos uploaded to this shop, one link per line, in turning order (the product turned a little between each). Leave empty for no 360° view."
          bn="এই দোকানে আপলোড করা 8 থেকে 72টি ছবি, প্রতি লাইনে একটি লিংক, ঘোরানোর ক্রমে (প্রতিটির মাঝে পণ্য একটু ঘোরানো)। 360° ভিউ না চাইলে খালি রাখুন।"
        />
        <TextField
          id="product_content_spec_pdf"
          label={{ en: "Spec sheet (PDF link)", bn: "স্পেক শিট (PDF লিংক)" }}
          value={form.spec_pdf}
          max={L.url}
          placeholder="https://"
          disabled={!canEdit}
          error={errors.spec_pdf}
          onChange={(spec_pdf) => set({ spec_pdf })}
        />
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

export default ProductContentWidget;
