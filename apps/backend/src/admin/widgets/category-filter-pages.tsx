import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminProductCategory, DetailWidgetProps } from "@medusajs/framework/types";
import {
  Button,
  Container,
  Input,
  Label,
  Select,
  Switch,
  Text,
  toast,
  usePrompt,
} from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { TextField } from "../components/content-fields";
import { Help, PageHeader } from "../components/notices";
import { CONTENT_LIMITS, SEO_SHOWN, contentErrors, type Pair } from "../lib/content";
import { useLang, type Text as LangText } from "../lib/i18n";
import { usePermissions } from "../lib/permissions";
import { apiDelete, apiGet, apiPost, errorText } from "../lib/sdk";

type FilterAttribute = {
  key: string;
  value: string;
  name: Pair;
  value_label: Pair;
};
type FilterPage = {
  id: string;
  brand_id: string | null;
  attribute_id: string | null;
  attribute_value: string | null;
  brand: { name: string } | null;
  attribute: FilterAttribute | null;
  path: string | null;
  live: boolean;
  published: boolean;
  intro: Pair;
  seo_title: Pair | null;
  h1: Pair | null;
  seo_description: Pair | null;
  target_query: string | null;
  search_volume: number | null;
  demand_notes: string | null;
};
type Facet = {
  id: string;
  type: string;
  label: Pair;
  values: { value: string; label: Pair; heading: Pair }[];
};
type Brand = { id: string; name: string };
type Draft = {
  intro: Pair;
  seo_title: Pair;
  h1: Pair;
  seo_description: Pair;
  published: boolean;
  target_query: string;
  search_volume: string;
  demand_notes: string;
};

const EMPTY: Pair = { en: "", bn: "" };
const BLANK: Draft = {
  intro: EMPTY,
  seo_title: EMPTY,
  h1: EMPTY,
  seo_description: EMPTY,
  published: true,
  target_query: "",
  search_volume: "",
  demand_notes: "",
};

const both = (text: string): Pair => ({ en: text, bn: text });
const filled = (pair: Pair) => pair.en.trim() || pair.bn.trim();
const pairOrEmpty = (pair: Pair | null | undefined): Pair =>
  pair ? { en: pair.en, bn: pair.bn } : EMPTY;

function volumeError(raw: string): LangText | undefined {
  const value = raw.trim();
  if (!value) return undefined;
  if (!/^\d+$/.test(value) || Number(value) > 100_000_000) {
    return {
      en: "Use a whole number from 0 to 100000000",
      bn: "0 থেকে 100000000 পর্যন্ত পূর্ণ সংখ্যা দিন",
    };
  }
  return undefined;
}

function draftFrom(page: FilterPage): Draft {
  return {
    intro: page.intro,
    seo_title: pairOrEmpty(page.seo_title),
    h1: pairOrEmpty(page.h1),
    seo_description: pairOrEmpty(page.seo_description),
    published: page.published,
    target_query: page.target_query ?? "",
    search_volume: page.search_volume === null ? "" : String(page.search_volume),
    demand_notes: page.demand_notes ?? "",
  };
}

/** What the save sends. An empty override is cleared; one empty language keeps the template. */
function payloadOf(draft: Draft) {
  const pair = (value: Pair) => (filled(value) ? value : null);
  return {
    intro: draft.intro,
    seo_title: pair(draft.seo_title),
    h1: pair(draft.h1),
    seo_description: pair(draft.seo_description),
    published: draft.published,
    target_query: draft.target_query.trim() || null,
    search_volume: draft.search_volume.trim() ? Number(draft.search_volume) : null,
    demand_notes: draft.demand_notes.trim() || null,
  };
}

/** The texts the shop writes where a field is empty, with the filter's name in each language. */
function placeholders(label: Pair, category: string) {
  return {
    titleEn: `${label.en} ${category} Price in Bangladesh`,
    titleBn: `বাংলাদেশে ${label.bn} ${category}-এর দাম`,
    descriptionEn: `${label.en} ${category} price in Bangladesh. Order online with delivery across Bangladesh.`,
    descriptionBn: `বাংলাদেশে ${label.bn} ${category}-এর দাম। অনলাইনে অর্ডার করুন, সারা বাংলাদেশে ডেলিভারি।`,
  };
}

