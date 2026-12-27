import { defineRouteConfig } from "@medusajs/admin-sdk";
import { Megaphone } from "@medusajs/icons";
import {
  Badge,
  Button,
  Container,
  Input,
  Label,
  Switch,
  Text,
  Textarea,
  toast,
} from "@medusajs/ui";
import {
  CAMPAIGNS_MAX,
  campaignPagesSchema,
  campaignState,
  fromDhakaLocal,
  PRODUCTS_MAX,
  toDhakaLocal,
  type CampaignPages,
} from "@technova/clients/campaign-pages";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Help, NoAccess, PageHeader } from "../../components/notices";
import { useLang, type Text as Pair } from "../../lib/i18n";
import { usePermissions } from "../../lib/permissions";
import { apiGet, apiPost, errorText, sdk } from "../../lib/sdk";

// Campaign pages (issues 242-244): `/campaign/{slug}` landing pages for a season, with real
// products at their real prices, and the offers hub `/offers` that lists the live ones. Saved as
// the `campaign_pages` setting through the audited settings route (read `content.view` or
// `settings.view`, save `content.publish` or `settings.edit`), like Home banners; the server
// checks the handles and the photos. Dates are Dhaka time.

type L10n = { en?: string; bn?: string };
type Item = {
  slug: string;
  enabled?: boolean;
  title: L10n;
  intro?: L10n;
  terms?: L10n;
  startsAt: string;
  endsAt: string;
  image?: string;
  imageMobile?: string;
  category?: string;
  products: string[];
};

const MAX_UPLOAD = 2 * 1024 * 1024;
const ACCEPT = "image/webp,image/avif,image/jpeg,image/png";

const STATE_LABEL: Record<"upcoming" | "live" | "ended", [Pair, "blue" | "green" | "grey"]> = {
  upcoming: [{ en: "Upcoming (hidden from search)", bn: "আসন্ন (সার্চে লুকানো)" }, "blue"],
  live: [{ en: "Live", bn: "চলছে" }, "green"],
  ended: [{ en: "Ended (page stays, says so)", bn: "শেষ (পেজ থাকে, তা জানায়)" }, "grey"],
};

/** Drops empty optional texts and languages, so the server sees only what staff wrote. */
function clean(item: Item): Item {
  const text = (t: L10n | undefined) => {
    const en = t?.en?.trim();
    const bn = t?.bn?.trim();
    return en || bn ? { ...(en ? { en } : {}), ...(bn ? { bn } : {}) } : undefined;
  };
  const out: Item = {
    ...item,
    title: { en: item.title.en ?? "", bn: item.title.bn ?? "" },
    intro: text(item.intro),
    terms: text(item.terms),
    category: item.category?.trim() || undefined,
    products: item.products.map((h) => h.trim()).filter(Boolean),
  };
  for (const k of Object.keys(out) as (keyof Item)[]) if (out[k] === undefined) delete out[k];
  return out;
}

