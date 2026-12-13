import { Button, Drawer, Heading, Text, toast } from "@medusajs/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  brandFormFrom,
  brandPatch,
  CONTENT_LIMITS,
  contentErrors,
  type BrandForm,
} from "../lib/content";
import { useLang, type Text as Copy } from "../lib/i18n";
import { apiPost, errorText } from "../lib/sdk";
import { BottomTextFields, FaqFields, SeoFields, TextField } from "./content-fields";
import { Help } from "./notices";

const L = CONTENT_LIMITS;

/**
 * The brand page's own text (issue 164): intro, the heading and text under the products, the
 * questions and answers, and the search overrides. Saved through `POST /admin/brands/:id/content`,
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
            en={`What shoppers and Google read on /brand/${brand.handle}. Plain text only. A language you leave empty shows nothing in that language. Write only what you can back up: no "best price" or warranty promises the brand does not give.`}
            bn={`/brand/${brand.handle} পেজে ক্রেতা ও Google যা পড়ে। শুধু সাধারণ লেখা। যে ভাষা ফাঁকা রাখবেন, সেই ভাষায় কিছু দেখাবে না। যা প্রমাণ করা যায় শুধু তা-ই লিখুন: "সেরা দাম" বা ব্র্যান্ড দেয় না এমন ওয়ারেন্টির কথা লিখবেন না।`}
          />

          <div className="flex flex-col gap-y-3">
            {section(
              { en: "Intro", bn: "ভূমিকা" },
              {
                en: "A few lines under the brand name. The same text as the brand's description.",
                bn: "ব্র্যান্ডের নামের নিচে কয়েক লাইন। ব্র্যান্ডের বিবরণের লেখাটিই।",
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
