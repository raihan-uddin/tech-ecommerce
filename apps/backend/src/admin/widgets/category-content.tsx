import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminProductCategory, DetailWidgetProps } from "@medusajs/framework/types";
import { Button, Container, Heading, Label, Select, Switch, Text, toast } from "@medusajs/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import * as iconSet from "@technova/ui/icons";
import { useEffect, useState, type ComponentType } from "react";
import { SeoFields, TextField } from "../components/content-fields";
import { Help, PageHeader } from "../components/notices";
import {
  blankFaq,
  categoryFormFrom,
  categoryPatch,
  CONTENT_LIMITS,
  contentErrors,
  emptyFaq,
  type CategoryForm,
  type Pair,
} from "../lib/content";
import { useLang, type Text as Copy } from "../lib/i18n";
import { usePermissions } from "../lib/permissions";
import { apiPost, errorText } from "../lib/sdk";

const LANGS = [
  { lang: "en", name: { en: "English", bn: "ইংরেজি" } },
  { lang: "bn", name: { en: "Bangla", bn: "বাংলা" } },
] as const;

const L = CONTENT_LIMITS;

/** The shop's icon set by the name the storefront reads: `IconNetworkSwitch` is "network-switch". */
const ICONS = Object.entries(iconSet)
  .filter(([key]) => /^Icon[A-Z0-9]/.test(key))
  .map(([key, Icon]) => ({
    name: key
      .slice(4)
      .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
      .toLowerCase(),
    Icon: Icon as ComponentType<{ size?: 16 }>,
  }))
  .sort((a, b) => a.name.localeCompare(b.name));
/** Select has no empty value: this one stands for "no icon". */
const NO_ICON = "none";

/**
 * The category page's text (issue 309): menu icon and group (issue 1118), header note, intro, the block and questions under the
 * products, and the search overrides. Saved through `POST /admin/categories/:id/content`, which
 * checks every value with the storefront's own read rules and records who changed what. Needs
 * `catalogue.edit`, or `catalogue.edit_content` with `content.publish` (Content & SEO).
 */