function PageFields({
  id,
  draft,
  onChange,
  disabled,
  showErrors,
  label,
  category,
}: {
  id: string;
  draft: Draft;
  onChange: (draft: Draft) => void;
  disabled: boolean;
  showErrors: boolean;
  label: Pair;
  category: string;
}) {
  const { t } = useLang();
  const errors = showErrors ? contentErrors("filter_page", payloadOf(draft)) : {};
  const volume = showErrors ? volumeError(draft.search_volume) : undefined;
  const hint = placeholders(label, category);
  const set = (patch: Partial<Draft>) => onChange({ ...draft, ...patch });
  return (
    <>
      <div className="flex items-center justify-between gap-x-2">
        <div>
          <Label htmlFor={`${id}_published`}>
            {t({ en: "Show to Google", bn: "Google-এ দেখান" })}
          </Label>
          <Help
            en="Off: shoppers can still open the page at its address, but it is marked noindex (Google is asked not to list it) and leaves the sitemap. To take it off the shop, delete it."
            bn="বন্ধ করলে ক্রেতারা পেজটি তার ঠিকানায় এখনও খুলতে পারেন, তবে এটি noindex থাকে (Google-কে তালিকায় না রাখতে বলা হয়) এবং সাইটম্যাপ থেকে বাদ যায়। শপ থেকে সরাতে চাইলে পেজটি মুছে ফেলুন।"
          />
        </div>
        <Switch
          className="shrink-0"
          id={`${id}_published`}
          checked={draft.published}
          disabled={disabled}
          onCheckedChange={(published) => set({ published })}
        />
      </div>
      <TextField
        id={`${id}_intro_en`}
        label={{ en: "Text under the heading (English)", bn: "শিরোনামের নিচের লেখা (ইংরেজি)" }}
        value={draft.intro.en}
        max={CONTENT_LIMITS.intro}
        rows={3}
        disabled={disabled}
        error={errors["intro.en"]}
        onChange={(en) => set({ intro: { ...draft.intro, en } })}
      />
      <TextField
        id={`${id}_intro_bn`}
        label={{ en: "Text under the heading (Bangla)", bn: "শিরোনামের নিচের লেখা (বাংলা)" }}
        value={draft.intro.bn}
        max={CONTENT_LIMITS.intro}
        rows={3}
        lang="bn"
        disabled={disabled}
        error={errors["intro.bn"]}
        onChange={(bn) => set({ intro: { ...draft.intro, bn } })}
      />
      <TextField
        id={`${id}_title_en`}
        label={{ en: "Page title (English)", bn: "পেজের শিরোনাম (ইংরেজি)" }}
        value={draft.seo_title.en}
        max={CONTENT_LIMITS.seo_title}
        shown={SEO_SHOWN.title}
        disabled={disabled}
        error={errors["seo_title.en"]}
        placeholder={hint.titleEn}
        onChange={(en) => set({ seo_title: { ...draft.seo_title, en } })}
      />
      <TextField
        id={`${id}_title_bn`}
        label={{ en: "Page title (Bangla)", bn: "পেজের শিরোনাম (বাংলা)" }}
        value={draft.seo_title.bn}
        max={CONTENT_LIMITS.seo_title}
        shown={SEO_SHOWN.title}
        lang="bn"
        disabled={disabled}
        error={errors["seo_title.bn"]}
        placeholder={hint.titleBn}
        onChange={(bn) => set({ seo_title: { ...draft.seo_title, bn } })}
      />
      <TextField
        id={`${id}_h1_en`}
        label={{ en: "Heading (English)", bn: "শিরোনাম (ইংরেজি)" }}
        value={draft.h1.en}
        max={CONTENT_LIMITS.seo_title}
        disabled={disabled}
        error={errors["h1.en"]}
        placeholder={hint.titleEn}
        onChange={(en) => set({ h1: { ...draft.h1, en } })}
      />
      <TextField
        id={`${id}_h1_bn`}
        label={{ en: "Heading (Bangla)", bn: "শিরোনাম (বাংলা)" }}
        value={draft.h1.bn}
        max={CONTENT_LIMITS.seo_title}
        lang="bn"
        disabled={disabled}
        error={errors["h1.bn"]}
        placeholder={hint.titleBn}
        onChange={(bn) => set({ h1: { ...draft.h1, bn } })}
      />
      <TextField
        id={`${id}_desc_en`}
        label={{ en: "Meta description (English)", bn: "মেটা বিবরণ (ইংরেজি)" }}
        value={draft.seo_description.en}
        max={CONTENT_LIMITS.seo_description}
        shown={SEO_SHOWN.description}
        rows={2}
        disabled={disabled}
        error={errors["seo_description.en"]}
        placeholder={hint.descriptionEn}
        onChange={(en) => set({ seo_description: { ...draft.seo_description, en } })}
      />
      <TextField
        id={`${id}_desc_bn`}
        label={{ en: "Meta description (Bangla)", bn: "মেটা বিবরণ (বাংলা)" }}
        value={draft.seo_description.bn}
        max={CONTENT_LIMITS.seo_description}
        shown={SEO_SHOWN.description}
        rows={2}
        lang="bn"
        disabled={disabled}
        error={errors["seo_description.bn"]}
        placeholder={hint.descriptionBn}
        onChange={(bn) => set({ seo_description: { ...draft.seo_description, bn } })}
      />
      <Text size="small" weight="plus">
        {t({ en: "Search demand (staff only)", bn: "সার্চ চাহিদা (শুধু স্টাফ)" })}
      </Text>
      <TextField
        id={`${id}_query`}
        label={{ en: "Target query", bn: "টার্গেট কোয়েরি" }}
        value={draft.target_query}
        max={200}
        disabled={disabled}
        error={errors.target_query}
        onChange={(target_query) => set({ target_query })}
      />
      <div className="flex flex-col gap-y-1">
        <Label htmlFor={`${id}_volume`}>{t({ en: "Monthly searches", bn: "মাসিক সার্চ" })}</Label>
        <Input
          id={`${id}_volume`}
          value={draft.search_volume}
          disabled={disabled}
          inputMode="numeric"
          aria-invalid={volume ? true : undefined}
          onChange={(e) => set({ search_volume: e.target.value })}
        />
        {volume && (
          <Text size="small" className="text-ui-fg-error">
            {t(volume)}
          </Text>
        )}
      </div>
      <TextField
        id={`${id}_notes`}
        label={{ en: "Notes", bn: "নোট" }}
        value={draft.demand_notes}
        max={CONTENT_LIMITS.intro}
        rows={2}
        disabled={disabled}
        error={errors.demand_notes}
        onChange={(demand_notes) => set({ demand_notes })}
      />
    </>
  );
}

