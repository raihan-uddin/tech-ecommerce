import { defineRouteConfig } from "@medusajs/admin-sdk";
import { Adjustments } from "@medusajs/icons";
import {
  Badge,
  Button,
  Container,
  Input,
  Label,
  RadioGroup,
  Select,
  Switch,
  Table,
  Tabs,
  Text,
  toast,
} from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import {
  DEFAULT_BUILDER_SETTINGS,
  type BuilderSettings,
  type Place,
} from "@technova/clients/builder";
import { gbPerDay } from "@technova/clients/builder-engine";
import {
  builderSettingsSchema,
  MAX_BANDS,
  sortedResolutions,
  type SiteSurvey,
} from "@technova/clients/builder-settings";
import { BuilderInsights } from "../../components/builder-insights";
import {
  installationText,
  PLACE_LABELS,
  runTest,
  TestBuildDrawer,
} from "../../components/builder-test";
import { Help, NoAccess, PageHeader, SearchInput } from "../../components/notices";
import { ScrollTable } from "../../components/scroll-table";
import { useLang, type Text as Pair } from "../../lib/i18n";
import { formatTaka } from "../../lib/money";
import { usePermissions } from "../../lib/permissions";
import { apiGet, apiPost, errorText } from "../../lib/sdk";

/**
 * Builder rules (issue 566, Figma B15): the numbers and products the Package Builder works with,
 * in tabs (CCTV, Installation prices), a Guards panel and "Test a build". Saved as the `builder`
 * setting through the audited settings route (`builder.edit`), checked there with the same schema
 * as here; a save applies to new builds. Security, Network and PC builders do not exist yet, so
 * they have no tabs; staff-defined ready-made packages have no data yet either.
 * The screen is always open, so a shop can set it up before the customer builder is switched on.
 */

/** Sample packages for the installation preview (B15): Quick quotes, as the shop prices them. */
const SAMPLES: { place: Place; indoor: number; outdoor: number }[] = [
  { place: "home", indoor: 2, outdoor: 2 },
  { place: "shop", indoor: 6, outdoor: 2 },
  { place: "office", indoor: 12, outdoor: 4 },
];

/** Rules the engine always keeps (spec §2): shown on the screen, not settings. */
const FIXED_RECORDER_RULES: Pair[] = [
  {
    en: "HD analog cameras → XVR / DVR only",
    bn: "HD অ্যানালগ ক্যামেরা → শুধু XVR / DVR",
  },
  {
    en: "IP cameras → NVR only (a hybrid XVR when both kinds are mixed)",
    bn: "IP ক্যামেরা → শুধু NVR (দুই ধরনের মিশ্রণে হাইব্রিড XVR)",
  },
  {
    en: "Only offer recorders that are in stock",
    bn: "শুধু স্টকে থাকা রেকর্ডার দেখান",
  },
];

type Variant = { id: string; title: string; product_title: string; sku: string | null };
type AccessoryKey = keyof BuilderSettings["accessories"];

const PLACES: { place: Place; label: Pair }[] = [
  { place: "home", label: { en: "Home", bn: "বাসা" } },
  { place: "shop", label: { en: "Shop", bn: "দোকান" } },
  { place: "office", label: { en: "Office", bn: "অফিস" } },
  { place: "factory", label: { en: "Factory", bn: "কারখানা" } },
  { place: "warehouse", label: { en: "Warehouse", bn: "গুদাম" } },
  { place: "other", label: { en: "Other", bn: "অন্যান্য" } },
];

const ACCESSORIES: { key: AccessoryKey; label: Pair; help: Pair }[] = [
  {
    key: "balun",
    label: { en: "Video balun", bn: "ভিডিও বেলুন" },
    help: {
      en: "Added for analog cameras that use network cable (Cat6).",
      bn: "নেটওয়ার্ক ক্যাবল (Cat6) ব্যবহারকারী অ্যানালগ ক্যামেরার জন্য যোগ হয়।",
    },
  },
  {
    key: "power_adapter_12v",
    label: { en: "12 V power adapter", bn: "12 ভোল্ট পাওয়ার অ্যাডাপ্টার" },
    help: {
      en: "One per camera that is not powered over the network cable.",
      bn: "নেটওয়ার্ক ক্যাবলে পাওয়ার না পাওয়া প্রতিটি ক্যামেরার জন্য একটি।",
    },
  },
  {
    key: "cat6_per_m",
    label: { en: "Cat6 cable, per metre", bn: "Cat6 ক্যাবল, প্রতি মিটার" },
    help: {
      en: "Pick the product sold per metre; its price is used per metre.",
      bn: "যে পণ্য মিটার হিসেবে বিক্রি হয় সেটি বাছুন; দাম প্রতি মিটারে ধরা হয়।",
    },
  },
  {
    key: "coax_per_m",
    label: { en: "Coaxial cable, per metre", bn: "কোঅ্যাক্সিয়াল ক্যাবল, প্রতি মিটার" },
    help: {
      en: "For analog cameras over coax.",
      bn: "কোঅ্যাক্সের মাধ্যমে চলা অ্যানালগ ক্যামেরার জন্য।",
    },
  },
  {
    key: "conduit_per_m",
    label: { en: "Conduit pipe, per metre", bn: "কনডুইট পাইপ, প্রতি মিটার" },
    help: {
      en: "Used when the customer asks for conduit; priced per metre from this product.",
      bn: "গ্রাহক কনডুইট চাইলে ব্যবহার হয়; এই পণ্যের দাম প্রতি মিটারে ধরা হয়।",
    },
  },
  {
    key: "rack",
    label: { en: "Server rack (optional add-on)", bn: "সার্ভার র‍্যাক (ঐচ্ছিক)" },
    help: {
      en: "Offered on step 6 only when chosen here; added only when the customer ticks it.",
      bn: "এখানে বাছলেই ধাপ 6-এ দেখানো হয়; গ্রাহক টিক দিলে তবেই যোগ হয়।",
    },
  },
  {
    key: "monitor",
    label: { en: "Monitor (optional add-on)", bn: "মনিটর (ঐচ্ছিক)" },
    help: {
      en: "Offered on step 6 only when chosen here; added only when the customer ticks it.",
      bn: "এখানে বাছলেই ধাপ 6-এ দেখানো হয়; গ্রাহক টিক দিলে তবেই যোগ হয়।",
    },
  },
];

