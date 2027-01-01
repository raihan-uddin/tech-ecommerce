import { Button, Drawer, Heading, Label, Switch, Text, toast } from "@medusajs/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  brandFormFrom,
  brandPatch,
  CONTENT_LIMITS,
  contentErrors,
  emptySeries,
  type BrandForm,
  type SeriesChip,
} from "../lib/content";
import { useLang, type Text as Copy } from "../lib/i18n";
import { apiPost, errorText } from "../lib/sdk";
import { BottomTextFields, FaqFields, SeoFields, TextField } from "./content-fields";
import { Help } from "./notices";

const L = CONTENT_LIMITS;

/**
 * The brand page's own text (issue 164): intro, the heading and text under the products, the
 * questions and answers, the search overrides, and the hub's badges, series chips and best-seller
 * pick (issue 165). Saved through `POST /admin/brands/:id/content`,
 * which checks every value with the storefront's own read rules and records who changed what.
 * Needs `catalogue.edit`, or `catalogue.edit_content` with `content.publish` (Content & SEO).
 */
export function BrandContentDrawer({
  brand,
  canEdit,
  onClose,
}: {
  brand: {
    id: string;
    name: string;
    handle: string;
    description?: unknown;
    content?: Record<string, unknown> | null;
  };
  canEdit: boolean;
  onClose: () => void;
}) {
  const { t } = useLang();
  const qc = useQueryClient();
  const saved = brandFormFrom(brand);
  const [form, setForm] = useState<BrandForm>(saved);
  const patch = brandPatch(saved, form);
  const errors = patch ? contentErrors("brand", patch) : {};
  const invalid = Object.keys(errors).length > 0;
  const set = (next: Partial<BrandForm>) => setForm({ ...form, ...next });

  const save = useMutation({
    mutationFn: () => apiPost(`/admin/brands/${brand.id}/content`, patch!),
    onSuccess: () => {
      toast.success(t({ en: "Brand page text saved", bn: "ব্র্যান্ড পেজের লেখা সেভ হয়েছে" }));
      qc.invalidateQueries({ queryKey: ["brands"] });
      onClose();
    },
    onError: (e) => toast.error(t(errorText(e))),
  });

  const section = (title: Copy, help: Copy) => (
    <div className="flex flex-col gap-y-1">
      <Heading level="h3">{t(title)}</Heading>
      <Help {...help} />
    </div>
  );

  return (
    <Drawer open onOpenChange={(o) => !o && onClose()}>
      <Drawer.Content>
        <Drawer.Header>
          <Drawer.Title>
            {t({ en: `${brand.name} page text`, bn: `${brand.name} পেজের লেখা` })}
          </Drawer.Title>
        </Drawer.Header>
        <Drawer.Body className="flex flex-col gap-y-6 overflow-y-auto">
          <Help
            en={`What shoppers and Google read on /brand/${brand.handle}. Plain text only. A language you leave empty shows nothing in that language, except in the intro, the series and the search texts (SEO): each of those says what is shown instead. Write only what you can back up: no "best price" or warranty promises the brand does not give.`}
            bn={`/brand/${brand.handle} পেজে ক্রেতা ও Google যা পড়ে। শুধু সাধারণ লেখা। যে ভাষা ফাঁকা রাখবেন, সেই ভাষায় কিছু দেখাবে না। শুধু ভূমিকা, সিরিজ ও সার্চের লেখা (SEO) আলাদা: সেখানে ফাঁকা রাখলে কী দেখাবে, তা ওই অংশেই লেখা আছে। যা প্রমাণ করা যায় শুধু তা-ই লিখুন: "সেরা দাম" বা ব্র্যান্ড দেয় না এমন ওয়ারেন্টির কথা লিখবেন না।`}
          />

          <div className="flex flex-col gap-y-3">
            {section(
              { en: "Intro", bn: "ভূমিকা" },
              {
                en: "A few lines under the brand name. The same text as the brand's description. Without a Bangla intro the English one is shown.",
                bn: "ব্র্যান্ডের নামের নিচে কয়েক লাইন। ব্র্যান্ডের বিবরণের লেখাটিই। বাংলা ভূমিকা না থাকলে ইংরেজিটি দেখানো হয়।",
              },
            )}
            <TextField
              id="brand_intro_en"
              label={{ en: "Intro (English)", bn: "ভূমিকা (ইংরেজি)" }}
              value={form.description.en}
              max={L.intro}
              rows={3}
              disabled={!canEdit}
              error={errors["description.en"]}
              onChange={(en) => set({ description: { ...form.description, en } })}
            />
            <TextField
              id="brand_intro_bn"
              label={{ en: "Intro (Bangla)", bn: "ভূমিকা (বাংলা)" }}
              value={form.description.bn}
              max={L.intro}
              rows={3}
              lang="bn"
              disabled={!canEdit}
              error={errors["description.bn"]}
              onChange={(bn) => set({ description: { ...form.description, bn } })}
            />
          </div>

          <div className="flex flex-col gap-y-3">
            {section(
              { en: "Text under the products", bn: "পণ্যের নিচের লেখা" },
              {
                en: "A heading and a longer text below the products, such as why shoppers pick this brand. Each language needs both, or it is not shown.",
                bn: "পণ্যের তালিকার নিচে একটি শিরোনাম ও বড় লেখা, যেমন ক্রেতারা কেন এই ব্র্যান্ড বেছে নেন। প্রতিটি ভাষায় দুটোই লাগবে, নইলে দেখাবে না।",
              },
            )}
            <BottomTextFields
              idPrefix="brand"
              heading={form.bottom_heading}
              text={form.bottom_text}
              onChange={set}
              errors={errors}
              disabled={!canEdit}
            />
          </div>

          <div className="flex flex-col gap-y-3">
            {section(
              { en: "Questions and answers", bn: "প্রশ্ন ও উত্তর" },
              {
                en: `Up to ${L.faqs} questions shown under the products. A question needs its answer in the same language.`,
                bn: `সর্বোচ্চ ${L.faqs}টি প্রশ্ন, পণ্যের নিচে দেখায়। প্রশ্নের সাথে একই ভাষায় উত্তর লাগবে।`,
              },
            )}
            <FaqFields
              idPrefix="brand"
              faqs={form.faqs}
              onChange={(faqs) => set({ faqs })}
              errors={errors}
              disabled={!canEdit}
            />
          </div>

          <div className="flex flex-col gap-y-3">
            {section(
              { en: "Badges", bn: "ব্যাজ" },
              {
                en: "Shown at the top of the brand page only when ticked. Tick only what is true for your shop.",
                bn: "টিক দিলে তবেই ব্র্যান্ড পেজের উপরে দেখায়। আপনার দোকানের জন্য যা সত্যি শুধু তা-ই টিক দিন।",
              },
            )}
            <div className="flex items-center justify-between gap-x-4">
              <Label htmlFor="brand_official_partner">
                {t({
                  en: `Official partner: “Official ${brand.name} partner”`,
                  bn: `অফিসিয়াল পার্টনার: “${brand.name}-এর অফিসিয়াল পার্টনার”`,
                })}
              </Label>
              <Switch
                className="shrink-0"
                id="brand_official_partner"
                checked={form.official_partner}
                disabled={!canEdit}
                onCheckedChange={(official_partner) => set({ official_partner })}
              />
            </div>
            <div className="flex items-center justify-between gap-x-4">
              <Label htmlFor="brand_genuine">
                {t({
                  en: `Genuine products: “Genuine ${brand.name} products in Bangladesh”`,
                  bn: `আসল পণ্য: “বাংলাদেশে আসল ${brand.name} পণ্য”`,
                })}
              </Label>
              <Switch
                className="shrink-0"
                id="brand_genuine"
                checked={form.genuine}
                disabled={!canEdit}
                onCheckedChange={(genuine) => set({ genuine })}
              />
            </div>
          </div>

          <div className="flex flex-col gap-y-3">
            {section(
              { en: "Series", bn: "সিরিজ" },
              {
                en: `Up to ${L.series} chips under the categories, such as WizSense. Each opens a page of this shop: a filtered category (/cctv-camera?attr_series=wizsense) or a search (/search?q=wizsense). Without a Bangla label the English one is shown.`,
                bn: `ক্যাটাগরির নিচে সর্বোচ্চ ${L.series}টি চিপ, যেমন WizSense। প্রতিটি এই দোকানের একটি পেজ খোলে: ফিল্টার করা ক্যাটাগরি (/cctv-camera?attr_series=wizsense) বা সার্চ (/search?q=wizsense)। বাংলা নাম না দিলে ইংরেজিটি দেখায়।`,
              },
            )}
            <SeriesFields
              series={form.series}
              onChange={(series) => set({ series })}
              errors={errors}
              disabled={!canEdit}
            />
          </div>

          <div className="flex flex-col gap-y-3">
            {section(
              { en: "Best-sellers", bn: "বেস্ট সেলার" },
              {
                en: "The page ranks the brand's products by what was delivered in the last 30 days. When too few have sales, it shows these products instead, as “Recommended”. Product handles (the part of the link after the /), one per line, in order. Empty: the section is hidden.",
                bn: "গত 30 দিনে যা ডেলিভারি হয়েছে, সেই অনুযায়ী পেজ ব্র্যান্ডের পণ্য সাজায়। বিক্রি খুব কম হলে এর বদলে এই পণ্যগুলো “প্রস্তাবিত” হিসেবে দেখায়। পণ্যের হ্যান্ডেল (লিংকে / এর পরের অংশ), প্রতি লাইনে একটি, ক্রম অনুযায়ী। ফাঁকা রাখলে অংশটি দেখাবে না।",
              },
            )}
            <TextField
              id="brand_best_sellers"
              label={{ en: "Our pick (product handles)", bn: "আমাদের বাছাই (পণ্যের হ্যান্ডেল)" }}
              value={form.best_sellers}
              rows={4}
              placeholder="dahua-dh-ipc-hfw1230s"
              disabled={!canEdit}
              error={errors.best_sellers ?? errors["best_sellers.0"]}
              onChange={(best_sellers) => set({ best_sellers })}
            />
          </div>

          <div className="flex flex-col gap-y-3">
            {section(
              { en: "Search engines (SEO)", bn: "সার্চ ইঞ্জিন (SEO)" },
              {
                en: "Leave empty to use the brand name, its product count and its categories.",
                bn: "ফাঁকা রাখলে ব্র্যান্ডের নাম, পণ্যের সংখ্যা ও ক্যাটাগরি ব্যবহার হবে।",
              },
            )}
            <SeoFields
              idPrefix="brand"
              form={form}
              onChange={set}
              errors={errors}
              disabled={!canEdit}
            />
          </div>
        </Drawer.Body>
        <Drawer.Footer>
          {invalid && (
            <Text size="small" className="text-ui-fg-error" role="alert">
              {t({
                en: "Fix the fields marked in red, then save.",
                bn: "লাল চিহ্নিত ঘরগুলো ঠিক করে সেভ করুন।",
              })}
            </Text>
          )}
          <Drawer.Close asChild>
            <Button variant="secondary">{t({ en: "Cancel", bn: "বাতিল" })}</Button>
          </Drawer.Close>
          {canEdit && (
            <Button
              disabled={!patch || invalid}
              isLoading={save.isPending}
              onClick={() => save.mutate()}
            >
              {t({ en: "Save", bn: "সেভ করুন" })}
            </Button>
          )}
        </Drawer.Footer>
      </Drawer.Content>
    </Drawer>
  );
}