const ready = (draft: Draft) =>
  !volumeError(draft.search_volume) &&
  !Object.keys(contentErrors("filter_page", payloadOf(draft))).length;

function PageRow({
  page,
  category,
  canEdit,
  onChanged,
}: {
  page: FilterPage;
  category: string;
  canEdit: boolean;
  onChanged: () => void;
}) {
  const { t } = useLang();
  const prompt = usePrompt();
  const [draft, setDraft] = useState(() => draftFrom(page));
  useEffect(() => setDraft(draftFrom(page)), [page]);
  const label = page.brand
    ? both(page.brand.name)
    : (page.attribute?.value_label ?? { en: "Deleted filter", bn: "মুছে ফেলা ফিল্টার" });
  const name = t(label);
  const changed = JSON.stringify(payloadOf(draft)) !== JSON.stringify(payloadOf(draftFrom(page)));

  const save = useMutation({
    mutationFn: () => apiPost(`/admin/filter-pages/${page.id}`, payloadOf(draft)),
    onSuccess: () => {
      toast.success(t({ en: "Page saved", bn: "পেজ সেভ হয়েছে" }));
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
        en: "Its address will redirect to this category’s page (you can change that in Redirects) and it leaves the sitemap. The filter on this category still works, hidden from Google.",
        bn: "এর ঠিকানা এই ক্যাটাগরির পেজে রিডাইরেক্ট হবে (রিডাইরেক্ট পেজে তা বদলানো যাবে) এবং এটি সাইটম্যাপ থেকে বাদ যাবে। এই ক্যাটাগরিতে ফিল্টার আগের মতোই কাজ করবে, Google থেকে লুকানো অবস্থায়।",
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
            en: "Not shown in the shop now: this category is hidden, or the brand or attribute was switched off or deleted.",
            bn: "এখন দোকানে দেখাচ্ছে না: এই ক্যাটাগরি লুকানো, অথবা ব্র্যান্ড বা অ্যাট্রিবিউট বন্ধ বা মুছে ফেলা হয়েছে।",
          })}
        </Text>
      )}
      <PageFields
        id={`filter_page_${page.id}`}
        draft={draft}
        onChange={setDraft}
        disabled={!canEdit}
        showErrors={changed}
        label={label}
        category={category}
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
            disabled={!changed || !ready(draft)}
            isLoading={save.isPending}
            onClick={() => save.mutate()}
          >
            {t({ en: "Save", bn: "সেভ করুন" })}
          </Button>
        </div>
      )}
    </fieldset>
  );
}