const num = (v: string) => (v.trim() === "" ? Number.NaN : Number(v));
const show = (n: number) => (Number.isFinite(n) ? String(n) : "");

function NumberField({
  id,
  label,
  help,
  value,
  onChange,
  disabled,
  step,
  className,
}: {
  id: string;
  label: Pair;
  help?: Pair;
  value: number;
  onChange: (n: number) => void;
  disabled: boolean;
  step?: number;
  className?: string;
}) {
  const { t } = useLang();
  return (
    <div className={`flex min-w-40 flex-col gap-y-1 ${className ?? ""}`}>
      <Label htmlFor={id} size="small">
        {t(label)}
      </Label>
      <Input
        id={id}
        type="number"
        size="small"
        inputMode="decimal"
        step={step ?? 1}
        min={0}
        disabled={disabled}
        value={show(value)}
        onChange={(e) => onChange(num(e.target.value))}
      />
      {help && <Help {...help} />}
    </div>
  );
}

function Section({
  title,
  help,
  children,
}: {
  title: Pair;
  help: Pair;
  children: React.ReactNode;
}) {
  const { t } = useLang();
  return (
    <section className="flex flex-col gap-y-3 px-6 py-4" aria-label={t(title)}>
      <div>
        <Text weight="plus">{t(title)}</Text>
        <Help {...help} />
      </div>
      {children}
    </section>
  );
}

/** Searches the catalogue by name or SKU and picks one variant (or none). */
function VariantPicker({
  id,
  label,
  help,
  value,
  name,
  disabled,
  onPick,
}: {
  id: string;
  label: Pair;
  help: Pair;
  value: string | null;
  name: string | undefined;
  disabled: boolean;
  onPick: (variant: Variant | null) => void;
}) {
  const { t } = useLang();
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim()), 300);
    return () => clearTimeout(timer);
  }, [text]);
  const found = useQuery({
    queryKey: ["builder-variants", q],
    queryFn: () => apiGet<{ variants: Variant[] }>("/admin/builder/variants", { q }),
    enabled: q.length >= 2 && !disabled,
  });
  return (
    <div className="flex flex-col gap-y-1">
      <Label htmlFor={id} size="small">
        {t(label)}
      </Label>
      <div className="flex flex-wrap items-center gap-2">
        {value ? (
          <Badge size="small" color="green">
            {name ?? value}
          </Badge>
        ) : (
          <Badge size="small" color="orange">
            {t({ en: "Not set", bn: "ঠিক করা নেই" })}
          </Badge>
        )}
        {value && !disabled && (
          <Button size="small" variant="transparent" type="button" onClick={() => onPick(null)}>
            {t({ en: "Clear", bn: "সরান" })}
          </Button>
        )}
      </div>
      {!disabled && (
        <SearchInput
          id={id}
          size="small"
          placeholder={t({ en: "Search a product by name or SKU", bn: "নাম বা SKU দিয়ে পণ্য খুঁজুন" })}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      )}
      {found.data && q.length >= 2 && (
        <ul className="border-ui-border-base max-h-48 overflow-auto rounded border">
          {found.data.variants.length === 0 && (
            <li className="px-3 py-2">
              <Help en="No product found." bn="কোনো পণ্য পাওয়া যায়নি।" />
            </li>
          )}
          {found.data.variants.map((v) => (
            <li key={v.id}>
              <button
                type="button"
                className="hover:bg-ui-bg-base-hover w-full px-3 py-1.5 text-left text-sm"
                onClick={() => {
                  onPick(v);
                  setText("");
                  setQ("");
                }}
              >
                {v.product_title}
                {v.title && v.title !== "Default" && v.title !== v.product_title
                  ? ` · ${v.title}`
                  : ""}
                {v.sku ? ` (${v.sku})` : ""}
              </button>
            </li>
          ))}
        </ul>
      )}
      {found.isError && (
        <Text size="small" className="text-ui-fg-error" role="alert">
          {t(errorText(found.error))}
        </Text>
      )}
      <Help {...help} />
    </div>
  );
}

