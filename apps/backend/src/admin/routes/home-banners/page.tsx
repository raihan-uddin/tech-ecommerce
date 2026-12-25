import { defineRouteConfig } from "@medusajs/admin-sdk";
import { PhotoSolid } from "@medusajs/icons";
import { Badge, Button, Container, Input, Label, Select, Switch, Text, toast } from "@medusajs/ui";
import { HERO_SEGMENTS } from "@technova/clients/hero-rules";
import {
  homeBannersSchema,
  PROMO_TONES,
  STORED_MAX,
  type HomeBanners,
} from "@technova/clients/home-banners";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Help, NoAccess, PageHeader } from "../../components/notices";
import { missingBangla } from "../../lib/home-banners";
import { useLang, type Text as Pair } from "../../lib/i18n";
import { formatBytes } from "../../lib/media";
import { usePermissions } from "../../lib/permissions";
import { apiGet, apiPost, errorText, sdk } from "../../lib/sdk";

// Home banners (issues 1081, 848): hero slides, the two side banners and the promo banners,
// edited without a release. Saved as the `home_banners` setting through the audited settings
// route (read `content.view` or `settings.view`, save `content.publish` or `settings.edit`); the
// server checks every field and every uploaded photo (media host, image, ≤ 2 MB). A list that
// is not saved here comes from the shop's built-in banners (client.json).

type L10n = { en: string; bn?: string };
type Item = Record<string, unknown> & { category: string; title: L10n; cta: L10n };
type ListKey = "heroSlides" | "heroBanners" | "promoBanners";
type Audience = { segment?: (typeof HERO_SEGMENTS)[number]; category?: string };
type Defaults = Record<ListKey, Item[]> & { site_url: string | null; bangla_site?: boolean };
type ImageSize = { bytes: number | null; warn_bytes: number; heavy: boolean };

const MAX_UPLOAD = 2 * 1024 * 1024;
const ACCEPT = "image/webp,image/avif,image/jpeg,image/png";

const LISTS: { key: ListKey; title: Pair; help: Pair; shown: number }[] = [
  {
    key: "heroSlides",
    title: { en: "Hero slides", bn: "হিরো স্লাইড" },
    help: {
      en: "The big slider at the top. Up to 4 are shown, in this order.",
      bn: "উপরের বড় স্লাইডার। এই ক্রমে সর্বোচ্চ 4টি দেখায়।",
    },
    shown: 4,
  },
  {
    key: "heroBanners",
    title: { en: "Side banners", bn: "পাশের ব্যানার" },
    help: {
      en: "The two banners next to the slider.",
      bn: "স্লাইডারের পাশের দুটি ব্যানার।",
    },
    shown: 2,
  },
  {
    key: "promoBanners",
    title: { en: "Promo banners", bn: "প্রোমো ব্যানার" },
    help: {
      en: "The three coloured banners further down the home page (tablet and computer).",
      bn: "হোম পেজের নিচের দিকের তিনটি রঙিন ব্যানার (ট্যাবলেট ও কম্পিউটার)।",
    },
    shown: 3,
  },
];

/** Text fields per list: [field, label, required]. */
const TEXTS: Record<ListKey, [string, Pair, boolean][]> = {
  heroSlides: [
    ["tab", { en: "Tab", bn: "ট্যাব" }, true],
    ["eyebrow", { en: "Small heading", bn: "ছোট শিরোনাম" }, false],
    ["title", { en: "Title", bn: "শিরোনাম" }, true],
    ["subtitle", { en: "Subtitle", bn: "সাবটাইটেল" }, false],
    ["priceNote", { en: "After the price", bn: "দামের পরে" }, false],
    ["cta", { en: "Button", bn: "বাটন" }, true],
  ],
  heroBanners: [
    ["eyebrow", { en: "Small heading", bn: "ছোট শিরোনাম" }, false],
    ["title", { en: "Title", bn: "শিরোনাম" }, true],
    ["cta", { en: "Button", bn: "বাটন" }, true],
  ],
  promoBanners: [
    ["eyebrow", { en: "Small heading", bn: "ছোট শিরোনাম" }, false],
    ["title", { en: "Title", bn: "শিরোনাম" }, true],
    ["cta", { en: "Button", bn: "বাটন" }, true],
  ],
};