/**
 * The category's indexable filter landing pages (issues 311, 859): one brand, or one attribute
 * value, at `/{category}/{slug}`, with its own text. Saved through `/admin/filter-pages`, which
 * records who changed what. Editing needs `catalogue.edit`, or `catalogue.edit_content` with
 * `content.publish` (Content & SEO).
 */
const CategoryFilterPagesWidget = ({ data: category }: DetailWidgetProps<AdminProductCategory>) => {
  const { t } = useLang();
  const { can } = usePermissions();
  const qc = useQueryClient();
  const canEdit = can("catalogue.edit") || can("catalogue.edit_content", "content.publish");
  const [kind, setKind] = useState<"brand" | "attribute">("brand");
  const [brandId, setBrandId] = useState("");
  const [attributeId, setAttributeId] = useState("");
  const [value, setValue] = useState("");
  const [draft, setDraft] = useState<Draft>(BLANK);

  const pages = useQuery({
    queryKey: ["filter-pages", category.id],
    queryFn: () =>
      apiGet<{ filter_pages: FilterPage[]; facets?: Facet[] }>("/admin/filter-pages", {
        category_id: category.id,
      }),
  });
  const brands = useQuery({
    queryKey: ["filter-pages-brands"],
    queryFn: () => apiGet<{ brands: Brand[] }>("/admin/brands", { limit: 200 }),
    enabled: canEdit,
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ["filter-pages", category.id] });
  const add = useMutation({
    mutationFn: () =>
      apiPost("/admin/filter-pages", {
        category_id: category.id,
        ...(kind === "brand" ? { brand_id: brandId } : { attribute_id: attributeId, value }),
        ...payloadOf(draft),
      }),
    onSuccess: () => {
      toast.success(t({ en: "Page added", bn: "পেজ যোগ হয়েছে" }));
      setBrandId("");
      setAttributeId("");
      setValue("");
      setDraft(BLANK);
      refresh();
    },
    onError: (e) => toast.error(t(errorText(e))),
  });

  const rows = pages.data?.filter_pages ?? [];
  const takenBrands = new Set(rows.flatMap((p) => (p.brand_id ? [p.brand_id] : [])));
  const takenValues = new Set(
    rows.flatMap((p) =>
      p.attribute_id && p.attribute_value ? [`${p.attribute_id}/${p.attribute_value}`] : [],
    ),
  );
  const freeBrands = (brands.data?.brands ?? []).filter((b) => !takenBrands.has(b.id));
  const facets = (pages.data?.facets ?? [])
    .map((facet) => ({
      ...facet,
      values: facet.values.filter((v) => !takenValues.has(`${facet.id}/${v.value}`)),
    }))
    .filter((facet) => facet.values.length > 0);
  const facet = facets.find((f) => f.id === attributeId);
  const chosenBrand = freeBrands.find((b) => b.id === brandId);
  const chosenValue = facet?.values.find((v) => v.value === value);
  const addLabel =
    kind === "brand"
      ? chosenBrand
        ? both(chosenBrand.name)
        : { en: "Brand", bn: "ব্র্যান্ড" }
      : (chosenValue?.heading ?? { en: "Value", bn: "মান" });
  const started =
    !!brandId || !!attributeId || !!value || JSON.stringify(draft) !== JSON.stringify(BLANK);
  const canAdd = ready(draft) && (kind === "brand" ? !!brandId : !!attributeId && !!value);

  return (
    <Container className="divide-y p-0">
      <PageHeader
        level="h2"
        langSwitch={false}
        title={{ en: "Filter pages for Google", bn: "Google-এর জন্য ফিল্টার পেজ" }}
        help={{
          en: "A page for this category and one brand or one filter value, such as /cctv-camera/dahua or /cctv-camera/4mp, with its own title. Google may list a page that is switched on and has products. It is in the sitemap. Every other filter stays hidden from Google.",
          bn: "এই ক্যাটাগরি ও একটি ব্র্যান্ড বা একটি ফিল্টার মানের জন্য আলাদা পেজ, যেমন /cctv-camera/dahua বা /cctv-camera/4mp, নিজস্ব শিরোনামসহ। যে পেজ চালু এবং যাতে পণ্য আছে, Google সেটি দেখাতে পারে। এটি সাইটম্যাপে থাকে। বাকি সব ফিল্টার Google থেকে লুকানো থাকে।",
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
              en: "No filter pages on this category.",
              bn: "এই ক্যাটাগরিতে কোনো ফিল্টার পেজ নেই।",
            })}
          </Text>
        ) : (
          rows.map((page) => (
            <PageRow
              key={page.id}
              page={page}
              category={category.name}
              canEdit={canEdit}
              onChanged={refresh}
            />
          ))
        )}
      </div>
      {canEdit && (
        <div className="flex flex-col gap-y-3 px-6 py-4">
          <div className="flex flex-col gap-y-1">
            <Label htmlFor="filter_page_kind">
              {t({ en: "Add a page for", bn: "যার জন্য পেজ যোগ করবেন" })}
            </Label>
            <Select
              value={kind}
              onValueChange={(next) => {
                setKind(next as "brand" | "attribute");
                setBrandId("");
                setAttributeId("");
                setValue("");
              }}
            >
              <Select.Trigger id="filter_page_kind">
                <Select.Value />
              </Select.Trigger>
              <Select.Content>
                <Select.Item value="brand">{t({ en: "A brand", bn: "একটি ব্র্যান্ড" })}</Select.Item>
                <Select.Item value="attribute">
                  {t({ en: "A filter value", bn: "একটি ফিল্টার মান" })}
                </Select.Item>
              </Select.Content>
            </Select>
          </div>
          {kind === "brand" ? (
            <div className="flex flex-col gap-y-1">
              <Label htmlFor="filter_page_new_brand">{t({ en: "Brand", bn: "ব্র্যান্ড" })}</Label>
              <Select value={brandId} onValueChange={setBrandId} disabled={!freeBrands.length}>
                <Select.Trigger id="filter_page_new_brand">
                  <Select.Value placeholder={t({ en: "Choose a brand", bn: "ব্র্যান্ড বেছে নিন" })} />
                </Select.Trigger>
                <Select.Content>
                  {freeBrands.map((b) => (
                    <Select.Item key={b.id} value={b.id}>
                      {b.name}
                    </Select.Item>
                  ))}
                </Select.Content>
              </Select>
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-y-1">
                <Label htmlFor="filter_page_new_attribute">
                  {t({ en: "Filter", bn: "ফিল্টার" })}
                </Label>
                <Select
                  value={attributeId}
                  onValueChange={(id) => {
                    setAttributeId(id);
                    setValue("");
                  }}
                  disabled={!facets.length}
                >
                  <Select.Trigger id="filter_page_new_attribute">
                    <Select.Value
                      placeholder={t({ en: "Choose a filter", bn: "ফিল্টার বেছে নিন" })}
                    />
                  </Select.Trigger>
                  <Select.Content>
                    {facets.map((f) => (
                      <Select.Item key={f.id} value={f.id}>
                        {t(f.label)}
                      </Select.Item>
                    ))}
                  </Select.Content>
                </Select>
              </div>
              <div className="flex flex-col gap-y-1">
                <Label htmlFor="filter_page_new_value">{t({ en: "Value", bn: "মান" })}</Label>
                <Select value={value} onValueChange={setValue} disabled={!facet?.values.length}>
                  <Select.Trigger id="filter_page_new_value">
                    <Select.Value placeholder={t({ en: "Choose a value", bn: "মান বেছে নিন" })} />
                  </Select.Trigger>
                  <Select.Content>
                    {(facet?.values ?? []).map((v) => (
                      <Select.Item key={v.value} value={v.value}>
                        {t(v.label)}
                      </Select.Item>
                    ))}
                  </Select.Content>
                </Select>
                {facet?.type === "boolean" && (
                  <Help
                    en="The heading uses this filter’s name, such as “Audio CCTV Camera Price in Bangladesh”. If the name is a whole phrase, such as “Can drive a door lock”, write your own page title, heading and meta description below, in both languages."
                    bn="শিরোনামে এই ফিল্টারের নাম বসে, যেমন “বাংলাদেশে অডিওসহ সিসিটিভি ক্যামেরা-এর দাম”। নামটি যদি পুরো বাক্যের মতো হয়, যেমন “দরজার লক চালাতে পারে”, তাহলে নিচের “পেজের শিরোনাম”, “শিরোনাম” ও “মেটা বিবরণ” ঘরগুলো দুই ভাষাতেই নিজে পূরণ করুন।"
                  />
                )}
              </div>
            </>
          )}
          <PageFields
            id="filter_page_new"
            draft={draft}
            onChange={setDraft}
            disabled={false}
            showErrors={started}
            label={addLabel}
            category={category.name}
          />
          <div className="flex justify-end">
            <Button
              size="small"
              disabled={!canAdd}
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
