import { Badge, Button, Input, Label, Text, toast } from "@medusajs/ui";
import {
  emptySeoTemplates,
  renderTemplate,
  RENDERED_ADVICE,
  SEO_PAGE_TYPE_KEYS,
  SEO_PAGE_TYPES,
  templateProblem,
  type SeoField,
  type SeoPageType,
  type SeoTemplates,
} from "@technova/clients/seo-templates";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useLang, type Lang, type Text as Pair } from "../lib/i18n";
import { usePermissions } from "../lib/permissions";
import { apiGet, apiPost, errorText } from "../lib/sdk";
import { PageHeader } from "./notices";

// SEO Center: title and description templates per page type (issue 514). Stored as the
// `seo_templates` setting through the audited settings route (read `settings.view` or
// `content.view`, save `settings.edit` or `content.publish`). Empty = the shop's built-in text; a
// product's, category's or brand's own SEO text still wins (counted from /admin/seo/overrides).

const TYPE_LABEL: Record<SeoPageType, Pair> = {
  product: { en: "Product page", bn: "প্রোডাক্ট পেজ" },
  category: { en: "Category page", bn: "ক্যাটাগরি পেজ" },
  category_brand: {
    en: "Brand in a category (filter page)",
    bn: "ক্যাটাগরির ভেতরে ব্র্যান্ড (ফিল্টার পেজ)",
  },
  brand: { en: "Brand page", bn: "ব্র্যান্ড পেজ" },
  price_list: { en: "Price list", bn: "দামের তালিকা" },
  home: { en: "Home page", bn: "হোম পেজ" },
};

const FIELD_LABEL: Record<SeoField, Pair> = {
  title: { en: "Title", bn: "টাইটেল" },
  description: { en: "Description", bn: "বিবরণ" },
};

/** Sample values for the preview: what a real page would put in. */
const SAMPLE: Record<string, string> = {
  name: "Dahua DH-IPC-HFW1230S",
  category: "IP Camera",
  brand: "Dahua",
  store: "Shop",
  count: "24",
  month: "December 2026",
  categories: "IP Camera and NVR",
};

type Overrides = { products: number; categories: number; brands: number };

function overrideNote(type: SeoPageType, o: Overrides | undefined): Pair | null {
  if (!o) return null;
  const n =
    type === "product"
      ? o.products
      : type === "category"
        ? o.categories
        : type === "brand"
          ? o.brands
          : null;
  if (n === null) return null;
  return {
    en: `${n} with their own SEO text keep it (this template is not used there).`,
    bn: `${n}টির নিজস্ব SEO লেখা আছে, সেগুলোতে সেটিই থাকবে (এই টেমপ্লেট সেখানে ব্যবহার হয় না)।`,
  };
}

function TemplateInput({
  type,
  field,
  lang,
  value,
  disabled,
  onChange,
}: {
  type: SeoPageType;
  field: SeoField;
  lang: Lang;
  value: string;
  disabled: boolean;
  onChange: (v: string) => void;
}) {
  const { t } = useLang();
  const id = `tpl-${type}-${field}-${lang}`;
  const problem = templateProblem(type, field, value);
  const preview = value.trim() && !problem ? renderTemplate(value, SAMPLE) : "";
  const long = preview.length > RENDERED_ADVICE[field];
  return (
    <div className="flex flex-col gap-y-1">
      <Label htmlFor={id} size="small">
        {t(FIELD_LABEL[field])} · {lang === "en" ? "English" : "বাংলা"}
      </Label>
      <Input
        id={id}
        size="small"
        lang={lang}
        disabled={disabled}
        aria-invalid={problem ? true : undefined}
        aria-describedby={`${id}-help`}
        placeholder={t({ en: "Empty = built-in text", bn: "খালি = নির্ধারিত লেখা" })}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <Text
        id={`${id}-help`}
        size="xsmall"
        className={problem ? "text-ui-fg-error" : "text-ui-fg-subtle"}
      >
        {problem
          ? t({ en: `Cannot save: ${problem}`, bn: `সেভ করা যাবে না: ${problem}` })
          : preview
            ? `${t({ en: "Preview", bn: "প্রিভিউ" })}: ${preview} (${preview.length}${
                long
                  ? t({
                      en: `, over ${RENDERED_ADVICE[field]}: search results may cut it`,
                      bn: `, ${RENDERED_ADVICE[field]}-এর বেশি: সার্চ ফলাফলে কেটে যেতে পারে`,
                    })
                  : ""
              })`
            : null}
      </Text>
    </div>
  );
}