/** Who a hero slide is for (issue 139). */
const SEGMENT_LABEL: Record<(typeof HERO_SEGMENTS)[number], Pair> = {
  everyone: { en: "Everyone", bn: "সবাই" },
  new: { en: "New visitors", bn: "নতুন ভিজিটর" },
  returning: { en: "Returning visitors", bn: "ফিরে আসা ভিজিটর" },
};
/** The B version's texts: [field, label]. Empty = as the slide itself. */
const ALTERNATIVE_TEXTS: [string, Pair][] = [
  ["title", { en: "Title", bn: "শিরোনাম" }],
  ["subtitle", { en: "Subtitle", bn: "সাবটাইটেল" }],
  ["cta", { en: "Button", bn: "বাটন" }],
];
const ALTERNATIVE_PHOTOS: [string, string, Pair][] = [
  ["image", "image", { en: "Photo", bn: "ছবি" }],
  ["imageMobile", "image-mobile", { en: "Phone photo", bn: "ফোনের ছবি" }],
  ["imageBn", "image-bn", { en: "Bangla photo", bn: "বাংলা ছবি" }],
  ["imageMobileBn", "image-mobile-bn", { en: "Bangla phone photo", bn: "বাংলা ফোনের ছবি" }],
];

const TONE_LABEL: Record<(typeof PROMO_TONES)[number], Pair> = {
  orange: { en: "Orange", bn: "কমলা" },
  teal: { en: "Teal", bn: "টিল" },
  purple: { en: "Purple", bn: "বেগুনি" },
};

/** `2026-12-20T10:00` (the browser's local time) ⇄ ISO. */
const toLocal = (iso: unknown) => {
  if (typeof iso !== "string") return "";
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const fromLocal = (v: string) => (v ? new Date(v).toISOString() : undefined);

/** Drops empty optional texts and Bangla, so the server sees only what staff wrote. */
function clean(item: Item): Item {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(item)) {
    if (v === undefined || v === "") continue;
    if (k === "audience") {
      // "Everyone" is no rule; a viewed category belongs to returning visitors only.
      const a = v as Audience;
      if (a.segment === "new") out[k] = { segment: a.segment };
      if (a.segment === "returning")
        out[k] = a.category ? { segment: a.segment, category: a.category } : { segment: a.segment };
      continue;
    }
    if (k === "alternative") {
      // The B version: an empty one is no A/B test.
      const alt = clean(v as Item);
      if (Object.keys(alt).length) out[k] = alt;
      continue;
    }
    if (v && typeof v === "object" && "en" in v) {
      const t = v as L10n;
      if (!t.en.trim() && !t.bn?.trim()) continue;
      out[k] = t.bn?.trim() ? { en: t.en, bn: t.bn } : { en: t.en };
      continue;
    }
    out[k] = v;
  }
  return out as Item;
}

function ImageField({
  id,
  label,
  value,
  siteUrl,
  disabled,
  onChange,
}: {
  id: string;
  label: Pair;
  value: unknown;
  siteUrl: string | null;
  disabled: boolean;
  onChange: (url: string | undefined) => void;
}) {
  const { t } = useLang();
  const upload = useMutation({
    mutationFn: (file: File) => sdk.admin.upload.create({ files: [file] }),
    onSuccess: ({ files }) => onChange(files[0]?.url),
    onError: (e) => toast.error(t(errorText(e))),
  });
  const url = typeof value === "string" ? value : undefined;
  // A warning only (issue 329): the server reads the file's size with a HEAD request.
  const size = useQuery({
    queryKey: ["home-banners-image-size", url],
    queryFn: () => apiGet<ImageSize>("/admin/home-banners/image-size", { url }),
    enabled: !!url,
    staleTime: Infinity,
  });
  const preview = url?.startsWith("/") ? (siteUrl ? siteUrl + url : undefined) : url;
  return (
    <div className="flex flex-col gap-y-1">
      <Label htmlFor={id} size="small">
        {t(label)}
      </Label>
      {preview && (
        <img src={preview} alt="" className="h-20 w-auto max-w-full rounded object-contain" />
      )}
      {size.data?.heavy && (
        <Text size="xsmall" role="status" data-testid={`${id}-heavy`}>
          <Badge size="2xsmall" color="orange">
            {t({ en: "Heavy photo", bn: "ভারী ছবি" })}
          </Badge>{" "}
          {t({
            en: `This photo is ${formatBytes(size.data.bytes)}. Over ${formatBytes(size.data.warn_bytes)} the home page opens slowly on phones: save it smaller, as WebP. You can still save.`,
            bn: `এই ছবিটি ${formatBytes(size.data.bytes)}। ${formatBytes(size.data.warn_bytes)}-এর বেশি হলে ফোনে হোম পেজ ধীরে খোলে: ছবিটি WebP করে ছোট করুন। তবুও সেভ করা যাবে।`,
          })}
        </Text>
      )}
      <div className="flex items-center gap-x-2">
        <input
          id={id}
          type="file"
          accept={ACCEPT}
          disabled={disabled || upload.isPending}
          className="text-ui-fg-subtle text-xs"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            if (file.size > MAX_UPLOAD) {
              toast.error(t({ en: "The photo is larger than 2 MB", bn: "ছবিটি 2 MB-এর বড়" }));
              return;
            }
            upload.mutate(file);
          }}
        />
        {url && !disabled && (
          <Button
            size="small"
            variant="transparent"
            type="button"
            onClick={() => onChange(undefined)}
          >
            {t({ en: "Remove photo", bn: "ছবি সরান" })}
          </Button>
        )}
      </div>
      <Text size="xsmall" className="text-ui-fg-subtle">
        {t({
          en: "WebP, AVIF, JPEG or PNG, up to 2 MB. Without a photo the category's product photo is shown.",
          bn: "WebP, AVIF, JPEG বা PNG, সর্বোচ্চ 2 MB। ছবি না দিলে ক্যাটাগরির পণ্যের ছবি দেখায়।",
        })}
      </Text>
    </div>
  );
}

