import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminProductCategory, DetailWidgetProps } from "@medusajs/framework/types";
import { Button, Container, Label, Select, Text, toast, usePrompt } from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { TextField } from "../components/content-fields";
import { PageHeader } from "../components/notices";
import { CONTENT_LIMITS, contentErrors, type Pair } from "../lib/content";
import { useLang } from "../lib/i18n";
import { usePermissions } from "../lib/permissions";
import { apiDelete, apiGet, apiPost, errorText } from "../lib/sdk";

type FilterPage = {
  id: string;
  brand_id: string;
  brand: { handle: string; name: string } | null;
  path: string | null;
  live: boolean;
  intro: Pair;
};
type Brand = { id: string; name: string };

const EMPTY: Pair = { en: "", bn: "" };

/** The page's text in both languages, with the refusals the server would give. */
function IntroFields({
  id,
  intro,
  onChange,
  disabled,
  showErrors,
}: {
  id: string;
  intro: Pair;
  onChange: (intro: Pair) => void;
  disabled: boolean;
  showErrors: boolean;
}) {
  const errors = showErrors ? contentErrors("filter_page", { intro }) : {};
  return (
    <>
      <TextField
        id={`${id}_en`}
        label={{ en: "Text under the heading (English)", bn: "শিরোনামের নিচের লেখা (ইংরেজি)" }}
        value={intro.en}
        max={CONTENT_LIMITS.intro}
        rows={3}
        disabled={disabled}
        error={errors["intro.en"]}
        onChange={(en) => onChange({ ...intro, en })}
      />
      <TextField
        id={`${id}_bn`}
        label={{ en: "Text under the heading (Bangla)", bn: "শিরোনামের নিচের লেখা (বাংলা)" }}
        value={intro.bn}
        max={CONTENT_LIMITS.intro}
        rows={3}
        lang="bn"
        disabled={disabled}
        error={errors["intro.bn"]}
        onChange={(bn) => onChange({ ...intro, bn })}
      />
    </>
  );
}

const valid = (intro: Pair) => !Object.keys(contentErrors("filter_page", { intro })).length;