/** Series chip rows: English and Bangla label and the link, with add and remove. */
function SeriesFields({
  series,
  onChange,
  errors,
  disabled,
}: {
  series: SeriesChip[];
  onChange: (series: SeriesChip[]) => void;
  errors: Record<string, Copy>;
  disabled: boolean;
}) {
  const { t } = useLang();
  const setRow = (i: number, next: SeriesChip) =>
    onChange(series.map((s, n) => (n === i ? next : s)));
  // Errors are keyed by the row's place among the rows that are sent (blank rows are left out).
  const blank = (s: SeriesChip) => ![s.label.en, s.label.bn, s.href].some((v) => v.trim());
  const sentIndex = (i: number) => series.slice(0, i).filter((s) => !blank(s)).length;
  return (
    <>
      {series.map((row, i) => (
        <fieldset key={i} className="flex flex-col gap-y-3 rounded-md border p-3">
          <legend className="px-1">
            <Text as="span" size="small" weight="plus">
              {t({ en: `Series ${i + 1}`, bn: `সিরিজ ${i + 1}` })}
            </Text>
          </legend>
          <TextField
            id={`brand_series_${i}_en`}
            label={{ en: "Label (English)", bn: "নাম (ইংরেজি)" }}
            value={row.label.en}
            max={L.series_label}
            disabled={disabled}
            error={errors[`series.${sentIndex(i)}.label.en`]}
            onChange={(en) => setRow(i, { ...row, label: { ...row.label, en } })}
          />
          <TextField
            id={`brand_series_${i}_bn`}
            label={{ en: "Label (Bangla)", bn: "নাম (বাংলা)" }}
            value={row.label.bn}
            max={L.series_label}
            lang="bn"
            disabled={disabled}
            error={errors[`series.${sentIndex(i)}.label.bn`]}
            onChange={(bn) => setRow(i, { ...row, label: { ...row.label, bn } })}
          />
          <TextField
            id={`brand_series_${i}_href`}
            label={{ en: "Link", bn: "লিংক" }}
            value={row.href}
            placeholder="/search?q=wizsense"
            disabled={disabled}
            error={errors[`series.${sentIndex(i)}.href`]}
            onChange={(href) => setRow(i, { ...row, href })}
          />
          {!disabled && (
            <div className="flex justify-end">
              <Button
                size="small"
                variant="transparent"
                onClick={() => onChange(series.filter((_, n) => n !== i))}
              >
                {t({ en: `Remove series ${i + 1}`, bn: `সিরিজ ${i + 1} মুছুন` })}
              </Button>
            </div>
          )}
        </fieldset>
      ))}
      {!disabled && series.length < L.series && (
        <div>
          <Button
            size="small"
            variant="secondary"
            onClick={() => onChange([...series, emptySeries()])}
          >
            {t({ en: "Add a series", bn: "সিরিজ যোগ করুন" })}
          </Button>
        </div>
      )}
    </>
  );
}