export function SeoTemplatesSection() {
  const { t } = useLang();
  const { can } = usePermissions();
  const qc = useQueryClient();
  const canEdit = can("settings.edit") || can("content.publish");
  const [draft, setDraft] = useState<SeoTemplates | null>(null);
  const stored = useQuery({
    queryKey: ["settings", "seo_templates"],
    queryFn: () => apiGet<{ value: SeoTemplates | null }>("/admin/settings/seo_templates"),
  });
  const overrides = useQuery({
    queryKey: ["seo-overrides"],
    queryFn: () => apiGet<Overrides>("/admin/seo/overrides"),
  });
  const value = draft ?? stored.data?.value ?? emptySeoTemplates();
  const hasProblem = SEO_PAGE_TYPE_KEYS.some((type) =>
    (["title", "description"] as const).some((f) =>
      (["en", "bn"] as const).some((l) => templateProblem(type, f, value[type][f][l])),
    ),
  );
  const save = useMutation({
    mutationFn: (next: SeoTemplates) => apiPost("/admin/settings/seo_templates", { value: next }),
    onSuccess: () => {
      toast.success(
        t({
          en: "Templates saved: live within a minute",
          bn: "টেমপ্লেট সেভ হয়েছে: এক মিনিটের মধ্যে কার্যকর",
        }),
      );
      setDraft(null);
      void qc.invalidateQueries({ queryKey: ["settings", "seo_templates"] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
  const set = (type: SeoPageType, field: SeoField, lang: Lang, text: string) => {
    const next = structuredClone(value);
    next[type][field][lang] = text;
    setDraft(next);
  };

  return (
    <>
      <PageHeader
        level="h2"
        langSwitch={false}
        title={{ en: "Title and meta templates", bn: "টাইটেল ও মেটা টেমপ্লেট" }}
        help={{
          en: "Templates for the search result title and description of each page type. Leave a field empty to keep the built-in text. Titles get “| shop name” at the end automatically.",
          bn: "প্রতিটি পেজের ধরন অনুযায়ী সার্চ ফলাফলের টাইটেল ও বিবরণের টেমপ্লেট। নির্ধারিত লেখা রাখতে ঘর খালি রাখুন। টাইটেলের শেষে “| শপের নাম” নিজে থেকেই যোগ হয়।",
        }}
      />
      {stored.isError ? (
        <div className="px-6 py-4">
          <Text size="small" className="text-ui-fg-error" role="alert">
            {t(errorText(stored.error))}
          </Text>
        </div>
      ) : (
        <form
          className="flex flex-col gap-y-6 px-6 py-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (draft && !hasProblem && !save.isPending) save.mutate(draft);
          }}
        >
          {SEO_PAGE_TYPE_KEYS.map((type) => {
            const note = overrideNote(type, overrides.data);
            return (
              <fieldset key={type} className="flex flex-col gap-y-2">
                <legend className="flex flex-wrap items-center gap-2">
                  <Text weight="plus" size="small">
                    {t(TYPE_LABEL[type])}
                  </Text>
                  {(["title", "description"] as const).map((f) => (
                    <Badge key={f} size="2xsmall" color="grey">
                      {t(FIELD_LABEL[f])}: {SEO_PAGE_TYPES[type][f].map((v) => `{${v}}`).join(" ")}
                    </Badge>
                  ))}
                </legend>
                {note && (
                  <Text size="xsmall" className="text-ui-fg-subtle">
                    {t(note)}
                  </Text>
                )}
                <div className="grid gap-3 md:grid-cols-2">
                  {(["title", "description"] as const).flatMap((field) =>
                    (["en", "bn"] as const).map((lang) => (
                      <TemplateInput
                        key={`${field}-${lang}`}
                        type={type}
                        field={field}
                        lang={lang}
                        value={value[type][field][lang]}
                        disabled={!canEdit || !stored.data}
                        onChange={(text) => set(type, field, lang, text)}
                      />
                    )),
                  )}
                </div>
              </fieldset>
            );
          })}
          {canEdit && (
            <div className="flex justify-end gap-x-2">
              <Button
                size="small"
                variant="secondary"
                type="button"
                disabled={!draft || save.isPending}
                onClick={() => setDraft(null)}
              >
                {t({ en: "Cancel", bn: "বাতিল" })}
              </Button>
              <Button size="small" type="submit" disabled={!draft || hasProblem || save.isPending}>
                {t({ en: "Save", bn: "সেভ করুন" })}
              </Button>
            </div>
          )}
        </form>
      )}
    </>
  );
}