const BuilderRulesPage = () => {
  const { t } = useLang();
  const { can, canAny, isLoading } = usePermissions();
  const qc = useQueryClient();
  // Reading: the store settings readers or whoever changes the rules; saving: builder.edit.
  const canView = canAny("settings.view", "builder.edit");
  const canEdit = can("builder.edit");
  const [testing, setTesting] = useState(false);
  const [draft, setDraft] = useState<(BuilderSettings & { site_survey?: SiteSurvey }) | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});

  const stored = useQuery({
    queryKey: ["settings", "builder"],
    queryFn: () => apiGet<{ value: BuilderSettings | null }>("/admin/settings/builder"),
    enabled: canView,
  });
  const status = useQuery({
    queryKey: ["builder-status"],
    queryFn: () =>
      apiGet<{ customer_builder: boolean; installation_pricing: "bands" | "phone" }>(
        "/admin/builder/status",
      ),
    enabled: canView,
  });
  // A saved value from before "Installation pricing" has none: the shop's preset applies.
  const preset = status.data?.installation_pricing ?? "bands";
  const base: BuilderSettings & { site_survey?: SiteSurvey } =
    draft ?? stored.data?.value ?? DEFAULT_BUILDER_SETTINGS;
  // Until the shop's preset has loaded, a value that has no installation pricing of its own would
  // be saved as "bands": wait for it.
  const presetPending =
    !status.isSuccess &&
    (stored.data?.value === null || stored.data?.value?.installation?.pricing === undefined);
  const value = {
    ...base,
    installation: {
      ...base.installation,
      pricing: stored.data?.value || draft ? (base.installation.pricing ?? preset) : preset,
    },
  };
  const savedIds = Object.values(value.accessories).filter((v): v is string => !!v);
  const saved = useQuery({
    queryKey: ["builder-variants", "ids", savedIds.join(",")],
    queryFn: () =>
      apiGet<{ variants: Variant[] }>("/admin/builder/variants", { ids: savedIds.join(",") }),
    enabled: canView && canEdit && savedIds.length > 0,
  });
  const nameOf = (id: string | null) => {
    if (!id) return undefined;
    if (names[id]) return names[id];
    const v = saved.data?.variants.find((x) => x.id === id);
    return v ? label(v) : undefined;
  };

  const save = useMutation({
    mutationFn: (v: BuilderSettings) => apiPost("/admin/settings/builder", { value: v }),
    onSuccess: () => {
      toast.success(
        t({
          en: "Builder rules saved. They apply to new builds.",
          bn: "বিল্ডারের নিয়ম সেভ হয়েছে। নতুন বিল্ডে কার্যকর হবে।",
        }),
      );
      setDraft(null);
      void qc.invalidateQueries({ queryKey: ["settings", "builder"] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });

  // The margin guard's minimum (Settings → Business & legal → Pricing), for the Guards panel.
  const marginSetting = useQuery({
    queryKey: ["settings", "pricing"],
    queryFn: () => apiGet<{ value: { min_margin_pct?: number } | null }>("/admin/settings/pricing"),
    enabled: can("settings.view"),
  });

  const check = builderSettingsSchema.safeParse(value);
  // Installation preview: the sample packages priced by the engine with the rules on the screen,
  // asked again a moment after the last change.
  const [previewOf, setPreviewOf] = useState<string | null>(null);
  const valueKey = check.success ? JSON.stringify(check.data) : null;
  useEffect(() => {
    const timer = setTimeout(() => setPreviewOf(valueKey), 600);
    return () => clearTimeout(timer);
  }, [valueKey]);
  const preview = useQuery({
    queryKey: ["builder-preview", previewOf],
    queryFn: () => runTest({ settings: JSON.parse(previewOf!) as BuilderSettings, quick: SAMPLES }),
    enabled: canView && !!previewOf && !presetPending,
    staleTime: 30_000,
  });

  if (isLoading) return null;
  if (!canView) return <NoAccess />;

  const set = (patch: Partial<BuilderSettings & { site_survey: SiteSurvey }>) =>
    setDraft({ ...value, ...patch });
  const first = check.success ? null : check.error.issues[0];
  const minMargin = marginSetting.data?.value?.min_margin_pct ?? 0;
  const resolutions = sortedResolutions(value.bitrate_mbps);
  const survey: SiteSurvey = value.site_survey ?? { mode: "off" };
  const pricing = value.installation.pricing;
  const byPhone = pricing === "phone";
  const bands = value.installation.bands;
  const setBands = (next: typeof bands) =>
    set({ installation: { ...value.installation, bands: next } });

  return (
    <Tabs defaultValue="cctv" className="flex flex-col gap-y-3">
      <Container className="divide-y p-0">
        <PageHeader
          title={{ en: "Builder rules", bn: "বিল্ডারের নিয়ম" }}
          help={{
            en: "Everything the CCTV Package Builder calculates comes from here: recording, power, cable and installation. A save applies to new builds at once; quotations already sent keep their prices. You can set this up before the customer builder is switched on.",
            bn: "CCTV প্যাকেজ বিল্ডারের সব হিসাব এখান থেকে আসে: রেকর্ডিং, পাওয়ার, ক্যাবল ও ইনস্টলেশন। সেভ করলে সাথে সাথে নতুন বিল্ডে কার্যকর হয়; আগে পাঠানো কোটেশনের দাম বদলায় না। গ্রাহকের বিল্ডার চালুর আগেই এটি ঠিক করে রাখা যায়।",
          }}
          actions={
            <>
              <Button
                size="small"
                variant="secondary"
                type="button"
                onClick={() => setTesting(true)}
              >
                {t({ en: "Test a build", bn: "একটি বিল্ড পরীক্ষা করুন" })}
              </Button>
              {canEdit && (
                <>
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
                    disabled={
                      (!draft && stored.data?.value !== null) ||
                      !check.success ||
                      save.isPending ||
                      presetPending
                    }
                    onClick={() => check.success && save.mutate(check.data)}
                  >
                    {t({ en: "Save changes", bn: "পরিবর্তন সেভ করুন" })}
                  </Button>
                </>
              )}
            </>
          }
        />
        {canEdit && first && (
          <div className="px-6 py-3">
            <Text size="small" className="text-ui-fg-error" role="alert">
              {t({ en: "Not saved yet: ", bn: "এখনো সেভ হয়নি: " })}
              {first.path.join(".")}: {first.message}
            </Text>
          </div>
        )}
        {status.data && (
          <div className="px-6 py-3">
            <Badge size="small" color={status.data.customer_builder ? "green" : "grey"}>
              {status.data.customer_builder
                ? t({ en: "Customer builder: on", bn: "গ্রাহকের বিল্ডার: চালু" })
                : t({ en: "Customer builder: off", bn: "গ্রাহকের বিল্ডার: বন্ধ" })}
            </Badge>
            {!status.data.customer_builder && (
              <Help
                en="Customers cannot see the builder yet. These rules are saved and ready for when it is switched on."
                bn="গ্রাহকরা এখনো বিল্ডার দেখতে পায় না। চালু হলে কাজে লাগবে বলে এই নিয়মগুলো সেভ থাকবে।"
              />
            )}
          </div>
        )}
        {(stored.isError || status.isError) && (
          <div className="px-6 py-4">
            <Text size="small" className="text-ui-fg-error" role="alert">
              {t(errorText(stored.error ?? status.error))}
            </Text>
          </div>
        )}
        {stored.data && stored.data.value === null && (
          <div className="px-6 py-3">
            <Help
              en="Nothing saved yet: these are the starting values. Check them, then save."
              bn="এখনো কিছু সেভ করা হয়নি: এগুলো শুরুর মান। দেখে নিয়ে সেভ করুন।"
            />
          </div>
        )}
        <div className="px-6 py-3">
          <Tabs.List className="flex-wrap">
            <Tabs.Trigger value="cctv">CCTV</Tabs.Trigger>
            <Tabs.Trigger value="installation">
              {t({ en: "Installation prices", bn: "ইনস্টলেশনের দাম" })}
            </Tabs.Trigger>
          </Tabs.List>
        </div>
      </Container>

      <Tabs.Content value="cctv">
        <Container className="divide-y p-0">
          <Section
            title={{ en: "Recording storage", bn: "রেকর্ডিং স্টোরেজ" }}
            help={{
              en: "Bitrate per camera (H.265), used to turn “days of recording” into hard-disk size. The recording days shown to customers are estimates.",
              bn: "প্রতি ক্যামেরার বিটরেট (H.265), যা দিয়ে “কত দিনের রেকর্ডিং” থেকে হার্ডডিস্কের সাইজ হিসাব হয়। গ্রাহককে দেখানো রেকর্ডিং দিন একটি আনুমানিক হিসাব।",
            }}
          >
            <ScrollTable label={{ en: "Recording storage", bn: "রেকর্ডিং স্টোরেজ" }}>
              <Table.Header>
                <Table.Row>
                  <Table.HeaderCell>
                    {t({ en: "Resolution (H.265)", bn: "রেজোলিউশন (H.265)" })}
                  </Table.HeaderCell>
                  <Table.HeaderCell>
                    {t({ en: "Bitrate (Mbps)", bn: "বিটরেট (Mbps)" })}
                  </Table.HeaderCell>
                  <Table.HeaderCell>
                    {t({ en: "GB per day (24/7)", bn: "দিনে GB (24/7)" })}
                  </Table.HeaderCell>
                  <Table.HeaderCell>
                    <span className="sr-only">{t({ en: "Remove", bn: "সরান" })}</span>
                  </Table.HeaderCell>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {resolutions.map((mp) => {
                  const mbps = value.bitrate_mbps[mp]!;
                  return (
                    <Table.Row key={mp}>
                      <Table.Cell>
                        <Label htmlFor={`bitrate-${mp}`} size="small">
                          {t({ en: `${mp} MP camera`, bn: `${mp} MP ক্যামেরা` })}
                        </Label>
                      </Table.Cell>
                      <Table.Cell>
                        <Input
                          id={`bitrate-${mp}`}
                          type="number"
                          size="small"
                          inputMode="decimal"
                          step={0.5}
                          min={0}
                          className="w-28"
                          disabled={!canEdit}
                          value={show(mbps)}
                          onChange={(e) =>
                            set({
                              bitrate_mbps: { ...value.bitrate_mbps, [mp]: num(e.target.value) },
                            })
                          }
                        />
                      </Table.Cell>
                      <Table.Cell data-testid={`gb-day-${mp}`}>
                        {Number.isFinite(mbps) ? `→ ${Math.round(gbPerDay(mbps) * 10) / 10}` : "—"}
                      </Table.Cell>
                      <Table.Cell className="text-right">
                        {canEdit && resolutions.length > 1 && (
                          <Button
                            size="small"
                            variant="transparent"
                            type="button"
                            aria-label={t({ en: `Remove ${mp} MP`, bn: `${mp} MP সরান` })}
                            onClick={() => {
                              const next = { ...value.bitrate_mbps };
                              delete next[mp];
                              set({ bitrate_mbps: next });
                            }}
                          >
                            {t({ en: "Remove", bn: "সরান" })}
                          </Button>
                        )}
                      </Table.Cell>
                    </Table.Row>
                  );
                })}
              </Table.Body>
            </ScrollTable>
            {canEdit && (
              <AddResolution
                taken={resolutions}
                onAdd={(mp) => set({ bitrate_mbps: { ...value.bitrate_mbps, [mp]: 4 } })}
              />
            )}
            <div className="flex flex-wrap gap-3">
              <NumberField
                id="motion"
                label={{
                  en: "Motion recording lasts … times longer",
                  bn: "মোশন রেকর্ডিং যত গুণ বেশি চলে",
                }}
                help={{
                  en: "Recording only on motion lasts about this many times longer than 24/7.",
                  bn: "শুধু মোশনে রেকর্ড করলে 24/7 রেকর্ডিংয়ের চেয়ে প্রায় এত গুণ বেশি চলে।",
                }}
                value={value.motion_multiplier}
                step={0.5}
                disabled={!canEdit}
                onChange={(n) => set({ motion_multiplier: n })}
              />
              <NumberField
                id="target-days"
                label={{ en: "Days of recording wanted", bn: "কত দিনের রেকর্ডিং চাই" }}
                help={{
                  en: "The default the builder aims for.",
                  bn: "বিল্ডার ডিফল্ট হিসেবে এই লক্ষ্য ধরে।",
                }}
                value={value.target_days}
                disabled={!canEdit}
                onChange={(n) => set({ target_days: n })}
              />
            </div>
          </Section>

          <Section
            title={{ en: "Power over the network cable (PoE)", bn: "নেটওয়ার্ক ক্যাবলে পাওয়ার (PoE)" }}
            help={{
              en: "The PoE power reserved for IP cameras on a PoE recorder or switch.",
              bn: "PoE রেকর্ডার বা সুইচে IP ক্যামেরার জন্য রাখা PoE পাওয়ার।",
            }}
          >
            <div className="flex flex-wrap gap-3">
              <NumberField
                id="poe-watts"
                label={{ en: "Watts per camera", bn: "প্রতি ক্যামেরায় ওয়াট" }}
                value={value.poe_watts_per_camera}
                step={0.5}
                disabled={!canEdit}
                onChange={(n) => set({ poe_watts_per_camera: n })}
              />
              <NumberField
                id="poe-spare"
                label={{ en: "Spare on top (%)", bn: "অতিরিক্ত রাখা (%)" }}
                help={{
                  en: "Kept free so the switch is never at its limit.",
                  bn: "যাতে সুইচ কখনো সীমায় না পৌঁছায়।",
                }}
                value={value.poe_spare_percent}
                disabled={!canEdit}
                onChange={(n) => set({ poe_spare_percent: n })}
              />
            </div>
          </Section>

          <Section
            title={{ en: "Cable per camera", bn: "প্রতি ক্যামেরায় ক্যাবল" }}
            help={{
              en: "Metres of cable the builder assumes for each camera, by place. The customer can change it.",
              bn: "জায়গা অনুযায়ী প্রতি ক্যামেরায় বিল্ডার কত মিটার ক্যাবল ধরে। গ্রাহক বদলাতে পারেন।",
            }}
          >
            <div className="flex flex-wrap gap-3">
              {PLACES.map(({ place, label: l }) => (
                <NumberField
                  key={place}
                  id={`cable-${place}`}
                  label={{ en: `${l.en} (m)`, bn: `${l.bn} (মি.)` }}
                  value={value.cable_m[place]}
                  disabled={!canEdit}
                  onChange={(n) => set({ cable_m: { ...value.cable_m, [place]: n } })}
                />
              ))}
            </div>
            <Help
              en="Power: one 12 V adapter per HD analog camera (IP cameras take power over the network cable). The adapter product is chosen under Accessories."
              bn="পাওয়ার: প্রতিটি HD অ্যানালগ ক্যামেরায় একটি 12 ভোল্ট অ্যাডাপ্টার (IP ক্যামেরা নেটওয়ার্ক ক্যাবলে পাওয়ার পায়)। অ্যাডাপ্টার পণ্যটি অ্যাক্সেসরিজে বাছা হয়।"
            />
          </Section>

          <Section
            title={{ en: "Recorder matching", bn: "রেকর্ডার বাছাই" }}
            help={{
              en: "How the builder chooses a recorder for the cameras.",
              bn: "ক্যামেরার জন্য বিল্ডার কীভাবে রেকর্ডার বাছে।",
            }}
          >
            {FIXED_RECORDER_RULES.map((rule, i) => (
              <div key={i} className="flex items-center gap-x-2">
                <Switch id={`fixed-rule-${i}`} checked disabled />
                <Label htmlFor={`fixed-rule-${i}`} size="small">
                  {t(rule)}
                </Label>
                <Badge size="2xsmall" color="grey">
                  {t({ en: "Always on", bn: "সবসময় চালু" })}
                </Badge>
              </div>
            ))}
            {(
              [
                [
                  "suggest_next_channel_size",
                  { en: "Suggest the next channel size", bn: "পরের চ্যানেল সাইজ সাজেস্ট করুন" },
                  {
                    en: "When every channel is used (for example 4 cameras on a 4-channel recorder), offer the next size up.",
                    bn: "সব চ্যানেল ব্যবহার হয়ে গেলে (যেমন 4 চ্যানেলে 4 ক্যামেরা) পরের বড় সাইজ দেখান।",
                  },
                ],
                [
                  "prefer_same_brand",
                  { en: "Prefer the same brand", bn: "একই ব্র্যান্ডকে আগে রাখুন" },
                  {
                    en: "Choose a recorder of the cameras' brand when one fits.",
                    bn: "মিলে গেলে ক্যামেরার ব্র্যান্ডের রেকর্ডার বাছুন।",
                  },
                ],
              ] as const
            ).map(([key, label, help]) => (
              <div key={key} className="flex flex-col gap-y-1">
                <div className="flex items-center gap-x-2">
                  <Switch
                    id={key}
                    checked={value[key]}
                    disabled={!canEdit}
                    onCheckedChange={(v) => set({ [key]: v })}
                  />
                  <Label htmlFor={key} size="small">
                    {t(label)}
                  </Label>
                </div>
                <Help {...help} />
              </div>
            ))}
          </Section>

          <Section
            title={{ en: "Accessories the builder adds", bn: "বিল্ডার যে অ্যাক্সেসরিজ যোগ করে" }}
            help={{
              en: "Pick the product for each. If one is not set, the package shows a warning instead of adding it.",
              bn: "প্রতিটির জন্য পণ্য বাছুন। ঠিক করা না থাকলে প্যাকেজে সেটি যোগ না হয়ে সতর্কতা দেখায়।",
            }}
          >
            <div className="grid gap-4 md:grid-cols-2">
              {ACCESSORIES.map(({ key, label: l, help }) => (
                <VariantPicker
                  key={key}
                  id={`acc-${key}`}
                  label={l}
                  help={help}
                  value={value.accessories[key]}
                  name={nameOf(value.accessories[key])}
                  disabled={!canEdit}
                  onPick={(v) => {
                    if (v) setNames((n) => ({ ...n, [v.id]: label(v) }));
                    set({ accessories: { ...value.accessories, [key]: v?.id ?? null } });
                  }}
                />
              ))}
              <div className="flex flex-col gap-y-1">
                <Label htmlFor="balun-units" size="small">
                  {t({ en: "The balun product is sold as", bn: "বেলুন পণ্যটি বিক্রি হয়" })}
                </Label>
                <Select
                  size="small"
                  disabled={!canEdit}
                  value={String(value.balun_units_per_camera)}
                  onValueChange={(v) => set({ balun_units_per_camera: Number(v) })}
                >
                  <Select.Trigger id="balun-units">
                    <Select.Value />
                  </Select.Trigger>
                  <Select.Content>
                    <Select.Item value="2">
                      {t({ en: "One unit (2 per camera)", bn: "একটি করে (প্রতি ক্যামেরায় 2টি)" })}
                    </Select.Item>
                    <Select.Item value="1">
                      {t({ en: "A pair (1 per camera)", bn: "জোড়া (প্রতি ক্যামেরায় 1টি)" })}
                    </Select.Item>
                  </Select.Content>
                </Select>
                <Help
                  en="Each analog camera over Cat6 needs two baluns: one at the camera, one at the recorder."
                  bn="Cat6 ক্যাবলে প্রতিটি অ্যানালগ ক্যামেরায় দুটি বেলুন লাগে: একটি ক্যামেরায়, একটি রেকর্ডারে।"
                />
              </div>
            </div>
          </Section>
        </Container>
      </Tabs.Content>

      <Tabs.Content value="installation">
        <Container className="divide-y p-0">
          <Section
            title={{ en: "Installation prices", bn: "ইনস্টলেশনের দাম" }}
            help={{
              en: "The installation price depends on the value of the parts. Customers see it at once; above the last band they get a quote after a site survey.",
              bn: "যন্ত্রাংশের মূল্য অনুযায়ী ইনস্টলেশনের দাম ঠিক হয়। গ্রাহক সাথে সাথে দেখেন; শেষ ধাপের ওপরে সাইট সার্ভের পর কোট পান।",
            }}
          >
            <RadioGroup
              aria-label={t({ en: "Installation pricing", bn: "ইনস্টলেশনের দাম ঠিক করার নিয়ম" })}
              value={pricing}
              disabled={!canEdit}
              onValueChange={(v) =>
                set({ installation: { ...value.installation, pricing: v as "bands" | "phone" } })
              }
              className="flex flex-col gap-y-2"
            >
              {(
                [
                  ["bands", { en: "By price bands", bn: "মূল্যের ধাপ অনুযায়ী" }],
                  ["phone", { en: "Confirmed by phone", bn: "ফোনে নিশ্চিত করা হবে" }],
                ] as const
              ).map(([mode, l]) => (
                <div key={mode} className="flex items-center gap-x-2">
                  <RadioGroup.Item value={mode} id={`install-pricing-${mode}`} />
                  <Label htmlFor={`install-pricing-${mode}`} size="small">
                    {t(l)}
                  </Label>
                </div>
              ))}
            </RadioGroup>
            <Help
              en="By price bands: the builder shows the installation price from the bands below. Confirmed by phone: the builder shows no installation price and the total is the parts only; you confirm the price on the call. The bands below are kept, not used."
              bn="মূল্যের ধাপ অনুযায়ী: নিচের ধাপ থেকে বিল্ডার ইনস্টলেশনের দাম দেখায়। ফোনে নিশ্চিত: বিল্ডার ইনস্টলেশনের দাম দেখায় না, মোট দাম শুধু যন্ত্রাংশের; দাম ফোনে ঠিক করবেন। নিচের ধাপগুলো থাকে, ব্যবহার হয় না।"
            />
            <div className="flex flex-col gap-y-2" aria-disabled={byPhone}>
              {bands.map((b, i) => (
                <div key={i} className="flex flex-wrap items-end gap-3">
                  <Text size="small" className="min-w-40 pb-2" data-testid={`band-range-${i}`}>
                    {i === 0
                      ? t({
                          en: `Up to ${formatTaka(b.up_to)}`,
                          bn: `${formatTaka(b.up_to)} পর্যন্ত`,
                        })
                      : `${formatTaka(bands[i - 1]!.up_to + 1)} – ${formatTaka(b.up_to)}`}
                  </Text>
                  <NumberField
                    id={`band-up-${i}`}
                    label={{ en: `Parts up to (৳)`, bn: `যন্ত্রাংশ সর্বোচ্চ (৳)` }}
                    value={b.up_to}
                    disabled={!canEdit || byPhone}
                    onChange={(n) =>
                      setBands(bands.map((x, j) => (j === i ? { ...x, up_to: n } : x)))
                    }
                  />
                  <NumberField
                    id={`band-price-${i}`}
                    label={{ en: "Installation price (৳)", bn: "ইনস্টলেশনের দাম (৳)" }}
                    value={b.price}
                    disabled={!canEdit || byPhone}
                    onChange={(n) =>
                      setBands(bands.map((x, j) => (j === i ? { ...x, price: n } : x)))
                    }
                  />
                  {canEdit && !byPhone && bands.length > 1 && (
                    <Button
                      size="small"
                      variant="transparent"
                      type="button"
                      onClick={() => setBands(bands.filter((_, j) => j !== i))}
                    >
                      {t({ en: "Remove", bn: "সরান" })}
                    </Button>
                  )}
                </div>
              ))}
              {bands.length > 0 && (
                <Text size="small">
                  {t({
                    en: `Above ${formatTaka(bands[bands.length - 1]!.up_to)}: site survey quote`,
                    bn: `${formatTaka(bands[bands.length - 1]!.up_to)}-এর ওপরে: সাইট সার্ভের পর কোট`,
                  })}
                </Text>
              )}
              {canEdit && !byPhone && bands.length < MAX_BANDS && (
                <div>
                  <Button
                    size="small"
                    variant="secondary"
                    type="button"
                    onClick={() => {
                      const last = bands[bands.length - 1];
                      setBands([
                        ...bands,
                        { up_to: (last?.up_to ?? 0) + 30000, price: last?.price ?? 0 },
                      ]);
                    }}
                  >
                    {t({ en: "Add a band", bn: "আরেকটি ধাপ যোগ করুন" })}
                  </Button>
                </div>
              )}
            </div>
            <Text size="small" weight="plus">
              {t({ en: "Extra charges (added on top)", bn: "বাড়তি খরচ (ওপরে যোগ হয়)" })}
            </Text>
            <NumberField
              id="above-15ft"
              label={{
                en: "Extra per camera above 15 ft (৳)",
                bn: "15 ফুটের ওপরে প্রতি ক্যামেরায় বাড়তি (৳)",
              }}
              help={{
                en: "Added for each camera the customer says is mounted above 15 ft. 0 = no extra.",
                bn: "গ্রাহক 15 ফুটের ওপরে লাগানোর কথা বললে প্রতি ক্যামেরায় যোগ হয়। 0 = বাড়তি নেই।",
              }}
              value={value.installation.above_15ft_per_camera}
              disabled={!canEdit || byPhone}
              onChange={(n) =>
                set({ installation: { ...value.installation, above_15ft_per_camera: n } })
              }
            />
            <Help
              en="Outside Dhaka: travel is not priced here; the quote says it is quoted separately. Conduit and extra cable: priced per metre from the products chosen under CCTV → Accessories."
              bn="ঢাকার বাইরে: যাতায়াত খরচ এখানে ধরা হয় না; কোটে আলাদাভাবে জানানো হবে বলা থাকে। কনডুইট ও বাড়তি ক্যাবল: CCTV → অ্যাক্সেসরিজে বাছা পণ্যের দাম প্রতি মিটারে ধরা হয়।"
            />
            <div
              className="bg-ui-bg-subtle flex flex-col gap-y-1 rounded-md px-4 py-3"
              aria-label={t({ en: "Preview", bn: "প্রিভিউ" })}
              role="region"
              data-testid="install-preview"
            >
              <Text size="small" weight="plus">
                {t({ en: "Preview", bn: "প্রিভিউ" })}
              </Text>
              <Help
                en="Sample packages priced by the builder from today's stock with the values on this screen."
                bn="এই স্ক্রিনের মান দিয়ে আজকের স্টক থেকে বিল্ডারের হিসাব করা নমুনা প্যাকেজ।"
              />
              {!check.success && (
                <Help
                  en="Fix the values above to see the preview."
                  bn="প্রিভিউ দেখতে ওপরের মান ঠিক করুন।"
                />
              )}
              {check.success && preview.isPending && <Help en="Working it out…" bn="হিসাব হচ্ছে…" />}
              {preview.isError && (
                <Text size="small" className="text-ui-fg-error" role="alert">
                  {t(errorText(preview.error))}
                </Text>
              )}
              {check.success &&
                preview.data?.results.map((r, i) => {
                  const s = SAMPLES[i]!;
                  const cams = s.indoor + s.outdoor;
                  const name = t({
                    en: `${PLACE_LABELS[s.place].en} ${cams}-camera package`,
                    bn: `${PLACE_LABELS[s.place].bn} ${cams} ক্যামেরার প্যাকেজ`,
                  });
                  return (
                    <Text key={i} size="small">
                      {r.status === "incomplete"
                        ? t({
                            en: `${name}: not available from today's stock`,
                            bn: `${name}: আজকের স্টকে হয় না`,
                          })
                        : t({
                            en: `${name} · parts ${formatTaka(r.totals.items)} → installation ${installationText(r).en}`,
                            bn: `${name} · যন্ত্রাংশ ${formatTaka(r.totals.items)} → ইনস্টলেশন ${installationText(r).bn}`,
                          })}
                    </Text>
                  );
                })}
            </div>
            <Text size="small" className="text-ui-fg-subtle">
              {t({
                en: "Example values — set your real bands before launch.",
                bn: "উদাহরণ মান — চালুর আগে আপনার আসল ধাপগুলো বসান।",
              })}
            </Text>
          </Section>

          <Section
            title={{ en: "Site survey", bn: "সাইট সার্ভে" }}
            help={{
              en: "Free: the builder offers a free site survey. Paid: it shows your fee. Off: no survey button.",
              bn: "ফ্রি: বিল্ডার বিনামূল্যে সাইট সার্ভের সুযোগ দেয়। পেইড: আপনার ফি দেখায়। বন্ধ: সার্ভের বাটন থাকে না।",
            }}
          >
            <RadioGroup
              aria-label={t({ en: "Site survey", bn: "সাইট সার্ভে" })}
              value={survey.mode}
              disabled={!canEdit}
              onValueChange={(mode) =>
                set({
                  site_survey:
                    mode === "paid"
                      ? { mode, fee: survey.fee ?? 500 }
                      : { mode: mode as "off" | "free" },
                })
              }
              className="flex flex-col gap-y-2"
            >
              {(
                [
                  ["off", { en: "Off", bn: "বন্ধ" }],
                  ["free", { en: "Free", bn: "ফ্রি" }],
                  ["paid", { en: "Paid", bn: "পেইড" }],
                ] as const
              ).map(([mode, l]) => (
                <div key={mode} className="flex items-center gap-x-2">
                  <RadioGroup.Item value={mode} id={`survey-${mode}`} />
                  <Label htmlFor={`survey-${mode}`} size="small">
                    {t(l)}
                  </Label>
                </div>
              ))}
            </RadioGroup>
            {byPhone && survey.mode === "paid" && (
              <Help
                en="Installation is confirmed by phone, so the survey fee is not shown to customers: the survey button just asks for a survey."
                bn="ইনস্টলেশনের দাম ফোনে নিশ্চিত হয়, তাই গ্রাহককে সার্ভে ফি দেখানো হয় না: সার্ভের বাটন শুধু সার্ভের অনুরোধ নেয়।"
              />
            )}
            {survey.mode === "paid" && (
              <NumberField
                id="survey-fee"
                label={{ en: "Survey fee (৳)", bn: "সার্ভে ফি (৳)" }}
                help={{
                  en: "A whole amount above 0. Shown to the customer.",
                  bn: "0-র বেশি পূর্ণসংখ্যা। গ্রাহককে দেখানো হয়।",
                }}
                value={survey.fee ?? Number.NaN}
                disabled={!canEdit}
                onChange={(n) => set({ site_survey: { mode: "paid", fee: n } })}
              />
            )}
          </Section>
        </Container>
      </Tabs.Content>

      <Container className="divide-y p-0">
        <Section
          title={{ en: "Guards", bn: "সুরক্ষা" }}
          help={{
            en: "What the builder always does to protect your margin and the customer's trust.",
            bn: "আপনার মার্জিন ও গ্রাহকের আস্থা রক্ষায় বিল্ডার সবসময় যা করে।",
          }}
        >
          <ul className="flex flex-col gap-y-2" data-testid="builder-guards">
            <li className="flex flex-col gap-y-1">
              <div className="flex items-center gap-x-2">
                <Badge size="2xsmall" color={minMargin > 0 ? "green" : "orange"}>
                  {minMargin > 0 ? t({ en: "On", bn: "চালু" }) : t({ en: "Off", bn: "বন্ধ" })}
                </Badge>
                <Text size="small">
                  {marginSetting.isSuccess
                    ? minMargin > 0
                      ? t({
                          en: `Never sell a package below its cost plus a ${minMargin}% margin`,
                          bn: `কেনা দাম ও ${minMargin}% মার্জিনের নিচে কোনো প্যাকেজ বিক্রি হয় না`,
                        })
                      : t({
                          en: "Margin guard: no minimum margin is set",
                          bn: "মার্জিন সুরক্ষা: কোনো ন্যূনতম মার্জিন ঠিক করা নেই",
                        })
                    : t({
                        en: "Never sell a package below its cost plus the minimum margin",
                        bn: "কেনা দাম ও ন্যূনতম মার্জিনের নিচে কোনো প্যাকেজ বিক্রি হয় না",
                      })}
                </Text>
              </div>
              <Help
                en="The minimum margin is set in Settings → Business & legal → Pricing. Parts without a cost price are not checked."
                bn="ন্যূনতম মার্জিন সেটিংস → ব্যবসা ও আইনি তথ্য → দাম-এ ঠিক করা হয়। কেনা দাম নেই এমন যন্ত্রাংশ যাচাই হয় না।"
              />
            </li>
            {(
              [
                {
                  en: "Package prices are the shop's own prices; discounts come only from Promotions (no hidden price changes)",
                  bn: "প্যাকেজের দাম দোকানের নিজের দাম; ছাড় শুধু প্রমোশন থেকে (গোপন দাম পরিবর্তন নেই)",
                },
                {
                  en: "Checkout is blocked while a red compatibility check fails",
                  bn: "লাল কম্প্যাটিবিলিটি চেক থাকলে চেকআউট বন্ধ থাকে",
                },
                {
                  en: "“Ask an engineer” is offered when a part is missing",
                  bn: "কোনো যন্ত্রাংশ না থাকলে “ইঞ্জিনিয়ারকে জিজ্ঞেস করুন” দেখানো হয়",
                },
                {
                  en: "Prices and stock are confirmed when the order is placed (no price hold)",
                  bn: "অর্ডার করার সময় দাম ও স্টক নিশ্চিত হয় (দাম ধরে রাখা হয় না)",
                },
              ] satisfies Pair[]
            ).map((g, i) => (
              <li key={i} className="flex items-center gap-x-2">
                <Badge size="2xsmall" color="grey">
                  {t({ en: "Always on", bn: "সবসময় চালু" })}
                </Badge>
                <Text size="small">{t(g)}</Text>
              </li>
            ))}
          </ul>
        </Section>
      </Container>
      <Container className="p-0">
        <BuilderInsights />
      </Container>
      <TestBuildDrawer
        open={testing}
        onOpenChange={setTesting}
        settings={(check.success ? check.data : value) as BuilderSettings}
        valid={check.success && !presetPending}
      />
    </Tabs>
  );
};

const label = (v: Variant) =>
  `${v.product_title}${v.title && v.title !== v.product_title && v.title !== "Default" ? ` · ${v.title}` : ""}${v.sku ? ` (${v.sku})` : ""}`;

/** A small form to add a resolution row (MP) to the storage table. */
function AddResolution({ taken, onAdd }: { taken: string[]; onAdd: (mp: string) => void }) {
  const { t } = useLang();
  const [mp, setMp] = useState("");
  const ok = /^(?:[1-9]|[12]\d|3[0-2])$/.test(mp) && !taken.includes(mp);
  return (
    <div className="flex items-end gap-x-1">
      <div className="flex w-28 flex-col gap-y-1">
        <Label htmlFor="add-mp" size="small">
          {t({ en: "Add a resolution (MP)", bn: "রেজোলিউশন যোগ (MP)" })}
        </Label>
        <Input
          id="add-mp"
          size="small"
          inputMode="numeric"
          value={mp}
          onChange={(e) => setMp(e.target.value.trim())}
        />
      </div>
      <Button
        size="small"
        variant="secondary"
        type="button"
        disabled={!ok}
        onClick={() => {
          onAdd(mp);
          setMp("");
        }}
      >
        {t({ en: "Add", bn: "যোগ" })}
      </Button>
    </div>
  );
}

export const config = defineRouteConfig({ label: "Builder rules", icon: Adjustments });

export default BuilderRulesPage;
