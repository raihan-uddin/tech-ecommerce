import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminProductCategory, DetailWidgetProps } from "@medusajs/framework/types";
import { Button, Container, Input, Label, Text, toast } from "@medusajs/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { PageHeader } from "../components/notices";
import {
  CATEGORY_NOTE_MAX,
  categoryNoteError,
  categoryNoteFromMetadata,
  categoryNotePatch,
  type CategoryNote,
} from "../lib/catalogue";
import { useLang } from "../lib/i18n";
import { usePermissions } from "../lib/permissions";
import { apiPost, errorText } from "../lib/sdk";

/**
 * Per-category header note chip (Figma T-02 198:1879; issue 976). Stored as plain text in
 * `metadata.note` (English) and `metadata.note_bn` (Bangla), max 80 characters each. Shown on
 * the storefront only when set for that locale; never seeded or defaulted.
 */
const CategoryNoteWidget = ({ data: category }: DetailWidgetProps<AdminProductCategory>) => {
  const { t } = useLang();
  const { can } = usePermissions();
  const qc = useQueryClient();
  const saved = categoryNoteFromMetadata(category.metadata);
  const [form, setForm] = useState<CategoryNote>(saved);
  useEffect(() => setForm(categoryNoteFromMetadata(category.metadata)), [category.metadata]);

  const canEdit = can("catalogue.edit");
  const err = categoryNoteError(form);
  const patch = categoryNotePatch(saved, form);
  const save = useMutation({
    mutationFn: () =>
      apiPost(`/admin/product-categories/${category.id}`, {
        metadata: { ...(category.metadata ?? {}), ...patch! },
      }),
    onSuccess: () => {
      toast.success(t({ en: "Category note saved", bn: "ক্যাটাগরি নোট সেভ হয়েছে" }));
      qc.invalidateQueries({ queryKey: ["product_category", category.id] });
      qc.invalidateQueries({ queryKey: ["product_categories"] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });

  const counter = (value: string) => (
    <Text
      size="xsmall"
      className={value.trim().length > CATEGORY_NOTE_MAX ? "text-ui-fg-error" : "text-ui-fg-muted"}
    >
      {value.trim().length}/{CATEGORY_NOTE_MAX}
    </Text>
  );

  return (
    <Container className="divide-y p-0">
      <PageHeader
        level="h2"
        langSwitch={false}
        title={{ en: "Category header note", bn: "ক্যাটাগরি হেডার নোট" }}
        help={{
          en: "Short plain-text chip shown in the category header (max 80 characters). Leave empty to hide.",
          bn: "ক্যাটাগরি হেডারে দেখানো ছোট নোট (সর্বোচ্চ ৮০ অক্ষর)। লুকাতে ফাঁকা রাখুন।",
        }}
      />
      <div className="flex flex-col gap-y-3 px-6 py-4">
        <div className="flex flex-col gap-y-1">
          <div className="flex justify-between">
            <Label htmlFor="category_note_en">
              {t({ en: "Note (English)", bn: "নোট (ইংরেজি)" })}
            </Label>
            {counter(form.note)}
          </div>
          <Input
            id="category_note_en"
            value={form.note}
            maxLength={CATEGORY_NOTE_MAX + 20}
            disabled={!canEdit}
            onChange={(e) => setForm({ ...form, note: e.target.value })}
          />
        </div>
        <div className="flex flex-col gap-y-1">
          <div className="flex justify-between">
            <Label htmlFor="category_note_bn">
              {t({ en: "Note (Bangla)", bn: "নোট (বাংলা)" })}
            </Label>
            {counter(form.note_bn)}
          </div>
          <Input
            id="category_note_bn"
            value={form.note_bn}
            maxLength={CATEGORY_NOTE_MAX + 20}
            disabled={!canEdit}
            onChange={(e) => setForm({ ...form, note_bn: e.target.value })}
          />
        </div>
        {err ? (
          <Text size="xsmall" className="text-ui-fg-error">
            {t(err)}
          </Text>
        ) : null}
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

export const config = defineWidgetConfig({ zone: "product_category.details.side.after" });

export default CategoryNoteWidget;