function ItemCard({
  list,
  index,
  item,
  count,
  canEdit,
  siteUrl,
  bangla,
  categories,
  onChange,
  onMove,
  onRemove,
}: {
  list: ListKey;
  index: number;
  item: Item;
  count: number;
  canEdit: boolean;
  siteUrl: string | null;
  /** The Bangla site is on: a text with no Bangla gets a warning (issue 329). */
  bangla: boolean;
  categories: string[];
  onChange: (item: Item) => void;
  onMove: (to: number) => void;
  onRemove: () => void;
}) {
  const { t } = useLang();
  const id = `${list}-${index}`;
  const set = (k: string, v: unknown) => onChange({ ...item, [k]: v });
  const text = (k: string) => (item[k] as L10n | undefined) ?? { en: "" };
  const on = item.enabled !== false;
  const noBangla = bangla ? missingBangla(item, TEXTS[list]) : [];
  const audience = (item.audience as Audience | undefined) ?? {};
  const segment = audience.segment ?? "everyone";
  const alternative = item.alternative as Item | undefined;
  const altText = (k: string) => (alternative?.[k] as L10n | undefined) ?? { en: "" };
  const setAlt = (k: string, v: unknown) => set("alternative", { ...alternative, [k]: v });
  return (
    <fieldset className="border-ui-border-base flex flex-col gap-y-3 rounded-lg border p-4">
      <legend className="flex flex-wrap items-center gap-2 px-1">
        <Text weight="plus" size="small">
          {index + 1}. {text("title").en || t({ en: "New banner", bn: "নতুন ব্যানার" })}
        </Text>
        {!on && (
          <Badge size="2xsmall" color="grey">
            {t({ en: "Off", bn: "বন্ধ" })}
          </Badge>
        )}
      </legend>
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex min-w-48 flex-col gap-y-1">
          <Label htmlFor={`${id}-category`} size="small">
            {t({ en: "Category (handle)", bn: "ক্যাটাগরি (হ্যান্ডেল)" })}
          </Label>
          <Input
            id={`${id}-category`}
            size="small"
            list={`${id}-categories`}
            disabled={!canEdit}
            value={item.category}
            onChange={(e) => set("category", e.target.value.trim())}
          />
          <datalist id={`${id}-categories`}>
            {categories.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </div>
        <div className="flex min-w-48 flex-col gap-y-1">
          <Label htmlFor={`${id}-link`} size="small">
            {t({ en: "Button goes to (optional)", bn: "বাটনের ঠিকানা (ঐচ্ছিক)" })}
          </Label>
          <Input
            id={`${id}-link`}
            size="small"
            placeholder="/deals"
            disabled={!canEdit}
            value={(item.link as string | undefined) ?? ""}
            onChange={(e) => set("link", e.target.value.trim() || undefined)}
          />
        </div>
        {list === "heroSlides" && (
          <div className="flex min-w-48 flex-col gap-y-1">
            <Label htmlFor={`${id}-product`} size="small">
              {t({ en: "Linked product (handle, optional)", bn: "যুক্ত পণ্য (হ্যান্ডেল, ঐচ্ছিক)" })}
            </Label>
            <Input
              id={`${id}-product`}
              size="small"
              disabled={!canEdit}
              value={(item.product as string | undefined) ?? ""}
              onChange={(e) => set("product", e.target.value.trim() || undefined)}
              aria-describedby={`${id}-product-hint`}
            />
            <Text id={`${id}-product-hint`} size="xsmall" className="text-ui-fg-subtle">
              {t({
                en: "The slide hides while this product is out of stock or unpublished. If the product is later deleted or unpublished, the banners cannot be saved until this link is cleared.",
                bn: "এই পণ্য স্টকে না থাকলে বা প্রকাশিত না হলে স্লাইডটি দেখানো হয় না। পণ্যটি পরে মুছে ফেলা বা অপ্রকাশিত করা হলে এই লিংক না সরানো পর্যন্ত ব্যানার সেভ করা যাবে না।",
              })}
            </Text>
          </div>
        )}
        <div className="flex items-center gap-x-2">
          <Switch
            className="shrink-0"
            id={`${id}-enabled`}
            checked={on}
            disabled={!canEdit}
            onCheckedChange={(v) => set("enabled", v)}
          />
          <Label htmlFor={`${id}-enabled`} size="small">
            {t({ en: "Shown", bn: "দেখানো হবে" })}
          </Label>
        </div>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {TEXTS[list].flatMap(([field, label, required]) =>
          (["en", "bn"] as const).map((lang) => (
            <div key={`${field}-${lang}`} className="flex flex-col gap-y-1">
              <Label htmlFor={`${id}-${field}-${lang}`} size="small">
                {t(label)} · {lang === "en" ? "English" : "বাংলা"}
                {required && lang === "en" ? " *" : ""}
              </Label>
              <Input
                id={`${id}-${field}-${lang}`}
                size="small"
                lang={lang}
                maxLength={120}
                disabled={!canEdit}
                value={text(field)[lang] ?? ""}
                onChange={(e) => set(field, { ...text(field), [lang]: e.target.value })}
              />
            </div>
          )),
        )}
      </div>
      {noBangla.length > 0 && (
        <Text size="small" role="status" data-testid={`${id}-no-bangla`}>
          <Badge size="2xsmall" color="orange">
            {t({ en: "No Bangla", bn: "বাংলা নেই" })}
          </Badge>{" "}
          {t({
            en: `No Bangla text for: ${noBangla.map((l) => l.en).join(", ")}. The Bangla site (/bn) shows the English text there. You can still save.`,
            bn: `বাংলা লেখা নেই: ${noBangla.map((l) => l.bn).join(", ")}। বাংলা সাইটে (/bn) সেখানে ইংরেজি লেখা দেখাবে। তবুও সেভ করা যাবে।`,
          })}
        </Text>
      )}
      {list === "heroSlides" && (
        <div className="flex flex-col gap-y-1">
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex min-w-48 flex-col gap-y-1">
              <Label size="small">{t({ en: "Who sees it", bn: "কারা দেখবে" })}</Label>
              <Select
                size="small"
                disabled={!canEdit}
                value={segment}
                onValueChange={(v) => set("audience", { ...audience, segment: v })}
              >
                <Select.Trigger aria-label={t({ en: "Who sees it", bn: "কারা দেখবে" })}>
                  <Select.Value />
                </Select.Trigger>
                <Select.Content>
                  {HERO_SEGMENTS.map((seg) => (
                    <Select.Item key={seg} value={seg}>
                      {t(SEGMENT_LABEL[seg])}
                    </Select.Item>
                  ))}
                </Select.Content>
              </Select>
            </div>
            {segment === "returning" && (
              <div className="flex min-w-48 flex-col gap-y-1">
                <Label htmlFor={`${id}-audience-category`} size="small">
                  {t({
                    en: "Only those who viewed this category (handle, optional)",
                    bn: "শুধু যারা এই ক্যাটাগরি দেখেছে (হ্যান্ডেল, ঐচ্ছিক)",
                  })}
                </Label>
                <Input
                  id={`${id}-audience-category`}
                  size="small"
                  list={`${id}-categories`}
                  disabled={!canEdit}
                  value={audience.category ?? ""}
                  onChange={(e) =>
                    set("audience", { ...audience, category: e.target.value.trim() || undefined })
                  }
                />
              </div>
            )}
          </div>
          <Help
            en="New = a visitor's first day on the shop; returning = from the next day. The shop knows this only for visitors who accepted cookies: everyone else sees the slides for everyone. Keep at least one slide for everyone. A slide for an audience shows in its place in this order."
            bn="নতুন = শপে ভিজিটরের প্রথম দিন; ফিরে আসা = পরের দিন থেকে। যারা কুকি গ্রহণ করেছে শুধু তাদের ক্ষেত্রেই শপ এটি জানে: বাকিরা সবার জন্য রাখা স্লাইডগুলো দেখে। অন্তত একটি স্লাইড সবার জন্য রাখুন। নির্দিষ্ট ভিজিটরের স্লাইড এই ক্রমে তার নিজের জায়গায় দেখায়।"
          />
        </div>
      )}
      {list === "heroSlides" && (index === 0 || alternative) && (
        <fieldset className="border-ui-border-base flex flex-col gap-y-3 rounded-lg border p-3">
          <legend className="px-1">
            <Text weight="plus" size="small">
              {t({ en: "A/B test: version B (optional)", bn: "A/B টেস্ট: সংস্করণ B (ঐচ্ছিক)" })}
            </Text>
          </legend>
          <Help
            en={
              index === 0
                ? "Only for the first slide. Half of the visitors who accepted cookies see version B instead of this slide, and keep the version they got; everyone else sees the slide as it is. Fill in only what should differ. Compare the two in Google Analytics: events view_promotion and select_promotion, hero_variant a or b."
                : "Only the first slide can have a version B: move this slide to the top or remove version B to save."
            }
            bn={
              index === 0
                ? "শুধু প্রথম স্লাইডের জন্য। যারা কুকি গ্রহণ করেছে তাদের অর্ধেক এই স্লাইডের বদলে সংস্করণ B দেখে এবং যেটি পেয়েছে সেটিই দেখতে থাকে; বাকিরা স্লাইডটি যেমন আছে তেমনই দেখে। শুধু যা আলাদা হবে তা-ই লিখুন। Google Analytics-এ দুটির তুলনা করুন: ইভেন্ট view_promotion ও select_promotion, hero_variant a বা b।"
                : "শুধু প্রথম স্লাইডের সংস্করণ B থাকতে পারে: সেভ করতে এই স্লাইডটি সবার উপরে নিন অথবা সংস্করণ B সরান।"
            }
          />
          <div className="grid gap-3 md:grid-cols-2">
            {ALTERNATIVE_TEXTS.flatMap(([field, label]) =>
              (["en", "bn"] as const).map((lang) => (
                <div key={`${field}-${lang}`} className="flex flex-col gap-y-1">
                  <Label htmlFor={`${id}-b-${field}-${lang}`} size="small">
                    {t({ en: "Version B", bn: "সংস্করণ B" })} · {t(label)} ·{" "}
                    {lang === "en" ? "English" : "বাংলা"}
                  </Label>
                  <Input
                    id={`${id}-b-${field}-${lang}`}
                    size="small"
                    lang={lang}
                    maxLength={120}
                    disabled={!canEdit}
                    value={altText(field)[lang] ?? ""}
                    onChange={(e) => setAlt(field, { ...altText(field), [lang]: e.target.value })}
                  />
                </div>
              )),
            )}
            <div className="flex flex-col gap-y-1">
              <Label htmlFor={`${id}-b-link`} size="small">
                {t({ en: "Version B", bn: "সংস্করণ B" })} ·{" "}
                {t({ en: "Button goes to (optional)", bn: "বাটনের ঠিকানা (ঐচ্ছিক)" })}
              </Label>
              <Input
                id={`${id}-b-link`}
                size="small"
                placeholder="/deals"
                disabled={!canEdit}
                value={(alternative?.link as string | undefined) ?? ""}
                onChange={(e) => setAlt("link", e.target.value.trim() || undefined)}
              />
            </div>
          </div>
          {/* A photo only where the slide has one: version B takes the same place on the page. */}
          {!!item.image && (
            <div className="grid gap-3 md:grid-cols-2">
              {ALTERNATIVE_PHOTOS.map(([field, slug, label]) => (
                <ImageField
                  key={field}
                  id={`${id}-b-${slug}`}
                  label={{ en: `Version B · ${label.en}`, bn: `সংস্করণ B · ${label.bn}` }}
                  value={alternative?.[field]}
                  siteUrl={siteUrl}
                  disabled={!canEdit}
                  onChange={(url) => setAlt(field, url)}
                />
              ))}
            </div>
          )}
          {canEdit && alternative && (
            <Button
              size="small"
              variant="secondary"
              type="button"
              className="self-start"
              onClick={() => set("alternative", undefined)}
            >
              {t({ en: "Remove version B", bn: "সংস্করণ B সরান" })}
            </Button>
          )}
        </fieldset>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        <ImageField
          id={`${id}-image`}
          label={{ en: "Photo", bn: "ছবি" }}
          value={item.image}
          siteUrl={siteUrl}
          disabled={!canEdit}
          // Artwork needs its photo: removing the photo switches it off.
          onChange={(url) =>
            onChange({ ...item, image: url, ...(url ? {} : { artwork: undefined }) })
          }
        />
        {list === "heroSlides" && (
          <ImageField
            id={`${id}-image-mobile`}
            label={{ en: "Phone photo (narrow crop, optional)", bn: "ফোনের ছবি (সরু, ঐচ্ছিক)" }}
            value={item.imageMobile}
            siteUrl={siteUrl}
            disabled={!canEdit}
            // A slide's artwork needs its phone image: removing it switches artwork off.
            onChange={(url) =>
              onChange({ ...item, imageMobile: url, ...(url ? {} : { artwork: undefined }) })
            }
          />
        )}
        {list !== "promoBanners" && (
          <>
            <ImageField
              id={`${id}-image-bn`}
              label={{
                en: "Bangla photo (for /bn, optional)",
                bn: "বাংলা ছবি (/bn-এর জন্য, ঐচ্ছিক)",
              }}
              value={item.imageBn}
              siteUrl={siteUrl}
              disabled={!canEdit}
              onChange={(url) => set("imageBn", url)}
            />
            {list === "heroSlides" && (
              <ImageField
                id={`${id}-image-mobile-bn`}
                label={{
                  en: "Bangla phone photo (optional)",
                  bn: "বাংলা ফোনের ছবি (ঐচ্ছিক)",
                }}
                value={item.imageMobileBn}
                siteUrl={siteUrl}
                disabled={!canEdit}
                onChange={(url) => set("imageMobileBn", url)}
              />
            )}
            <div className="flex flex-col gap-y-1 md:col-span-2">
              <div className="flex items-center gap-x-2">
                <Switch
                  className="shrink-0"
                  id={`${id}-artwork`}
                  checked={item.artwork === true}
                  disabled={!canEdit || !item.image || (list === "heroSlides" && !item.imageMobile)}
                  onCheckedChange={(v) => set("artwork", v ? true : undefined)}
                />
                <Label htmlFor={`${id}-artwork`} size="small">
                  {t({
                    en: "Artwork (text is in the image)",
                    bn: "আর্টওয়ার্ক (লেখা ছবির ভেতরেই আছে)",
                  })}
                </Label>
              </div>
              <Help
                en={
                  list === "heroSlides"
                    ? "The photo is shown as it is: no dark shade, no text or price on top. Sizes: 1600 × 800 px, phone photo 1080 × 608 px (both needed; a Bangla photo also needs its Bangla phone photo). The whole banner is the button. All slides, or none, can be artwork (switch the others off)."
                    : "The photo is shown as it is: no dark shade, no text on top. Size: 800 × 640 px. The whole banner is the button. Both side banners, or none, can be artwork (switch the others off)."
                }
                bn={
                  list === "heroSlides"
                    ? "ছবিটি যেমন আছে তেমনই দেখানো হবে: কালো শেড নেই, ওপরে লেখা বা দাম নেই। সাইজ: 1600 × 800 px, ফোনের ছবি 1080 × 608 px (দুটোই লাগবে; বাংলা ছবি দিলে বাংলা ফোনের ছবিও লাগবে)। পুরো ব্যানারটিই বাটন। সব স্লাইড আর্টওয়ার্ক হবে, নয়তো একটিও নয় (বাকিগুলো বন্ধ রাখুন)।"
                    : "ছবিটি যেমন আছে তেমনই দেখানো হবে: কালো শেড নেই, ওপরে লেখা নেই। সাইজ: 800 × 640 px। পুরো ব্যানারটিই বাটন। দুটি সাইড ব্যানারই আর্টওয়ার্ক হবে, নয়তো একটিও নয় (বাকিগুলো বন্ধ রাখুন)।"
                }
              />
            </div>
          </>
        )}
        {list === "promoBanners" && (
          <div className="flex flex-col gap-y-1">
            <Label size="small">{t({ en: "Colour", bn: "রং" })}</Label>
            <Select
              size="small"
              disabled={!canEdit}
              value={(item.tone as string | undefined) ?? "auto"}
              onValueChange={(v) => set("tone", v === "auto" ? undefined : v)}
            >
              <Select.Trigger aria-label={t({ en: "Colour", bn: "রং" })}>
                <Select.Value />
              </Select.Trigger>
              <Select.Content>
                <Select.Item value="auto">
                  {t({ en: "By position", bn: "অবস্থান অনুযায়ী" })}
                </Select.Item>
                {PROMO_TONES.map((tone) => (
                  <Select.Item key={tone} value={tone}>
                    {t(TONE_LABEL[tone])}
                  </Select.Item>
                ))}
              </Select.Content>
            </Select>
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-end gap-3">
        {(["startsAt", "endsAt"] as const).map((k) => (
          <div key={k} className="flex flex-col gap-y-1">
            <Label htmlFor={`${id}-${k}`} size="small">
              {k === "startsAt"
                ? t({ en: "Show from (optional)", bn: "কবে থেকে (ঐচ্ছিক)" })
                : t({ en: "Show until (optional)", bn: "কবে পর্যন্ত (ঐচ্ছিক)" })}
            </Label>
            <Input
              id={`${id}-${k}`}
              type="datetime-local"
              size="small"
              disabled={!canEdit}
              value={toLocal(item[k])}
              onChange={(e) => set(k, fromLocal(e.target.value))}
            />
          </div>
        ))}
        {canEdit && (
          <div className="ml-auto flex gap-x-1">
            <Button
              size="small"
              variant="secondary"
              type="button"
              disabled={index === 0}
              onClick={() => onMove(index - 1)}
            >
              {t({ en: "Move up", bn: "উপরে" })}
            </Button>
            <Button
              size="small"
              variant="secondary"
              type="button"
              disabled={index === count - 1}
              onClick={() => onMove(index + 1)}
            >
              {t({ en: "Move down", bn: "নিচে" })}
            </Button>
            <Button size="small" variant="danger" type="button" onClick={onRemove}>
              {t({ en: "Remove", bn: "সরান" })}
            </Button>
          </div>
        )}
      </div>
    </fieldset>
  );
}

const HomeBannersPage = () => {
  const { t } = useLang();
  const { can, isLoading } = usePermissions();
  const qc = useQueryClient();
  // As the menu (lib/rbac/menu.ts): the defaults this screen loads need content.view, so a role
  // with only settings.view would get a screen that cannot load (issue 853).
  const canView = can("content.view");
  const canEdit = can("content.publish") || can("settings.edit");
  const [draft, setDraft] = useState<HomeBanners | null>(null);
  const stored = useQuery({
    queryKey: ["settings", "home_banners"],
    queryFn: () => apiGet<{ value: HomeBanners | null }>("/admin/settings/home_banners"),
    enabled: canView,
  });
  const defaults = useQuery({
    queryKey: ["home-banners-defaults"],
    queryFn: () => apiGet<Defaults>("/admin/home-banners/defaults"),
    enabled: canView,
  });
  const categories = useQuery({
    queryKey: ["home-banners-categories"],
    queryFn: () =>
      apiGet<{ product_categories: { handle: string }[] }>("/admin/product-categories", {
        fields: "handle",
        limit: 500,
      }),
    enabled: canView,
  });
  const save = useMutation({
    mutationFn: (value: HomeBanners) => apiPost("/admin/settings/home_banners", { value }),
    onSuccess: () => {
      toast.success(
        t({
          en: "Banners saved: on the shop within a minute. Start and end dates take effect within about 11 minutes of their time.",
          bn: "ব্যানার সেভ হয়েছে: এক মিনিটের মধ্যে শপে দেখাবে। শুরু ও শেষের তারিখ সেই সময়ের প্রায় 11 মিনিটের মধ্যে কার্যকর হয়।",
        }),
      );
      setDraft(null);
      void qc.invalidateQueries({ queryKey: ["settings", "home_banners"] });
    },
    // The server names the field it refused (a photo, a date, a missing title …).
    onError: (e) => toast.error(t(errorText(e))),
  });

  if (isLoading) return null;
  if (!canView) return <NoAccess />;
  const value: HomeBanners = draft ?? stored.data?.value ?? {};
  const cleaned = Object.fromEntries(
    Object.entries(value).map(([k, list]) => [k, (list as Item[]).map(clean)]),
  ) as HomeBanners;
  const check = homeBannersSchema.safeParse(cleaned);
  const handles = (categories.data?.product_categories ?? []).map((c) => c.handle).sort();
  const siteUrl = defaults.data?.site_url ?? null;
  const setList = (key: ListKey, list: Item[] | undefined) => {
    const next = { ...value } as Record<string, unknown>;
    if (list) next[key] = list;
    else delete next[key];
    setDraft(next as HomeBanners);
  };

  return (
    <Container className="divide-y p-0">
      <PageHeader
        title={{ en: "Home banners", bn: "হোম ব্যানার" }}
        help={{
          en: "Change the home page's slides and banners without a new release. Each banner links to a category; its photo and starting price come from there unless you upload a photo. A save shows on the shop within a minute; a banner's start or end date takes effect within about 11 minutes of that time (the shop refreshes its banners every 10 minutes). To name a delivery charge, write {{delivery.insideDhaka}} or {{delivery.outsideDhaka}}: the shop fills in the current charge, and leaves that sentence out when it has none.",
          bn: "নতুন রিলিজ ছাড়াই হোম পেজের স্লাইড ও ব্যানার বদলান। প্রতিটি ব্যানার একটি ক্যাটাগরিতে নিয়ে যায়; ছবি আপলোড না করলে ছবি ও শুরুর দাম সেখান থেকে আসে। সেভ করলে এক মিনিটের মধ্যে শপে দেখায়; ব্যানারের শুরু বা শেষের তারিখ সেই সময়ের প্রায় 11 মিনিটের মধ্যে কার্যকর হয় (শপ প্রতি 10 মিনিটে ব্যানার হালনাগাদ করে)। ডেলিভারি চার্জ লিখতে {{delivery.insideDhaka}} বা {{delivery.outsideDhaka}} লিখুন: শপ বর্তমান চার্জ বসিয়ে দেবে, চার্জ না থাকলে সেই বাক্যটি দেখাবে না।",
        }}
      />
      {(stored.isError || defaults.isError) && (
        <div className="px-6 py-4">
          <Text size="small" className="text-ui-fg-error" role="alert">
            {t(errorText(stored.error ?? defaults.error))}
          </Text>
        </div>
      )}
      {LISTS.map(({ key, title, help, shown }) => {
        const own = value[key] as Item[] | undefined;
        return (
          <section key={key} className="flex flex-col gap-y-3 px-6 py-4" aria-label={t(title)}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <Text weight="plus">{t(title)}</Text>
                <Text size="small" className="text-ui-fg-subtle">
                  {t(help)}
                </Text>
              </div>
              {canEdit && (
                <div className="flex gap-x-2">
                  {own ? (
                    <Button
                      size="small"
                      variant="secondary"
                      type="button"
                      onClick={() => setList(key, undefined)}
                    >
                      {t({ en: "Use the built-in banners", bn: "নির্ধারিত ব্যানার ব্যবহার করুন" })}
                    </Button>
                  ) : (
                    <Button
                      size="small"
                      variant="secondary"
                      type="button"
                      disabled={!defaults.data}
                      onClick={() => setList(key, structuredClone(defaults.data?.[key] ?? []))}
                    >
                      {t({ en: "Edit these banners", bn: "এই ব্যানারগুলো এডিট করুন" })}
                    </Button>
                  )}
                </div>
              )}
            </div>
            {!own ? (
              <>
                <Text size="small" className="text-ui-fg-subtle">
                  {t({
                    en: "Now showing the shop's built-in banners:",
                    bn: "এখন শপের নির্ধারিত ব্যানার দেখাচ্ছে:",
                  })}{" "}
                  {(defaults.data?.[key] ?? []).map((b) => b.title.en).join(" · ") || "—"}
                </Text>
              </>
            ) : (
              <>
                {own.map((item, i) => (
                  <ItemCard
                    key={i}
                    list={key}
                    index={i}
                    item={item}
                    count={own.length}
                    canEdit={canEdit}
                    siteUrl={siteUrl}
                    bangla={defaults.data?.bangla_site === true}
                    categories={handles}
                    onChange={(next) =>
                      setList(
                        key,
                        own.map((o, j) => (j === i ? next : o)),
                      )
                    }
                    onMove={(to) => {
                      const next = [...own];
                      const [moved] = next.splice(i, 1);
                      next.splice(to, 0, moved!);
                      setList(key, next);
                    }}
                    onRemove={() =>
                      setList(
                        key,
                        own.filter((_, j) => j !== i),
                      )
                    }
                  />
                ))}
                {own.length > shown && (
                  <Text size="small" className="text-ui-fg-subtle">
                    {t({
                      en: `Only the first ${shown} that are switched on and in their dates are shown.`,
                      bn: `চালু ও তারিখের মধ্যে থাকা প্রথম ${shown}টিই দেখায়।`,
                    })}
                  </Text>
                )}
                {canEdit && own.length < STORED_MAX && (
                  <Button
                    size="small"
                    variant="secondary"
                    type="button"
                    className="self-start"
                    onClick={() =>
                      setList(key, [
                        ...own,
                        {
                          category: "",
                          title: { en: "" },
                          cta: { en: "" },
                          ...(key === "heroSlides" ? { tab: { en: "" } } : {}),
                        },
                      ])
                    }
                  >
                    {t({ en: "Add a banner", bn: "ব্যানার যোগ করুন" })}
                  </Button>
                )}
              </>
            )}
          </section>
        );
      })}
      {canEdit && (
        <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-2 px-6 py-4">
          {draft && !check.success && (
            <Text size="small" className="text-ui-fg-error" role="alert">
              {t({
                en: `Not saved yet: ${check.error.issues[0]?.path.join(".")}: ${check.error.issues[0]?.message}`,
                bn: `এখনো সেভ হয়নি: ${check.error.issues[0]?.path.join(".")}: ${check.error.issues[0]?.message}`,
              })}
            </Text>
          )}
          <Button
            size="small"
            variant="secondary"
            type="button"
            disabled={!draft || save.isPending}
            onClick={() => setDraft(null)}
          >
            {t({ en: "Cancel", bn: "বাতিল" })}
          </Button>
          <Button
            size="small"
            type="button"
            disabled={!draft || !check.success || save.isPending}
            onClick={() => check.success && save.mutate(check.data)}
          >
            {t({ en: "Save", bn: "সেভ করুন" })}
          </Button>
        </div>
      )}
    </Container>
  );
};

export const config = defineRouteConfig({ label: "Home banners", icon: PhotoSolid });

export default HomeBannersPage;
