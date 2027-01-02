"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { formatNumber } from "@technova/ui";
import {
  renderTemplate,
  RENDERED_ADVICE,
  SEO_PAGE_TYPE_KEYS,
  SEO_PAGE_TYPES,
  TEMPLATE_MAX,
  templateProblem,
  type SeoField,
  type SeoPageType,
  type SeoTemplates,
} from "@technova/clients/seo-templates";
import { useState } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { SEO_CENTER } from "../../lib/messages.ts";
import {
  TEMPLATE_FIELDS,
  TEMPLATE_LANGS,
  templatesHaveProblem,
  templatesOf,
} from "../../lib/seo-center.ts";
import { isDirty } from "../../lib/ui.ts";
import { QueryView } from "../screen-state.tsx";
import { Card, TextField } from "../ui/index.ts";
import { saveErrorText } from "./parts.tsx";

const T = SEO_CENTER.templates;
const KEY = ["settings", "seo_templates"];

/** Sample values for the preview: what a real page puts in. */
const SAMPLE: Record<string, string> = {
  name: "IP Camera 4MP",
  category: "IP Camera",
  brand: "Brand",
  store: "Shop",
  count: "24",
  month: "January 2027",
  categories: "IP Camera and NVR",
};

type Overrides = { products: number; categories: number; brands: number };

function ownCount(type: SeoPageType, o: Overrides | undefined): number | null {
  if (!o) return null;
  if (type === "product") return o.products;
  if (type === "category") return o.categories;
  if (type === "brand") return o.brands;
  return null;
}

function helperOf(type: SeoPageType, field: SeoField, text: string): string | null {
  if (!text.trim() || templateProblem(type, field, text)) return null;
  const preview = renderTemplate(text, SAMPLE);
  const line = T.preview(preview, preview.length);
  return preview.length > RENDERED_ADVICE[field]
    ? `${line} ${T.long(RENDERED_ADVICE[field])}`
    : line;
}

/**
 * Title and description templates (issue 514 in the old admin): the `seo_templates` setting
 * through the audited settings route. Save shows only while something changed.
 */
export function TemplatesCard({ canEdit }: { canEdit: boolean }) {
  const qc = useQueryClient();
  const stored = useQuery({
    queryKey: KEY,
    queryFn: () => adminFetch<{ value: unknown }>("/admin/settings/seo_templates"),
  });
  const overrides = useQuery({
    queryKey: ["seo-overrides"],
    queryFn: () => adminFetch<Overrides>("/admin/seo/overrides"),
  });
  const [draft, setDraft] = useState<SeoTemplates | null>(null);
  const [saved, setSaved] = useState(false);
  const loaded = templatesOf(stored.data?.value);
  const value = draft ?? loaded;
  const dirty = draft !== null && isDirty(loaded, draft);
  const save = useMutation({
    mutationFn: (next: SeoTemplates) =>
      adminFetch("/admin/settings/seo_templates", { method: "POST", body: { value: next } }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: KEY });
      setDraft(null);
      setSaved(true);
    },
  });
  const set = (type: SeoPageType, field: SeoField, lang: "en" | "bn", text: string) => {
    const next = structuredClone(value);
    next[type][field][lang] = text;
    setDraft(next);
    setSaved(false);
    save.reset();
  };

  return (
    <Card
      title={T.title}
      save={
        canEdit
          ? {
              dirty,
              pending: save.isPending,
              saved,
              onSave: () => {
                if (draft && !templatesHaveProblem(draft)) save.mutate(draft);
              },
            }
          : undefined
      }
    >
      <p className="text-body-sm text-fg-secondary">{T.help}</p>
      <QueryView query={stored}>
        {() => (
          <div className="flex flex-col gap-5">
            {SEO_PAGE_TYPE_KEYS.map((type) => {
              const own = ownCount(type, overrides.data);
              return (
                <fieldset key={type} className="flex min-w-0 flex-col gap-2.5">
                  <legend className="text-body font-bold text-fg-primary">{T.types[type]}</legend>
                  <p className="text-caption text-fg-muted">
                    {TEMPLATE_FIELDS.map((f) =>
                      T.variables(
                        T.fields[f],
                        SEO_PAGE_TYPES[type][f].map((v) => `{${v}}`).join(" "),
                      ),
                    ).join(" · ")}
                    {own !== null ? ` · ${T.own(formatNumber(own))}` : ""}
                  </p>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {TEMPLATE_FIELDS.flatMap((field) =>
                      TEMPLATE_LANGS.map((lang) => {
                        const text = value[type][field][lang];
                        return (
                          <TextField
                            key={`${field}-${lang}`}
                            label={`${T.types[type]}: ${T.fields[field]} · ${T.languages[lang]}`}
                            lang={lang}
                            value={text}
                            onValueChange={(v) => set(type, field, lang, v)}
                            readOnly={!canEdit}
                            placeholder={T.placeholder}
                            maxLength={TEMPLATE_MAX[field]}
                            validate={(v) => {
                              const p = templateProblem(type, field, v);
                              return p ? T.problem(p) : null;
                            }}
                            helper={helperOf(type, field, text)}
                          />
                        );
                      }),
                    )}
                  </div>
                </fieldset>
              );
            })}
          </div>
        )}
      </QueryView>
      {save.isError ? (
        <p role="alert" className="text-body-sm text-status-danger-text">
          {saveErrorText(save.error)}
        </p>
      ) : null}
    </Card>
  );
}