const CategoryContentWidget = ({ data: category }: DetailWidgetProps<AdminProductCategory>) => {
  const { t } = useLang();
  const { can } = usePermissions();
  const qc = useQueryClient();
  const saved = categoryFormFrom(category);
  const [form, setForm] = useState<CategoryForm>(saved);
  useEffect(() => setForm(categoryFormFrom(category)), [category.description, category.metadata]);

  const canEdit = can("catalogue.edit") || can("catalogue.edit_content", "content.publish");
  const patch = categoryPatch(saved, form);
  const errors = patch ? contentErrors("category", patch) : {};
  const invalid = Object.keys(errors).length > 0;
  const set = (next: Partial<CategoryForm>) => setForm({ ...form, ...next });

  const save = useMutation({
    mutationFn: () => apiPost(`/admin/categories/${category.id}/content`, patch!),
    onSuccess: () => {
      toast.success(t({ en: "Category page text saved", bn: "ক্যাটাগরি পেজের লেখা সেভ হয়েছে" }));
      qc.invalidateQueries({ queryKey: ["product_category", category.id] });
      qc.invalidateQueries({ queryKey: ["product_categories"] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });

  const section = (title: Copy, help: Copy) => (
    <div className="flex flex-col gap-y-1">
      <Heading level="h3">{t(title)}</Heading>
      <Help {...help} />
    </div>
  );
  const setFaq = (i: number, part: "q" | "a", lang: keyof Pair, value: string) =>
    set({
      faqs: form.faqs.map((f, n) =>
        n === i ? { ...f, [part]: { ...f[part], [lang]: value } } : f,
      ),
    });
  // Errors are keyed by the row's place among the rows that are sent (blank rows are left out).
  const sentIndex = (i: number) => form.faqs.slice(0, i).filter((f) => !blankFaq(f)).length;

  return (
    <Container className="divide-y p-0">
      <PageHeader
        level="h2"
        langSwitch={false}
        title={{ en: "Category page text", bn: "ক্যাটাগরি পেজের লেখা" }}
        help={{
          en: "What shoppers and Google read on this category page. Plain text only. A language you leave empty shows nothing in that language.",
          bn: "এই ক্যাটাগরি পেজে ক্রেতা ও Google যা পড়ে। শুধু সাধারণ লেখা। যে ভাষা ফাঁকা রাখবেন, সেই ভাষায় কিছু দেখাবে না।",
        }}
      />

      <div className="flex flex-col gap-y-3 px-6 py-4">
        {section(
          { en: "Name in Bangla", bn: "বাংলা নাম" },
          {
            en: "The page heading and menu name on the Bangla site. Leave empty to show the English name.",
            bn: "বাংলা সাইটে পেজের শিরোনাম ও মেনুর নাম। ফাঁকা রাখলে ইংরেজি নাম দেখাবে।",
          },
        )}
        <TextField
          id="category_name_bn"
          label={{ en: "Category name (Bangla)", bn: "ক্যাটাগরির নাম (বাংলা)" }}
          value={form.name_bn}
          max={L.name}
          lang="bn"
          disabled={!canEdit}
          error={errors.name_bn}
          onChange={(name_bn) => set({ name_bn })}
        />
      </div>

      <div className="flex flex-col gap-y-3 px-6 py-4">
        {section(
          { en: "In the menus", bn: "মেনুতে" },
          {
            en: "The home page shows the categories you switch on here as tiles; with none switched on it shows the main categories. The icon is shown on category tiles and in the phone menu. The menu group is the column heading this sub-category is listed under in the big menu; leave it empty to list it under “Categories”.",
            bn: "এখানে যে ক্যাটাগরিগুলো চালু করবেন, হোম পেজ সেগুলো টাইল হিসেবে দেখায়; একটিও চালু না থাকলে মূল ক্যাটাগরিগুলো দেখায়। আইকনটি ক্যাটাগরি টাইল ও ফোনের মেনুতে দেখায়। মেনু গ্রুপ হলো বড় মেনুর সেই কলামের শিরোনাম, যার নিচে এই সাব-ক্যাটাগরি থাকে; ফাঁকা রাখলে “ক্যাটাগরি”-র নিচে থাকবে।",
          },
        )}
        <div className="flex items-center justify-between gap-x-4">
          <Label htmlFor="category_featured">
            {t({ en: "Show as a tile on the home page", bn: "হোম পেজে টাইল হিসেবে দেখান" })}
          </Label>
          <Switch
            id="category_featured"
            checked={form.featured}
            disabled={!canEdit}
            onCheckedChange={(featured) => set({ featured })}
          />
        </div>
        <div className="flex flex-col gap-y-1">
          <Label htmlFor="category_icon">{t({ en: "Icon", bn: "আইকন" })}</Label>
          <Select
            value={form.icon || NO_ICON}
            onValueChange={(icon) => set({ icon: icon === NO_ICON ? "" : icon })}
            disabled={!canEdit}
          >
            <Select.Trigger id="category_icon">
              <Select.Value />
            </Select.Trigger>
            <Select.Content>
              <Select.Item value={NO_ICON}>
                {t({ en: "No icon (a plain grid is shown)", bn: "আইকন নেই (সাধারণ গ্রিড দেখায়)" })}
              </Select.Item>
              {/* A saved name outside the set stays in the list, so opening the form changes nothing. */}
              {form.icon && !ICONS.some((i) => i.name === form.icon) && (
                <Select.Item value={form.icon}>{form.icon}</Select.Item>
              )}
              {ICONS.map(({ name, Icon }) => (
                <Select.Item key={name} value={name}>
                  <span className="flex items-center gap-x-2">
                    <Icon size={16} />
                    {name}
                  </span>
                </Select.Item>
              ))}
            </Select.Content>
          </Select>
        </div>
        {LANGS.map(({ lang, name }) => (
          <TextField
            key={lang}
            id={`category_menu_group_${lang}`}
            label={{ en: `Menu group (${name.en})`, bn: `মেনু গ্রুপ (${name.bn})` }}
            value={form.menu_group[lang]}
            max={L.menu_group}
            lang={lang}
            disabled={!canEdit}
            error={errors[`menu_group.${lang}`]}
            onChange={(v) => set({ menu_group: { ...form.menu_group, [lang]: v } })}
          />
        ))}
      </div>

      <div className="flex flex-col gap-y-3 px-6 py-4">
        {section(
          { en: "Header note", bn: "হেডার নোট" },
          {
            en: "A short chip beside the category name, such as an offer. Leave empty to hide.",
            bn: "ক্যাটাগরির নামের পাশে ছোট নোট, যেমন কোনো অফার। লুকাতে ফাঁকা রাখুন।",
          },
        )}
        <TextField
          id="category_note_en"
          label={{ en: "Note (English)", bn: "নোট (ইংরেজি)" }}
          value={form.note}
          max={L.note}
          disabled={!canEdit}
          error={errors.note}
          onChange={(note) => set({ note })}
        />
        <TextField
          id="category_note_bn"
          label={{ en: "Note (Bangla)", bn: "নোট (বাংলা)" }}
          value={form.note_bn}
          max={L.note}
          lang="bn"
          disabled={!canEdit}
          error={errors.note_bn}
          onChange={(note_bn) => set({ note_bn })}
        />
      </div>

      <div className="flex flex-col gap-y-3 px-6 py-4">
        {section(
          { en: "Intro", bn: "ভূমিকা" },
          {
            en: "A few lines under the category name. The English intro is this category's description.",
            bn: "ক্যাটাগরির নামের নিচে কয়েক লাইন। ইংরেজি ভূমিকাটিই এই ক্যাটাগরির বিবরণ।",
          },
        )}
        <TextField
          id="category_intro_en"
          label={{ en: "Intro (English)", bn: "ভূমিকা (ইংরেজি)" }}
          value={form.description}
          max={L.intro}
          rows={3}
          disabled={!canEdit}
          error={errors.description}
          onChange={(description) => set({ description })}
        />
        <TextField
          id="category_intro_bn"
          label={{ en: "Intro (Bangla)", bn: "ভূমিকা (বাংলা)" }}
          value={form.description_bn}
          max={L.intro}
          rows={3}
          lang="bn"
          disabled={!canEdit}
          error={errors.description_bn}
          onChange={(description_bn) => set({ description_bn })}
        />
      </div>

      <div className="flex flex-col gap-y-3 px-6 py-4">
        {section(
          { en: "Price list answer", bn: "মূল্য তালিকার সংক্ষিপ্ত উত্তর" },
          {
            en: "The short answer at the top of this category's price list page. Leave empty and the page writes one from the real prices.",
            bn: "এই ক্যাটাগরির মূল্য তালিকা পেজের ওপরের ছোট উত্তর। ফাঁকা রাখলে পেজটি আসল দাম থেকে নিজে লিখে নেয়।",
          },
        )}
        <TextField
          id="category_price_list_answer_en"
          label={{ en: "Answer (English)", bn: "উত্তর (ইংরেজি)" }}
          value={form.price_list_answer}
          max={L.price_list_answer}
          rows={3}
          disabled={!canEdit}
          error={errors.price_list_answer}
          onChange={(price_list_answer) => set({ price_list_answer })}
        />
        <TextField
          id="category_price_list_answer_bn"
          label={{ en: "Answer (Bangla)", bn: "উত্তর (বাংলা)" }}
          value={form.price_list_answer_bn}
          max={L.price_list_answer}
          rows={3}
          lang="bn"
          disabled={!canEdit}
          error={errors.price_list_answer_bn}
          onChange={(price_list_answer_bn) => set({ price_list_answer_bn })}
        />
      </div>

      <div className="flex flex-col gap-y-3 px-6 py-4">
        {section(
          { en: "Text under the products", bn: "পণ্যের নিচের লেখা" },
          {
            en: "A heading and a longer text below the product grid. Each language needs both, or it is not shown.",
            bn: "পণ্যের তালিকার নিচে একটি শিরোনাম ও বড় লেখা। প্রতিটি ভাষায় দুটোই লাগবে, নইলে দেখাবে না।",
          },
        )}
        {LANGS.map(({ lang, name }) => (
          <div key={lang} className="flex flex-col gap-y-3">
            <TextField
              id={`category_bottom_heading_${lang}`}
              label={{ en: `Heading (${name.en})`, bn: `শিরোনাম (${name.bn})` }}
              value={form.bottom_heading[lang]}
              max={L.bottom_heading}
              lang={lang}
              disabled={!canEdit}
              error={errors[`bottom_heading.${lang}`]}
              onChange={(v) => set({ bottom_heading: { ...form.bottom_heading, [lang]: v } })}
            />
            <TextField
              id={`category_bottom_text_${lang}`}
              label={{ en: `Text (${name.en})`, bn: `লেখা (${name.bn})` }}
              value={form.bottom_text[lang]}
              max={L.bottom_text}
              rows={5}
              lang={lang}
              disabled={!canEdit}
              error={errors[`bottom_text.${lang}`]}
              onChange={(v) => set({ bottom_text: { ...form.bottom_text, [lang]: v } })}
            />
          </div>
        ))}
      </div>

      <div className="flex flex-col gap-y-3 px-6 py-4">
        {section(
          { en: "Questions and answers", bn: "প্রশ্ন ও উত্তর" },
          {
            en: `Up to ${L.faqs} questions shown under the products and to Google. A question needs its answer in the same language.`,
            bn: `সর্বোচ্চ ${L.faqs}টি প্রশ্ন, পণ্যের নিচে এবং Google-এ দেখায়। প্রশ্নের সাথে একই ভাষায় উত্তর লাগবে।`,
          },
        )}
        {form.faqs.map((faq, i) => (
          <fieldset key={i} className="flex flex-col gap-y-3 rounded-md border p-3">
            <legend className="px-1">
              <Text as="span" size="small" weight="plus">
                {t({ en: `Question ${i + 1}`, bn: `প্রশ্ন ${i + 1}` })}
              </Text>
            </legend>
            {LANGS.map(({ lang, name }) => (
              <div key={lang} className="flex flex-col gap-y-3">
                <TextField
                  id={`category_faq_${i}_q_${lang}`}
                  label={{ en: `Question (${name.en})`, bn: `প্রশ্ন (${name.bn})` }}
                  value={faq.q[lang]}
                  max={L.faq_question}
                  lang={lang}
                  disabled={!canEdit}
                  error={errors[`faqs.${sentIndex(i)}.q.${lang}`]}
                  onChange={(v) => setFaq(i, "q", lang, v)}
                />
                <TextField
                  id={`category_faq_${i}_a_${lang}`}
                  label={{ en: `Answer (${name.en})`, bn: `উত্তর (${name.bn})` }}
                  value={faq.a[lang]}
                  max={L.faq_answer}
                  rows={3}
                  lang={lang}
                  disabled={!canEdit}
                  error={errors[`faqs.${sentIndex(i)}.a.${lang}`]}
                  onChange={(v) => setFaq(i, "a", lang, v)}
                />
              </div>
            ))}
            {canEdit && (
              <div className="flex justify-end">
                <Button
                  size="small"
                  variant="transparent"
                  onClick={() => set({ faqs: form.faqs.filter((_, n) => n !== i) })}
                >
                  {t({ en: `Remove question ${i + 1}`, bn: `প্রশ্ন ${i + 1} মুছুন` })}
                </Button>
              </div>
            )}
          </fieldset>
        ))}
        {canEdit && form.faqs.length < L.faqs && (
          <div>
            <Button
              size="small"
              variant="secondary"
              onClick={() => set({ faqs: [...form.faqs, emptyFaq()] })}
            >
              {t({ en: "Add a question", bn: "প্রশ্ন যোগ করুন" })}
            </Button>
          </div>
        )}
      </div>

      <div className="flex flex-col gap-y-3 px-6 py-4">
        {section(
          { en: "Search engines (SEO)", bn: "সার্চ ইঞ্জিন (SEO)" },
          {
            en: "Leave empty to use the category name and intro.",
            bn: "ফাঁকা রাখলে ক্যাটাগরির নাম ও ভূমিকা ব্যবহার হবে।",
          },
        )}
        <SeoFields
          idPrefix="category"
          form={form}
          onChange={set}
          errors={errors}
          disabled={!canEdit}
        />
      </div>

      {canEdit && (
        <div className="flex items-center justify-end gap-x-3 px-6 py-4">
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
    </Container>
  );
};

export const config = defineWidgetConfig({ zone: "product_category.details.after" });

export default CategoryContentWidget;