function PhotoField({
  id,
  label,
  value,
  disabled,
  onChange,
}: {
  id: string;
  label: Pair;
  value: string | undefined;
  disabled: boolean;
  onChange: (url: string | undefined) => void;
}) {
  const { t } = useLang();
  const upload = useMutation({
    mutationFn: (file: File) => sdk.admin.upload.create({ files: [file] }),
    onSuccess: ({ files }) => onChange(files[0]?.url),
    onError: (e) => toast.error(t(errorText(e))),
  });
  return (
    <div className="flex flex-col gap-y-1">
      <Label htmlFor={id} size="small">
        {t(label)}
      </Label>
      {value?.startsWith("https://") && (
        <img src={value} alt="" className="h-20 w-auto max-w-full rounded object-contain" />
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
        {value && !disabled && (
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
    </div>
  );
}

function CampaignCard({
  index,
  item,
  canEdit,
  siteUrl,
  categories,
  onChange,
  onRemove,
}: {
  index: number;
  item: Item;
  canEdit: boolean;
  siteUrl: string | null;
  categories: string[];
  onChange: (item: Item) => void;
  onRemove: () => void;
}) {
  const { t } = useLang();
  const id = `campaign-${index}`;
  const set = <K extends keyof Item>(k: K, v: Item[K]) => onChange({ ...item, [k]: v });
  const on = item.enabled !== false;
  const state = item.startsAt && item.endsAt ? campaignState(item, Date.now()) : null;
  const pairs: ["title" | "intro" | "terms", Pair, boolean, number][] = [
    ["title", { en: "Title", bn: "শিরোনাম" }, true, 120],
    ["intro", { en: "Intro (optional)", bn: "ভূমিকা (ঐচ্ছিক)" }, false, 400],
    ["terms", { en: "Terms (optional)", bn: "শর্তাবলি (ঐচ্ছিক)" }, false, 1500],
  ];
  return (
    <fieldset className="border-ui-border-base flex flex-col gap-y-3 rounded-lg border p-4">
      <legend className="flex flex-wrap items-center gap-2 px-1">
        <Text weight="plus" size="small">
          {index + 1}. {item.title.en || t({ en: "New campaign", bn: "নতুন ক্যাম্পেইন" })}
        </Text>
        {!on ? (
          <Badge size="2xsmall" color="grey">
            {t({ en: "Off (draft)", bn: "বন্ধ (খসড়া)" })}
          </Badge>
        ) : state ? (
          <Badge size="2xsmall" color={STATE_LABEL[state][1]}>
            {t(STATE_LABEL[state][0])}
          </Badge>
        ) : null}
        {on && siteUrl && item.slug && (
          <a
            href={`${siteUrl}/campaign/${item.slug}`}
            target="_blank"
            rel="noreferrer"
            className="text-ui-fg-interactive text-xs underline"
          >
            {t({ en: "Open the page", bn: "পেজ খুলুন" })}
          </a>
        )}
      </legend>
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex min-w-56 flex-col gap-y-1">
          <Label htmlFor={`${id}-slug`} size="small">
            {t({ en: "Address: /campaign/…", bn: "ঠিকানা: /campaign/…" })} *
          </Label>
          <Input
            id={`${id}-slug`}
            size="small"
            placeholder="eid-ul-fitr-2027"
            maxLength={80}
            disabled={!canEdit}
            value={item.slug}
            onChange={(e) => set("slug", e.target.value.trim().toLowerCase())}
          />
        </div>
        {(["startsAt", "endsAt"] as const).map((k) => (
          <div key={k} className="flex flex-col gap-y-1">
            <Label htmlFor={`${id}-${k}`} size="small">
              {k === "startsAt"
                ? t({ en: "Starts (Dhaka time)", bn: "শুরু (ঢাকার সময়)" })
                : t({ en: "Ends (Dhaka time)", bn: "শেষ (ঢাকার সময়)" })}{" "}
              *
            </Label>
            <Input
              id={`${id}-${k}`}
              type="datetime-local"
              size="small"
              disabled={!canEdit}
              value={toDhakaLocal(item[k])}
              onChange={(e) => set(k, fromDhakaLocal(e.target.value) ?? "")}
            />
          </div>
        ))}
        <div className="flex items-center gap-x-2">
          <Switch
            className="shrink-0"
            id={`${id}-enabled`}
            checked={on}
            disabled={!canEdit}
            onCheckedChange={(v) => set("enabled", v)}
          />
          <Label htmlFor={`${id}-enabled`} size="small">
            {t({ en: "Published", bn: "প্রকাশিত" })}
          </Label>
        </div>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {pairs.flatMap(([field, label, required, max]) =>
          (["en", "bn"] as const).map((lang) => {
            const value = (item[field] as L10n | undefined) ?? {};
            const props = {
              id: `${id}-${field}-${lang}`,
              lang,
              maxLength: max,
              disabled: !canEdit,
              value: value[lang] ?? "",
              onChange: (e: { target: { value: string } }) =>
                set(field, { ...value, [lang]: e.target.value }),
            };
            return (
              <div key={`${field}-${lang}`} className="flex flex-col gap-y-1">
                <Label htmlFor={props.id} size="small">
                  {t(label)} · {lang === "en" ? "English" : "বাংলা"}
                  {required ? " *" : ""}
                </Label>
                {field === "title" ? (
                  <Input size="small" {...props} />
                ) : (
                  <Textarea rows={3} {...props} />
                )}
              </div>
            );
          }),
        )}
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="flex flex-col gap-y-1">
          <Label htmlFor={`${id}-category`} size="small">
            {t({ en: "Category (handle)", bn: "ক্যাটাগরি (হ্যান্ডেল)" })}
          </Label>
          <Input
            id={`${id}-category`}
            size="small"
            list={`${id}-categories`}
            disabled={!canEdit}
            value={item.category ?? ""}
            onChange={(e) => set("category", e.target.value.trim())}
          />
          <datalist id={`${id}-categories`}>
            {categories.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
          <Help
            en="Every product of this category and its sub-categories is shown (up to 48, in stock first)."
            bn="এই ক্যাটাগরি ও এর সাব-ক্যাটাগরির সব পণ্য দেখায় (সর্বোচ্চ 48টি, স্টকে থাকাগুলো আগে)।"
          />
        </div>
        <div className="flex flex-col gap-y-1">
          <Label htmlFor={`${id}-products`} size="small">
            {t({ en: "Products (handles, one per line)", bn: "পণ্য (হ্যান্ডেল, প্রতি লাইনে একটি)" })}
          </Label>
          <Textarea
            id={`${id}-products`}
            rows={4}
            disabled={!canEdit}
            value={item.products.join("\n")}
            onChange={(e) => set("products", e.target.value.split(/[\n,]/))}
          />
          <Help
            en={`Shown first, in this order (up to ${PRODUCTS_MAX}). The handle is the last part of the product's address on the shop. Pick a category, products, or both.`}
            bn={`এই ক্রমে আগে দেখায় (সর্বোচ্চ ${PRODUCTS_MAX}টি)। হ্যান্ডেল হলো শপে পণ্যের ঠিকানার শেষ অংশ। ক্যাটাগরি, পণ্য বা দুটোই দিন।`}
          />
        </div>
        <PhotoField
          id={`${id}-image`}
          label={{
            en: "Hero photo (optional, 1600 × 800 px)",
            bn: "হিরো ছবি (ঐচ্ছিক, 1600 × 800 px)",
          }}
          value={item.image}
          disabled={!canEdit}
          onChange={(url) => set("image", url)}
        />
        <PhotoField
          id={`${id}-image-mobile`}
          label={{
            en: "Phone photo (optional, 1080 × 608 px)",
            bn: "ফোনের ছবি (ঐচ্ছিক, 1080 × 608 px)",
          }}
          value={item.imageMobile}
          disabled={!canEdit}
          onChange={(url) => set("imageMobile", url)}
        />
      </div>
      {canEdit && (
        <div className="flex justify-end">
          <Button size="small" variant="danger" type="button" onClick={onRemove}>
            {t({ en: "Remove", bn: "সরান" })}
          </Button>
        </div>
      )}
    </fieldset>
  );
}

const CampaignPagesPage = () => {
  const { t } = useLang();
  const { can, isLoading } = usePermissions();
  const qc = useQueryClient();
  const canView = can("content.view") || can("settings.view");
  const canEdit = can("content.publish") || can("settings.edit");
  const [draft, setDraft] = useState<Item[] | null>(null);
  const stored = useQuery({
    queryKey: ["settings", "campaign_pages"],
    queryFn: () =>
      apiGet<{ value: { campaigns?: Item[] } | null }>("/admin/settings/campaign_pages"),
    enabled: canView,
  });
  // The shop's address, for the "Open the page" links (the Home banners defaults carry it).
  const site = useQuery({
    queryKey: ["home-banners-defaults"],
    queryFn: () => apiGet<{ site_url: string | null }>("/admin/home-banners/defaults"),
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
    mutationFn: (value: CampaignPages) => apiPost("/admin/settings/campaign_pages", { value }),
    onSuccess: () => {
      toast.success(
        t({
          en: "Campaigns saved: on the shop within a minute. A start or end takes effect within about 10 minutes of its time.",
          bn: "ক্যাম্পেইন সেভ হয়েছে: এক মিনিটের মধ্যে শপে দেখাবে। শুরু বা শেষ সেই সময়ের প্রায় 10 মিনিটের মধ্যে কার্যকর হয়।",
        }),
      );
      setDraft(null);
      void qc.invalidateQueries({ queryKey: ["settings", "campaign_pages"] });
    },
    // The server names the field it refused (a handle, a photo, a date …).
    onError: (e) => toast.error(t(errorText(e))),
  });

  if (isLoading) return null;
  if (!canView) return <NoAccess />;
  const list: Item[] = draft ?? stored.data?.value?.campaigns ?? [];
  const check = campaignPagesSchema.safeParse({ campaigns: list.map(clean) });
  const handles = (categories.data?.product_categories ?? []).map((c) => c.handle).sort();

  return (
    <Container className="divide-y p-0">
      <PageHeader
        title={{ en: "Campaign pages", bn: "ক্যাম্পেইন পেজ" }}
        help={{
          en: 'Landing pages for a season or event at /campaign/<address>, e.g. for a home banner to link to. Each shows its products at their real prices: a sale price appears only where a price list really lowers it. Write only true offers. Live campaigns are listed on /offers. Before its start a page is hidden from search; after its end it stays up with an "ended, see current deals" notice, so keep its address for next year.',
          bn: 'কোনো মৌসুম বা উপলক্ষের ল্যান্ডিং পেজ, /campaign/<ঠিকানা>-এ, যেমন হোম ব্যানারের লিংকের জন্য। প্রতিটি পেজে পণ্যগুলো আসল দামে দেখায়: প্রাইস লিস্টে সত্যিই কমানো থাকলেই কেবল ছাড়ের দাম দেখায়। শুধু সত্যিকারের অফার লিখুন। চলতি ক্যাম্পেইন /offers-এ দেখায়। শুরুর আগে পেজটি সার্চে লুকানো থাকে; শেষ হলে "শেষ, চলতি ডিল দেখুন" বার্তাসহ থেকে যায়, তাই পরের বছরের জন্য ঠিকানাটি রাখুন।',
        }}
      />
      {stored.isError && (
        <div className="px-6 py-4">
          <Text size="small" className="text-ui-fg-error" role="alert">
            {t(errorText(stored.error))}
          </Text>
        </div>
      )}
      <section className="flex flex-col gap-y-3 px-6 py-4">
        {!list.length && (
          <Text size="small" className="text-ui-fg-subtle">
            {t({ en: "No campaign pages yet.", bn: "এখনো কোনো ক্যাম্পেইন পেজ নেই।" })}
          </Text>
        )}
        {list.map((item, i) => (
          <CampaignCard
            key={i}
            index={i}
            item={item}
            canEdit={canEdit}
            siteUrl={site.data?.site_url ?? null}
            categories={handles}
            onChange={(next) => setDraft(list.map((o, j) => (j === i ? next : o)))}
            onRemove={() => setDraft(list.filter((_, j) => j !== i))}
          />
        ))}
        {canEdit && list.length < CAMPAIGNS_MAX && (
          <Button
            size="small"
            variant="secondary"
            type="button"
            className="self-start"
            onClick={() =>
              setDraft([
                ...list,
                {
                  slug: "",
                  // A new campaign starts as a draft: it is published on purpose.
                  enabled: false,
                  title: { en: "", bn: "" },
                  startsAt: "",
                  endsAt: "",
                  products: [],
                },
              ])
            }
          >
            {t({ en: "Add a campaign", bn: "ক্যাম্পেইন যোগ করুন" })}
          </Button>
        )}
      </section>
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

export const config = defineRouteConfig({ label: "Campaign pages", icon: Megaphone });

export default CampaignPagesPage;