/** One saved page: its address, its text, Save and Delete. */
function PageRow({
  page,
  canEdit,
  onChanged,
}: {
  page: FilterPage;
  canEdit: boolean;
  onChanged: () => void;
}) {
  const { t } = useLang();
  const prompt = usePrompt();
  const [intro, setIntro] = useState(page.intro);
  useEffect(() => setIntro(page.intro), [page.intro]);
  const changed = intro.en !== page.intro.en || intro.bn !== page.intro.bn;
  const name = page.brand?.name ?? t({ en: "Deleted brand", bn: "মুছে ফেলা ব্র্যান্ড" });

  const save = useMutation({
    mutationFn: () => apiPost(`/admin/filter-pages/${page.id}`, { intro }),
    onSuccess: () => {
      toast.success(t({ en: "Page text saved", bn: "পেজের লেখা সেভ হয়েছে" }));
      onChanged();
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
  const remove = useMutation({
    mutationFn: () => apiDelete(`/admin/filter-pages/${page.id}`),
    onSuccess: () => {
      toast.success(t({ en: "Page deleted", bn: "পেজ মুছে ফেলা হয়েছে" }));
      onChanged();
    },
    onError: (e) => toast.error(t(errorText(e))),
  });

  async function confirmDelete() {
    const ok = await prompt({
      title: t({ en: `Delete the ${name} page?`, bn: `${name} পেজটি মুছে ফেলবেন?` }),
      description: t({
        en: "Its address will redirect to this category’s page (you can change that in Redirects) and it leaves the sitemap. The brand filter on this category still works, hidden from Google.",
        bn: "এর ঠিকানা এই ক্যাটাগরির পেজে রিডাইরেক্ট হবে (রিডাইরেক্ট পেজে তা বদলানো যাবে) এবং এটি সাইটম্যাপ থেকে বাদ যাবে। এই ক্যাটাগরিতে ব্র্যান্ড ফিল্টার আগের মতোই কাজ করবে, Google থেকে লুকানো অবস্থায়।",
      }),
      confirmText: t({ en: "Delete", bn: "মুছে ফেলুন" }),
      cancelText: t({ en: "Cancel", bn: "বাতিল" }),
    });
    if (ok) remove.mutate();
  }

  return (
    <fieldset className="flex flex-col gap-y-3 rounded-md border p-3">
      <legend className="px-1">
        <Text as="span" size="small" weight="plus">
          {name}
        </Text>
      </legend>
      {page.path && (
        <Text size="small" className="text-ui-fg-subtle">
          {page.path}
        </Text>
      )}
      {!page.live && (
        <Text size="small" className="text-ui-tag-orange-text">
          {t({
            en: "Not shown in the shop now: this category is hidden, or the brand is switched off or deleted.",
            bn: "এখন দোকানে দেখাচ্ছে না: এই ক্যাটাগরি লুকানো, অথবা ব্র্যান্ডটি বন্ধ বা মুছে ফেলা হয়েছে।",
          })}
        </Text>
      )}
      <IntroFields
        id={`filter_page_${page.id}`}
        intro={intro}
        onChange={setIntro}
        disabled={!canEdit}
        showErrors={changed}
      />
      {canEdit && (
        <div className="flex justify-end gap-x-2">
          <Button
            size="small"
            variant="transparent"
            disabled={remove.isPending}
            onClick={confirmDelete}
          >
            {t({ en: `Delete the ${name} page`, bn: `${name} পেজ মুছুন` })}
          </Button>
          <Button
            size="small"
            variant="secondary"
            disabled={!changed || !valid(intro)}
            isLoading={save.isPending}
            onClick={() => save.mutate()}
          >
            {t({ en: "Save text", bn: "লেখা সেভ করুন" })}
          </Button>
        </div>
      )}
    </fieldset>
  );
}

/**
 * The category's indexable filter landing pages (issues 311, 859): one brand each, at
 * `/{category}/{brand}`, with its own text. Saved through `/admin/filter-pages`, which records
 * who changed what. Editing needs `catalogue.edit`, or `catalogue.edit_content` with
 * `content.publish` (Content & SEO).
 */
const CategoryFilterPagesWidget = ({ data: category }: DetailWidgetProps<AdminProductCategory>) => {
  const { t } = useLang();
  const { can } = usePermissions();
  const qc = useQueryClient();
  const canEdit = can("catalogue.edit") || can("catalogue.edit_content", "content.publish");
  const [brandId, setBrandId] = useState("");
  const [intro, setIntro] = useState<Pair>(EMPTY);

  const pages = useQuery({
    queryKey: ["filter-pages", category.id],
    queryFn: () =>
      apiGet<{ filter_pages: FilterPage[] }>("/admin/filter-pages", { category_id: category.id }),
  });
  const brands = useQuery({
    queryKey: ["filter-pages-brands"],
    queryFn: () => apiGet<{ brands: Brand[] }>("/admin/brands", { limit: 200 }),
    enabled: canEdit,
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ["filter-pages", category.id] });
  const add = useMutation({
    mutationFn: () =>
      apiPost("/admin/filter-pages", { category_id: category.id, brand_id: brandId, intro }),
    onSuccess: () => {
      toast.success(t({ en: "Page added", bn: "পেজ যোগ হয়েছে" }));
      setBrandId("");
      setIntro(EMPTY);
      refresh();
    },
    onError: (e) => toast.error(t(errorText(e))),
  });

  const rows = pages.data?.filter_pages ?? [];
  const taken = new Set(rows.map((p) => p.brand_id));
  const free = (brands.data?.brands ?? []).filter((b) => !taken.has(b.id));
  const started = !!brandId || !!intro.en || !!intro.bn;

  return (
    <Container className="divide-y p-0">
      <PageHeader
        level="h2"
        langSwitch={false}
        title={{ en: "Brand pages for Google", bn: "Google-এর জন্য ব্র্যান্ড পেজ" }}
        help={{
          en: "A page for this category and one brand, such as /cctv-camera/dahua, with its own text. Google may list these pages and they are in the sitemap. Every other filter on this category stays hidden from Google.",
          bn: "এই ক্যাটাগরি ও একটি ব্র্যান্ডের জন্য আলাদা পেজ, যেমন /cctv-camera/dahua, নিজস্ব লেখাসহ। Google এই পেজগুলো দেখাতে পারে এবং এগুলো সাইটম্যাপে থাকে। এই ক্যাটাগরির বাকি সব ফিল্টার Google থেকে লুকানো থাকে।",
        }}
      />
      <div className="flex flex-col gap-y-3 px-6 py-4">
        {pages.isError ? (
          <Text size="small" className="text-ui-fg-error">
            {t(errorText(pages.error))}
          </Text>
        ) : pages.isPending ? null : rows.length === 0 ? (
          <Text size="small">
            {t({
              en: "No brand pages on this category.",
              bn: "এই ক্যাটাগরিতে কোনো ব্র্যান্ড পেজ নেই।",
            })}
          </Text>
        ) : (
          rows.map((page) => (
            <PageRow key={page.id} page={page} canEdit={canEdit} onChanged={refresh} />
          ))
        )}
      </div>
      {canEdit && (
        <div className="flex flex-col gap-y-3 px-6 py-4">
          <div className="flex flex-col gap-y-1">
            <Label htmlFor="filter_page_new_brand">
              {t({ en: "Add a page for a brand", bn: "একটি ব্র্যান্ডের জন্য পেজ যোগ করুন" })}
            </Label>
            <Select value={brandId} onValueChange={setBrandId} disabled={!free.length}>
              <Select.Trigger id="filter_page_new_brand">
                <Select.Value placeholder={t({ en: "Choose a brand", bn: "ব্র্যান্ড বেছে নিন" })} />
              </Select.Trigger>
              <Select.Content>
                {free.map((b) => (
                  <Select.Item key={b.id} value={b.id}>
                    {b.name}
                  </Select.Item>
                ))}
              </Select.Content>
            </Select>
          </div>
          <IntroFields
            id="filter_page_new"
            intro={intro}
            onChange={setIntro}
            disabled={false}
            showErrors={started}
          />
          <div className="flex justify-end">
            <Button
              size="small"
              disabled={!brandId || !valid(intro)}
              isLoading={add.isPending}
              onClick={() => add.mutate()}
            >
              {t({ en: "Add page", bn: "পেজ যোগ করুন" })}
            </Button>
          </div>
        </div>
      )}
    </Container>
  );
};

export const config = defineWidgetConfig({ zone: "product_category.details.after" });

export default CategoryFilterPagesWidget;
