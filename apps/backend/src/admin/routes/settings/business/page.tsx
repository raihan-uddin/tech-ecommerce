import { defineRouteConfig } from "@medusajs/admin-sdk";
import { BuildingStorefront } from "@medusajs/icons";
import {
  Badge,
  Button,
  Container,
  InlineTip,
  Input,
  Label,
  Select,
  Switch,
  Tabs,
  Text,
  Textarea,
  toast,
  usePrompt,
} from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useBlocker } from "react-router-dom";
import { ApiPending, Help, NoAccess, PageHeader } from "../../../components/notices";
import { PaymentsSection } from "../../../components/payments-section";
import type { OutOfStockListing } from "@technova/clients/settings";
import { useLang, type Text as Pair } from "../../../lib/i18n";
import { usePermissions } from "../../../lib/permissions";
import { apiDelete, apiGet, apiPost, errorText, isApiMissing } from "../../../lib/sdk";
import {
  businessErrors,
  businessToSave,
  fullWeek,
  clearingText,
  integrationBody,
  integrationLocked,
  optionName,
  keyRemovalText,
  orderAlertErrors,
  parseEmails,
  setPath,
  settingsAccess,
  deliveryErrors,
  DEMAND_DEFAULT,
  demandErrors,
  freeOverValue,
  STOCK_DEFAULT,
  stockErrors,
  pricingErrors,
  linkDaysValue,
  quotationsErrors,
  PRICING_DEFAULT,
  type PricingSettings,
  type QuotationsSettings,
  taxErrors,
  vatOnTopSaved,
  testModeAtCheckout,
  thresholdHelp,
  TIME_ERROR,
  timeInputValue,
  addressPreview,
  blankDay,
  repeatedInStreet,
  courierErrors,
  couriersValue,
  trackableCouriers,
  type Couriers,
  type BusinessSettings,
  type DeliverySettings,
  type DemandSettings,
  type IntegrationField,
  type OrderAlerts,
  type StockSettings,
  type TaxSettings,
} from "../../../lib/settings";
import { endNowQuestion } from "../../../lib/quotations";

const DAY_NAMES: Record<string, Pair> = {
  sat: { en: "Saturday", bn: "শনিবার" },
  sun: { en: "Sunday", bn: "রবিবার" },
  mon: { en: "Monday", bn: "সোমবার" },
  tue: { en: "Tuesday", bn: "মঙ্গলবার" },
  wed: { en: "Wednesday", bn: "বুধবার" },
  thu: { en: "Thursday", bn: "বৃহস্পতিবার" },
  fri: { en: "Friday", bn: "শুক্রবার" },
};
const PHONE_LABELS: Record<string, Pair> = {
  sales: { en: "Sales", bn: "সেলস" },
  support: { en: "Support", bn: "সাপোর্ট" },
  installation: { en: "Installation", bn: "ইনস্টলেশন" },
  accounts: { en: "Accounts", bn: "হিসাব" },
  other: { en: "Other", bn: "অন্যান্য" },
};
const ADDRESS_PARTS: { key: string; label: Pair }[] = [
  { key: "shop", label: { en: "Shop", bn: "দোকান" } },
  { key: "floor", label: { en: "Floor", bn: "তলা" } },
  { key: "building", label: { en: "Building", bn: "বিল্ডিং" } },
  { key: "street", label: { en: "Street", bn: "রোড" } },
  { key: "area", label: { en: "Area", bn: "এলাকা" } },
  { key: "city", label: { en: "City", bn: "শহর" } },
  { key: "postcode", label: { en: "Postcode", bn: "পোস্টকোড" } },
];
const MAX_HIGHLIGHTS = 5;
const SOCIAL: Record<string, string> = {
  facebook: "Facebook",
  youtube: "YouTube",
  instagram: "Instagram",
  tiktok: "TikTok",
  linkedin: "LinkedIn",
};
/**
 * Unsaved edits (#764). Each part of the screen has its own Save; it reports here while it holds
 * edits that are not saved, and the page warns before a tab switch or leaving would drop them.
 */
const UnsavedContext = createContext<(key: string, unsaved: boolean) => void>(() => {});
function useUnsaved(key: string, unsaved: boolean) {
  const report = useContext(UnsavedContext);
  useEffect(() => {
    report(key, unsaved);
    return () => report(key, false);
  }, [report, key, unsaved]);
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The Payments tab (#494) lives in its own file; it reports unsaved edits through this. */
function Payments({ canEdit }: { canEdit: boolean }) {
  const report = useContext(UnsavedContext);
  const onUnsaved = useCallback((unsaved: boolean) => report("payments", unsaved), [report]);
  return <PaymentsSection canEdit={canEdit} onUnsaved={onUnsaved} />;
}

function get(obj: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], obj);
}

function Section(props: { title: Pair; help: Pair; children: ReactNode }) {
  return (
    <Container className="divide-y p-0">
      <PageHeader title={props.title} help={props.help} langSwitch={false} level="h2" />
      <div className="grid grid-cols-1 gap-4 px-6 py-4 md:grid-cols-2">{props.children}</div>
    </Container>
  );
}

type FormCtx = {
  value: BusinessSettings;
  set: (path: string, v: unknown) => void;
  errors: Record<string, Pair>;
  disabled: boolean;
};

/**
 * One input bound to a dotted path. `optional` fields are saved as null when empty (the schema's
 * nullable fields); required text stays an empty string.
 */
function Field(props: {
  ctx: FormCtx;
  path: string;
  label: Pair | string;
  type?: "text" | "email" | "url" | "number";
  optional?: boolean;
  lang?: string;
  placeholder?: string;
  multiline?: boolean;
  disabled?: boolean;
}) {
  const { t } = useLang();
  const { ctx, path } = props;
  const id = `f-${path}`;
  const v = get(ctx.value, path) as string | number | null | undefined;
  const err = ctx.errors[path];
  const toValue = (s: string) => {
    if (s === "") return props.optional ? null : "";
    return props.type === "number" ? Number(s) : s;
  };
  const common = {
    id,
    lang: props.lang,
    value: v === null || v === undefined ? "" : String(v),
    disabled: props.disabled ?? ctx.disabled,
    placeholder: props.placeholder,
    "aria-invalid": !!err,
  };
  return (
    <div className="flex flex-col gap-y-1">
      <Label htmlFor={id}>{typeof props.label === "string" ? props.label : t(props.label)}</Label>
      {props.multiline ? (
        <Textarea {...common} rows={3} onChange={(e) => ctx.set(path, toValue(e.target.value))} />
      ) : (
        <Input
          {...common}
          type={props.type ?? "text"}
          onChange={(e) => ctx.set(path, toValue(e.target.value))}
        />
      )}
      {err && (
        <Text size="xsmall" className="text-ui-fg-error">
          {t(err)}
        </Text>
      )}
    </div>
  );
}

/** Label for the English or the বাংলা copy of a website text, in the staff member's language. */
function inLang(label: Pair, which: "en" | "bn"): Pair {
  return {
    en: `${label.en} (${which === "en" ? "English" : "Bangla"})`,
    bn: `${label.bn} (${which === "en" ? "ইংরেজি" : "বাংলা"})`,
  };
}

/** One website text in English and বাংলা (both are saved; only the labels follow the switch). */
function L10nField(props: {
  ctx: FormCtx;
  path: string;
  label: Pair;
  multiline?: boolean;
  disabled?: boolean;
}) {
  return (
    <>
      <Field {...props} path={`${props.path}.en`} label={inLang(props.label, "en")} />
      <Field {...props} path={`${props.path}.bn`} label={inLang(props.label, "bn")} lang="bn" />
    </>
  );
}

/** Address lines are stored per language: address.en.street, address.bn.street. */
function AddressField({ ctx, part, label }: { ctx: FormCtx; part: string; label: Pair }) {
  return (
    <>
      <Field ctx={ctx} path={`address.en.${part}`} label={inLang(label, "en")} />
      <Field ctx={ctx} path={`address.bn.${part}`} label={inLang(label, "bn")} lang="bn" />
    </>
  );
}

/** The address as the shop will write it, and a warning when a box repeats what Street says. */
function AddressPreview({ address }: { address: BusinessSettings["address"] }) {
  const { t } = useLang();
  const lines = [
    { lang: "en", line: addressPreview(address.en), label: { en: "English", bn: "ইংরেজি" } },
    { lang: "bn", line: addressPreview(address.bn), label: { en: "Bangla", bn: "বাংলা" } },
  ].filter((l) => l.line);
  // Each part once, also when both languages say it the same way.
  const repeated = [...new Set([...repeatedInStreet(address.en), ...repeatedInStreet(address.bn)])];
  if (!lines.length) return null;
  return (
    <div className="flex flex-col gap-y-2 md:col-span-2" data-testid="address-preview">
      <Text size="small" weight="plus">
        {t({ en: "How customers see the address", bn: "গ্রাহকরা ঠিকানা যেভাবে দেখবেন" })}
      </Text>
      {lines.map((l) => (
        <Text key={l.lang} size="small" className="text-ui-fg-subtle">
          {t(l.label)}: <span lang={l.lang}>{l.line}</span>
        </Text>
      ))}
      {repeated.length > 0 && (
        <InlineTip variant="warning" label={t({ en: "Written twice", bn: "দুইবার লেখা হয়েছে" })}>
          {t({
            en: `Street already says ${repeated.map((r) => `“${r}”`).join(", ")}. Remove that from Street, or empty the Shop, Floor or Building box that says the same.`,
            bn: `রোডের ঘরে ${repeated.map((r) => `“${r}”`).join(", ")} আগে থেকেই লেখা আছে। রোডের ঘর থেকে তা মুছুন, অথবা দোকান, তলা বা বিল্ডিংয়ের যে ঘরে একই কথা আছে, সেটি খালি করুন।`,
          })}
        </InlineTip>
      )}
    </div>
  );
}

function BusinessForm(props: {
  initial: BusinessSettings;
  canEdit: boolean;
  highlightsOnly: boolean;
}) {
  const { initial, canEdit, highlightsOnly } = props;
  const { t } = useLang();
  const qc = useQueryClient();
  // Seven rows in week order from the start, so error indexes match the rows shown.
  // Settings saved before the about text existed have none: both languages start blank.
  const withWeek = (b: BusinessSettings) => ({
    ...b,
    about: b.about ?? { en: "", bn: "" },
    opening_hours: fullWeek(b.opening_hours),
  });
  const [value, setValue] = useState<BusinessSettings>(() => withWeek(initial));
  useEffect(() => setValue(withWeek(initial)), [initial]);
  useUnsaved("business", !same(value, withWeek(initial)));
  const errors = businessErrors(value);
  const ctx: FormCtx = {
    value,
    set: (p, v) => setValue((cur) => setPath(cur, p, v)),
    errors,
    disabled: !canEdit,
  };
  const save = useMutation({
    // The whole value is saved; for Content & SEO the server accepts it only if nothing but the
    // highlights changed.
    mutationFn: () => apiPost("/admin/settings/business", { value: businessToSave(value) }),
    onSuccess: () => {
      toast.success(
        t({
          en: "Business details saved. The website updates within a minute.",
          bn: "ব্যবসার তথ্য সেভ হয়েছে। এক মিনিটের মধ্যে ওয়েবসাইটে দেখাবে।",
        }),
      );
      qc.invalidateQueries({ queryKey: ["settings", "business"] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
  const phones = value.phones;
  const hours = value.opening_hours;
  const highlights = value.highlights;
  const canEditHighlights = canEdit || highlightsOnly;
  const errorCount = Object.keys(errors).length;

  return (
    <div className="flex flex-col gap-y-3">
      <Section
        title={{ en: "Business", bn: "ব্যবসা" }}
        help={{
          en: "Names shown in the header, footer, emails and invoices.",
          bn: "হেডার, ফুটার, ইমেইল ও ইনভয়েসে যে নাম দেখায়।",
        }}
      >
        <L10nField ctx={ctx} path="trading_name" label={{ en: "Shop name", bn: "দোকানের নাম" }} />
        <Field
          ctx={ctx}
          path="legal_name"
          label={{
            en: "Legal name (as on the trade licence)",
            bn: "আইনি নাম (ট্রেড লাইসেন্সে যেমন আছে)",
          }}
        />
        <Field ctx={ctx} path="short_name" label={{ en: "Short name", bn: "সংক্ষিপ্ত নাম" }} />
        <L10nField ctx={ctx} path="tagline" label={{ en: "Tagline", bn: "ট্যাগলাইন" }} />
        <L10nField
          ctx={ctx}
          path="about"
          label={{
            en: "About the shop (footer; the tagline shows when empty)",
            bn: "দোকান সম্পর্কে (ফুটার; খালি থাকলে ট্যাগলাইন দেখায়)",
          }}
          multiline
        />
      </Section>

      <Section
        title={{ en: "Contact", bn: "যোগাযোগ" }}
        help={{
          en: "Phone numbers, WhatsApp and emails customers see.",
          bn: "গ্রাহকরা যে ফোন নম্বর, WhatsApp ও ইমেইল দেখেন।",
        }}
      >
        <Field
          ctx={ctx}
          path="hotline"
          label={{ en: "Hotline (mobile)", bn: "হটলাইন (মোবাইল)" }}
          placeholder="01XXXXXXXXX"
        />
        <Field ctx={ctx} path="whatsapp" label="WhatsApp" placeholder="01XXXXXXXXX" optional />
        <Field
          ctx={ctx}
          path="emails.info"
          label={{ en: "Email: general", bn: "ইমেইল: সাধারণ" }}
          type="email"
          optional
        />
        <Field
          ctx={ctx}
          path="emails.sales"
          label={{ en: "Email: sales", bn: "ইমেইল: সেলস" }}
          type="email"
          optional
        />
        <Field
          ctx={ctx}
          path="emails.support"
          label={{ en: "Email: support", bn: "ইমেইল: সাপোর্ট" }}
          type="email"
          optional
        />
        <Field
          ctx={ctx}
          path="domain"
          label={{ en: "Website domain", bn: "ওয়েবসাইটের ডোমেইন" }}
          placeholder="example.com"
        />
        {phones.map((p, i) => (
          <div key={i} className="flex items-end gap-x-2 md:col-span-2">
            <div className="flex w-48 flex-col gap-y-1">
              <Label>{t({ en: "Phone for", bn: "কীসের ফোন" })}</Label>
              <Select
                value={p.label}
                disabled={!canEdit}
                onValueChange={(v) => ctx.set(`phones.${i}.label`, v)}
              >
                <Select.Trigger aria-label={t({ en: "Phone for", bn: "কীসের ফোন" })}>
                  <Select.Value />
                </Select.Trigger>
                <Select.Content>
                  {Object.entries(PHONE_LABELS).map(([key, label]) => (
                    <Select.Item key={key} value={key}>
                      {t(label)}
                    </Select.Item>
                  ))}
                </Select.Content>
              </Select>
            </div>
            <div className="flex-1">
              <Field ctx={ctx} path={`phones.${i}.number`} label={{ en: "Number", bn: "নম্বর" }} />
            </div>
            {canEdit && (
              <Button
                variant="transparent"
                size="small"
                onClick={() =>
                  ctx.set(
                    "phones",
                    phones.filter((_, j) => j !== i),
                  )
                }
              >
                {t({ en: "Remove", bn: "সরিয়ে ফেলুন" })}
              </Button>
            )}
          </div>
        ))}
        {canEdit && (
          <div className="md:col-span-2">
            <Button
              variant="secondary"
              size="small"
              onClick={() => ctx.set("phones", [...phones, { label: "sales", number: "" }])}
            >
              {t({ en: "Add phone number", bn: "ফোন নম্বর যোগ করুন" })}
            </Button>
          </div>
        )}
      </Section>

      <Section
        title={{ en: "Address", bn: "ঠিকানা" }}
        help={{
          en: "Showroom address in English and Bangla, and the map pin.",
          bn: "শোরুমের ঠিকানা ইংরেজি ও বাংলায়, এবং ম্যাপের অবস্থান।",
        }}
      >
        {ADDRESS_PARTS.map((p) => (
          <AddressField key={p.key} ctx={ctx} part={p.key} label={p.label} />
        ))}
        <AddressPreview address={value.address} />
        <Field
          ctx={ctx}
          path="address.country"
          label={{ en: "Country code", bn: "দেশের কোড" }}
          placeholder="BD"
        />
        <Field
          ctx={ctx}
          path="address.maps_url"
          label={{ en: "Google Maps link", bn: "Google Maps লিংক" }}
          type="url"
          optional
        />
        <Field
          ctx={ctx}
          path="address.lat"
          label={{ en: "Latitude", bn: "অক্ষাংশ (Latitude)" }}
          type="number"
          optional
        />
        <Field
          ctx={ctx}
          path="address.lng"
          label={{ en: "Longitude", bn: "দ্রাঘিমাংশ (Longitude)" }}
          type="number"
          optional
        />
      </Section>

      <Section
        title={{ en: "Opening hours", bn: "খোলার সময়" }}
        help={{
          en: "Shown on the contact page and in Google results.",
          bn: "যোগাযোগ পেজে ও Google-এর ফলাফলে দেখায়।",
        }}
      >
        <div className="md:col-span-2">
          <Help
            en="Give each open day both an opening and a closing time. Switch a day off when the shop is closed."
            bn="প্রতিটি খোলা দিনের খোলার ও বন্ধের সময় দুটিই দিন। দোকান বন্ধ থাকলে দিনটি বন্ধ করুন।"
          />
        </div>
        {hours.map((h, i) => {
          const set = (patch: object) =>
            ctx.set(
              "opening_hours",
              hours.map((x, j) => (j === i ? { ...x, ...patch } : x)),
            );
          return (
            <div key={h.day} className="flex flex-wrap items-center gap-2 md:col-span-2">
              <Text size="small" className="w-48">
                {t(DAY_NAMES[h.day]!)}
              </Text>
              <Switch
                className="shrink-0"
                checked={!h.closed}
                disabled={!canEdit}
                onCheckedChange={(open) => set({ closed: !open })}
                aria-label={t({
                  en: `Open on ${DAY_NAMES[h.day]!.en}`,
                  bn: `${DAY_NAMES[h.day]!.bn} খোলা`,
                })}
              />
              {h.closed ? (
                <Badge size="2xsmall">{t({ en: "Closed", bn: "বন্ধ" })}</Badge>
              ) : (
                <>
                  <Input
                    type="time"
                    className="w-32"
                    value={h.open ?? ""}
                    disabled={!canEdit}
                    aria-invalid={!!errors[`opening_hours.${i}.open`]}
                    onChange={(e) => set({ open: timeInputValue(e.target) })}
                    // Typing part of a time into an empty box fires no change event; check on leave.
                    onBlur={(e) => set({ open: timeInputValue(e.target) })}
                    aria-label={t({
                      en: `Opens on ${DAY_NAMES[h.day]!.en}`,
                      bn: `${DAY_NAMES[h.day]!.bn} খোলে`,
                    })}
                  />
                  <Input
                    type="time"
                    className="w-32"
                    value={h.close ?? ""}
                    disabled={!canEdit}
                    aria-invalid={!!errors[`opening_hours.${i}.close`]}
                    onChange={(e) => set({ close: timeInputValue(e.target) })}
                    onBlur={(e) => set({ close: timeInputValue(e.target) })}
                    aria-label={t({
                      en: `Closes on ${DAY_NAMES[h.day]!.en}`,
                      bn: `${DAY_NAMES[h.day]!.bn} বন্ধ হয়`,
                    })}
                  />
                </>
              )}
              {(errors[`opening_hours.${i}.open`] || errors[`opening_hours.${i}.close`]) && (
                <Text size="xsmall" className="text-ui-fg-error">
                  {t(TIME_ERROR)}
                </Text>
              )}
              {errors[`opening_hours.${i}`] && (
                <Text size="xsmall" className="text-ui-fg-error">
                  {t(errors[`opening_hours.${i}`]!)}
                </Text>
              )}
              {blankDay(h) && (
                <Text size="xsmall" className="text-ui-tag-orange-text" data-testid="day-no-times">
                  {t({
                    en: "No times yet: the website does not show this day. Add both times, or switch the day off.",
                    bn: "সময় দেওয়া হয়নি: ওয়েবসাইটে এই দিনটি দেখা যাবে না। দুটি সময়ই দিন, অথবা দিনটি বন্ধ করুন।",
                  })}
                </Text>
              )}
            </div>
          );
        })}
        <L10nField ctx={ctx} path="holiday_note" label={{ en: "Holiday note", bn: "ছুটির নোট" }} />
      </Section>

      <Section
        title={{ en: "Social links", bn: "সোশ্যাল লিংক" }}
        help={{ en: "Full links, starting with https://", bn: "পূর্ণ লিংক দিন, https:// দিয়ে শুরু।" }}
      >
        {(["facebook", "youtube", "instagram", "tiktok", "linkedin"] as const).map((k) => (
          <Field key={k} ctx={ctx} path={`social.${k}`} label={SOCIAL[k]!} type="url" optional />
        ))}
      </Section>

      <Section
        title={{ en: "Legal", bn: "আইনি তথ্য" }}
        help={{
          en: "Printed on invoices and the website footer.",
          bn: "ইনভয়েস ও ওয়েবসাইটের ফুটারে ছাপা হয়।",
        }}
      >
        <Field
          ctx={ctx}
          path="legal.trade_licence"
          label={{ en: "Trade licence no.", bn: "ট্রেড লাইসেন্স নম্বর" }}
          optional
        />
        <Field
          ctx={ctx}
          path="legal.tin"
          label={{ en: "TIN (12 digits)", bn: "TIN (12 সংখ্যা)" }}
          optional
        />
        <Field
          ctx={ctx}
          path="legal.bin"
          label={{
            en: "BIN, VAT registration (9 or 13 digits)",
            bn: "BIN, ভ্যাট নিবন্ধন (9 বা 13 সংখ্যা)",
          }}
          optional
        />
        <Field ctx={ctx} path="legal.dbid" label="DBID" optional />
      </Section>

      <Section
        title={{ en: "Support", bn: "সাপোর্ট" }}
        help={{
          en: "Support hours and the short return policy.",
          bn: "সাপোর্টের সময় ও সংক্ষিপ্ত রিটার্ন নীতি।",
        }}
      >
        <Field
          ctx={ctx}
          path="support.hours"
          label={{ en: "Support hours", bn: "সাপোর্টের সময়" }}
          placeholder="10am–8pm, Sat–Thu"
        />
        <div />
        <L10nField
          ctx={ctx}
          path="support.return_policy_summary"
          label={{ en: "Return policy summary", bn: "রিটার্ন নীতির সারাংশ" }}
          multiline
        />
        <Field
          ctx={ctx}
          path="support.return_period_days"
          label={{ en: "Replacement period (days)", bn: "রিপ্লেসমেন্টের সময় (দিন)" }}
          type="number"
          optional
        />
        <L10nField
          ctx={ctx}
          path="support.survey_area"
          label={{ en: "Free site survey area", bn: "ফ্রি সাইট সার্ভের এলাকা" }}
        />
      </Section>

      <Section
        title={{ en: "Highlights", bn: "হাইলাইট" }}
        help={{
          en: "Up to 5 short promises in the footer and on the home page, e.g. “Official warranty”. Only write what the shop really offers.",
          bn: "ফুটারে ও হোম পেজে সর্বোচ্চ 5টি ছোট প্রতিশ্রুতি, যেমন “অফিশিয়াল ওয়ারেন্টি”। দোকান যা সত্যিই দেয় শুধু তা-ই লিখুন।",
        }}
      >
        {highlights.map((_, i) => (
          <div key={i} className="flex items-end gap-x-2 md:col-span-2">
            <div className="grid flex-1 grid-cols-1 gap-2 md:grid-cols-2">
              <L10nField
                ctx={ctx}
                path={`highlights.${i}`}
                label={{ en: `Highlight ${i + 1}`, bn: `হাইলাইট ${i + 1}` }}
                disabled={!canEditHighlights}
              />
            </div>
            {canEditHighlights && (
              <Button
                size="small"
                variant="transparent"
                onClick={() =>
                  ctx.set(
                    "highlights",
                    highlights.filter((_, j) => j !== i),
                  )
                }
              >
                {t({ en: "Remove", bn: "সরিয়ে ফেলুন" })}
              </Button>
            )}
          </div>
        ))}
        {canEditHighlights && highlights.length < MAX_HIGHLIGHTS && (
          <div className="md:col-span-2">
            <Button
              size="small"
              variant="secondary"
              onClick={() => ctx.set("highlights", [...highlights, { en: "", bn: "" }])}
            >
              {t({ en: "Add highlight", bn: "হাইলাইট যোগ করুন" })}
            </Button>
          </div>
        )}
      </Section>

      {canEditHighlights && (
        <Container className="flex items-center justify-between px-6 py-4">
          <Text size="small" className={errorCount ? "text-ui-fg-error" : "text-ui-fg-subtle"}>
            {errorCount
              ? t({
                  en: `Fix ${errorCount} field(s) above before saving.`,
                  bn: `সেভ করার আগে ওপরের ${errorCount}টি ঘর ঠিক করুন।`,
                })
              : t({
                  en: "Changes show on the website within a minute.",
                  bn: "পরিবর্তন এক মিনিটের মধ্যে ওয়েবসাইটে দেখাবে।",
                })}
          </Text>
          <Button
            disabled={errorCount > 0}
            isLoading={save.isPending}
            onClick={() => save.mutate()}
          >
            {t({ en: "Save business details", bn: "ব্যবসার তথ্য সেভ করুন" })}
          </Button>
        </Container>
      )}
    </div>
  );
}

function OrderAlertsSection({ canEdit }: { canEdit: boolean }) {
  const { t } = useLang();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["settings", "order_alerts"],
    queryFn: () => apiGet<{ value: OrderAlerts }>("/admin/settings/order_alerts"),
  });
  const [text, setText] = useState("");
  useEffect(() => q.data && setText(q.data.value.emails.join("\n")), [q.data]);
  const value = { emails: parseEmails(text) };
  useUnsaved("order_alerts", !!q.data && !same(value, q.data.value));
  const error = orderAlertErrors(value);
  const save = useMutation({
    mutationFn: () => apiPost("/admin/settings/order_alerts", { value }),
    onSuccess: () => {
      toast.success(
        t({ en: "Order alert recipients saved", bn: "অর্ডার অ্যালার্টের ইমেইল সেভ হয়েছে" }),
      );
      qc.invalidateQueries({ queryKey: ["settings", "order_alerts"] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
  return (
    <Container className="divide-y p-0">
      <PageHeader
        title={{ en: "Order alerts", bn: "অর্ডার অ্যালার্ট" }}
        help={{
          en: "These addresses get an email about new orders, cancellations and return requests from customers, contact form messages (Tickets), product requests and builder requests. One per line, up to 10.",
          bn: "নতুন অর্ডার, গ্রাহকের অর্ডার বাতিল ও রিটার্নের অনুরোধ, যোগাযোগ ফর্মের মেসেজ (টিকিট), পণ্যের অনুরোধ ও বিল্ডার অনুরোধ এলে এই ঠিকানাগুলোতে ইমেইল যায়। প্রতি লাইনে একটি, সর্বোচ্চ 10টি।",
        }}
        langSwitch={false}
        level="h2"
      />
      {q.isError ? (
        <Text className="text-ui-fg-error px-6 py-4">{t(errorText(q.error))}</Text>
      ) : (
        <div className="flex flex-col gap-y-2 px-6 py-4">
          {q.data?.value.emails.length === 0 && (
            <Text size="small" className="text-ui-fg-error">
              {t({
                en: "No address is set. Nobody in the shop gets an email about new orders, cancellations or requests. Add at least one address.",
                bn: "কোনো ঠিকানা সেট করা নেই। নতুন অর্ডার, অর্ডার বাতিল বা অনুরোধ এলে শপের কেউ ইমেইল পাচ্ছেন না। অন্তত একটি ঠিকানা যোগ করুন।",
              })}
            </Text>
          )}
          <Textarea
            aria-label={t({ en: "Order alert emails", bn: "অর্ডার অ্যালার্টের ইমেইল" })}
            rows={4}
            value={text}
            disabled={!canEdit}
            onChange={(e) => setText(e.target.value)}
          />
          {!canEdit && (
            <Text size="small" className="text-ui-fg-subtle">
              {t({
                en: "Only the Owner can change this.",
                bn: "শুধু মালিক এটি বদলাতে পারেন।",
              })}
            </Text>
          )}
          {error && text.trim() !== "" && (
            <Text size="xsmall" className="text-ui-fg-error">
              {t(error)}
            </Text>
          )}
          {canEdit && (
            <div className="flex justify-end">
              <Button
                size="small"
                disabled={!!error}
                isLoading={save.isPending}
                onClick={() => save.mutate()}
              >
                {t({ en: "Save alert emails", bn: "অ্যালার্টের ইমেইল সেভ করুন" })}
              </Button>
            </div>
          )}
        </div>
      )}
    </Container>
  );
}

function TaxSection() {
  const { t } = useLang();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["settings", "tax"],
    queryFn: () => apiGet<{ value: TaxSettings }>("/admin/settings/tax"),
  });
  const [tax, setTax] = useState<TaxSettings>({ vat_rate_pct: 0, prices_include_tax: true });
  useEffect(() => q.data && setTax(q.data.value), [q.data]);
  useUnsaved("tax", !!q.data && !same(tax, q.data.value));
  const errors = taxErrors(tax);
  const save = useMutation({
    mutationFn: () => apiPost("/admin/settings/tax", { value: tax }),
    onSuccess: () => {
      toast.success(t({ en: "VAT saved", bn: "ভ্যাট সেভ হয়েছে" }));
      qc.invalidateQueries({ queryKey: ["settings", "tax"] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
  return (
    <Container className="divide-y p-0">
      <PageHeader
        title={{ en: "VAT (Owner only)", bn: "ভ্যাট (শুধু মালিক)" }}
        help={{
          en: "Ask your accountant before changing. Orders already placed do not change.",
          bn: "বদলানোর আগে হিসাবরক্ষকের সাথে কথা বলুন। আগের অর্ডারগুলো বদলায় না।",
        }}
        langSwitch={false}
        level="h2"
      />
      {q.isError ? (
        <Text className="text-ui-fg-error px-6 py-4">{t(errorText(q.error))}</Text>
      ) : (
        <div className="flex flex-col gap-y-4 px-6 py-4">
          {vatOnTopSaved(q.data?.value) && (
            <InlineTip variant="warning" label={t({ en: "VAT", bn: "ভ্যাট" })}>
              {t({
                en: "A VAT rate is saved, but “Prices already include VAT” is off. Nothing was changed: the shop still adds VAT on top of the prices. Turn on “Prices already include VAT”, or set the rate to 0, and save. After that, customers pay your prices without VAT added on top.",
                bn: "ভ্যাটের হার সেভ করা আছে, কিন্তু “দামের মধ্যে ভ্যাট ধরা আছে” বন্ধ। কিছু বদলানো হয়নি: শপ এখনো দামের সাথে আলাদা করে ভ্যাট যোগ করছে। “দামের মধ্যে ভ্যাট ধরা আছে” চালু করুন, অথবা হার 0 দিন, তারপর সেভ করুন। এরপর গ্রাহকরা শুধু আপনার দেওয়া দামই দেবেন, আলাদা ভ্যাট যোগ হবে না।",
              })}
            </InlineTip>
          )}
          <div className="flex flex-wrap items-end gap-4">
            <div className="flex flex-col gap-y-1">
              <Label htmlFor="vat">{t({ en: "VAT rate (%)", bn: "ভ্যাটের হার (%)" })}</Label>
              <Input
                id="vat"
                type="number"
                className="w-32"
                value={String(tax.vat_rate_pct)}
                onChange={(e) => setTax({ ...tax, vat_rate_pct: Number(e.target.value) })}
              />
              {errors.vat_rate_pct && (
                <Text size="xsmall" className="text-ui-fg-error">
                  {t(errors.vat_rate_pct)}
                </Text>
              )}
            </div>
            <div className="flex items-center gap-x-2">
              <Switch
                className="shrink-0"
                id="incl"
                checked={tax.prices_include_tax}
                onCheckedChange={(v) => setTax({ ...tax, prices_include_tax: v })}
              />
              <Label htmlFor="incl">
                {t({ en: "Prices already include VAT", bn: "দামের মধ্যে ভ্যাট ধরা আছে" })}
              </Label>
            </div>
            <Button
              size="small"
              disabled={Object.keys(errors).length > 0}
              isLoading={save.isPending}
              onClick={() => save.mutate()}
            >
              {t({ en: "Save VAT", bn: "ভ্যাট সেভ করুন" })}
            </Button>
          </div>
          {errors.prices_include_tax && (
            <Text size="xsmall" className="text-ui-fg-error">
              {t(errors.prices_include_tax)}
            </Text>
          )}
          <Text size="small" className="text-ui-fg-subtle">
            {t({
              en: "A saved rate counts for new carts at once. An order from a cart that was already open can still have the old VAT, or none, on its invoice. After saving, place a test order with a new cart and check the VAT on its invoice.",
              bn: "হার সেভ করলে সাথে সাথে সব নতুন কার্টে তা ধরা হয়। আগে থেকে খোলা থাকা কার্ট থেকে অর্ডার হলে তার ইনভয়েসে আগের হারের ভ্যাট থাকতে পারে, বা ভ্যাট না-ও থাকতে পারে। সেভ করার পরে নতুন কার্ট দিয়ে একটি টেস্ট অর্ডার দিন এবং ইনভয়েসে ভ্যাট ঠিক আছে কি না দেখুন।",
            })}
          </Text>
        </div>
      )}
    </Container>
  );
}

/**
 * Free home delivery (issue 964): optional. An empty field means no free delivery, and the website
 * then says nothing about it; an amount makes home delivery free for carts of at least that much.
 */
function DeliverySection({ canEdit }: { canEdit: boolean }) {
  const { t } = useLang();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["settings", "delivery"],
    queryFn: () =>
      apiGet<{
        value: DeliverySettings | null;
        unequal_prices: { id: string; name: string; plain: number; region: number }[];
      }>("/admin/settings/delivery"),
  });
  const saved = q.data?.value ?? { free_over: null };
  const [text, setText] = useState("");
  useEffect(() => {
    if (q.data) setText(String(q.data.value?.free_over ?? ""));
  }, [q.data]);
  const value = freeOverValue(text);
  const changed = !!q.data && !same(value, saved);
  useUnsaved("delivery", changed);
  const errors = deliveryErrors(value);
  const save = useMutation({
    mutationFn: () => apiPost("/admin/settings/delivery", { value }),
    onSuccess: () => {
      toast.success(t({ en: "Free delivery saved", bn: "ফ্রি ডেলিভারি সেভ হয়েছে" }));
      qc.invalidateQueries({ queryKey: ["settings", "delivery"] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
  return (
    <Container className="divide-y p-0">
      <PageHeader
        title={{ en: "Free home delivery", bn: "ফ্রি হোম ডেলিভারি" }}
        help={{
          en: "Optional. Orders of this amount or more pay no delivery charge, inside and outside Dhaka. Store pickup is always free. The amount is saved as a ৳0 price on the home-delivery options, so it also shows with the delivery charges under Settings → Locations & Shipping.",
          bn: "ঐচ্ছিক। এই পরিমাণ বা তার বেশি অর্ডারে ডেলিভারি চার্জ লাগে না, ঢাকার ভেতরে ও বাইরে। শোরুম থেকে পিকআপ সবসময় ফ্রি। পরিমাণটি হোম ডেলিভারি অপশনে ৳0 দাম হিসেবে সেভ হয়, তাই Settings → Locations & Shipping-এ ডেলিভারি চার্জের সাথেও দেখা যায়।",
        }}
        langSwitch={false}
        level="h2"
      />
      {q.isError ? (
        <Text className="text-ui-fg-error px-6 py-4">{t(errorText(q.error))}</Text>
      ) : (
        <div className="flex flex-col gap-y-3 px-6 py-4">
          {q.data?.unequal_prices.map((p) => (
            <InlineTip
              key={p.id}
              variant="warning"
              label={t({ en: "Two different prices", bn: "দুটি আলাদা দাম" })}
            >
              {t({
                en: `“${p.name}”: “Price BDT” is ৳${p.plain}, “Price Bangladesh” is ৳${p.region}. The website and checkout use “Price Bangladesh”. Set both to the same amount under Settings → Locations & Shipping.`,
                bn: `“${p.name}”: “Price BDT” ৳${p.plain}, কিন্তু “Price Bangladesh” ৳${p.region}। ওয়েবসাইট ও চেকআউটে “Price Bangladesh” ব্যবহার হয়। Settings → Locations & Shipping-এ দুটিতে একই পরিমাণ লিখুন।`,
              })}
            </InlineTip>
          ))}
          <div className="flex flex-wrap items-end gap-4">
            <div className="flex flex-col gap-y-1">
              <Label htmlFor="free_over">
                {t({
                  en: "Free delivery on orders from (৳)",
                  bn: "যত টাকার অর্ডার থেকে ডেলিভারি ফ্রি (৳)",
                })}
              </Label>
              <Input
                id="free_over"
                type="number"
                min={1}
                step={1}
                className="w-40"
                value={text}
                disabled={!canEdit}
                aria-invalid={!!errors.free_over}
                onChange={(e) => setText(e.target.value)}
              />
            </div>
            {canEdit && (
              <Button
                size="small"
                disabled={Object.keys(errors).length > 0 || !changed}
                isLoading={save.isPending}
                onClick={() => save.mutate()}
              >
                {t({ en: "Save", bn: "সেভ করুন" })}
              </Button>
            )}
          </div>
          {errors.free_over ? (
            <Text size="xsmall" className="text-ui-fg-error">
              {t(errors.free_over)}
            </Text>
          ) : (
            <Help
              {...(value.free_over === null
                ? {
                    en: "Empty: the website does not mention free delivery. Saving it empty removes every free-delivery price from the home-delivery options.",
                    bn: "খালি: ওয়েবসাইটে ফ্রি ডেলিভারির কথা থাকবে না। খালি রেখে সেভ করলে হোম ডেলিভারি অপশন থেকে ফ্রি ডেলিভারির সব দাম মুছে যায়।",
                  }
                : {
                    en: `Orders of ৳${value.free_over} or more: free home delivery. Clear the field to switch it off.`,
                    bn: `৳${value.free_over} বা তার বেশি অর্ডারে হোম ডেলিভারি ফ্রি। বন্ধ করতে ঘরটি খালি করুন।`,
                  })}
            />
          )}
        </div>
      )}
    </Container>
  );
}

/**
 * Margin guard (#753): the lowest margin a cash or card price may have before the price widget
 * warns. 0 = warn only below cost. A warning, not a block.
 */
function PricingSection({ canEdit }: { canEdit: boolean }) {
  const { t } = useLang();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["settings", "pricing"],
    queryFn: () => apiGet<{ value: PricingSettings | null }>("/admin/settings/pricing"),
  });
  const saved = q.data?.value ?? PRICING_DEFAULT;
  const [value, setValue] = useState<PricingSettings>(PRICING_DEFAULT);
  useEffect(() => {
    if (q.data) setValue(q.data.value ?? PRICING_DEFAULT);
  }, [q.data]);
  useUnsaved("pricing", !!q.data && !same(value, saved));
  const errors = pricingErrors(value);
  const save = useMutation({
    mutationFn: () => apiPost("/admin/settings/pricing", { value }),
    onSuccess: () => {
      toast.success(t({ en: "Pricing setting saved", bn: "দামের সেটিং সেভ হয়েছে" }));
      qc.invalidateQueries({ queryKey: ["settings", "pricing"] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
  const pct = value.min_margin_pct;
  return (
    <Container className="divide-y p-0">
      <PageHeader
        title={{ en: "Minimum margin", bn: "ন্যূনতম মার্জিন" }}
        help={{
          en: "The lowest margin you want, as a percentage of the selling price: with 10% and a cost price of ৳900, the lowest price is ৳1,000. Only the Owner can go below it, with a reason. A role that cannot see cost prices can only raise the price of a product that has one. For a package below it, the Package Builder shows no price and sends the customer to an engineer.",
          bn: "আপনি কমপক্ষে যত মার্জিন রাখতে চান, বিক্রির দামের শতাংশ হিসেবে: 10% লিখলে ৳900 কেনা দামের পণ্যের সর্বনিম্ন দাম ৳1,000। এর নিচে শুধু মালিক যেতে পারেন, কারণ লিখে। যে রোল কেনা দাম দেখতে পারে না, সেটি কেনা দাম দেওয়া আছে এমন পণ্যের দাম শুধু বাড়াতে পারে। কোনো প্যাকেজের দাম এর নিচে হলে প্যাকেজ বিল্ডার দাম দেখায় না, গ্রাহককে ইঞ্জিনিয়ারের সাথে কথা বলতে বলে।",
        }}
        langSwitch={false}
        level="h2"
      />
      {q.isError ? (
        <Text className="text-ui-fg-error px-6 py-4">{t(errorText(q.error))}</Text>
      ) : (
        <div className="flex flex-col gap-y-3 px-6 py-4">
          <div className="flex flex-wrap items-end gap-4">
            <div className="flex flex-col gap-y-1">
              <Label htmlFor="min_margin_pct">
                {t({ en: "Minimum margin (%)", bn: "ন্যূনতম মার্জিন (%)" })}
              </Label>
              <Input
                id="min_margin_pct"
                type="number"
                min={0}
                max={99}
                step={1}
                className="w-32"
                value={Number.isFinite(pct) ? String(pct) : ""}
                disabled={!canEdit}
                aria-invalid={!!errors.min_margin_pct}
                onChange={(e) =>
                  setValue({ min_margin_pct: e.target.value === "" ? NaN : Number(e.target.value) })
                }
              />
            </div>
            {canEdit && (
              <Button
                size="small"
                disabled={Object.keys(errors).length > 0 || same(value, saved)}
                isLoading={save.isPending}
                onClick={() => save.mutate()}
              >
                {t({ en: "Save", bn: "সেভ করুন" })}
              </Button>
            )}
          </div>
          {!canEdit && (
            <Text size="small" className="text-ui-fg-subtle">
              {t({
                en: "Only the Owner can change this.",
                bn: "শুধু মালিক এটি বদলাতে পারেন।",
              })}
            </Text>
          )}
          {errors.min_margin_pct ? (
            <Text size="xsmall" className="text-ui-fg-error">
              {t(errors.min_margin_pct)}
            </Text>
          ) : (
            <Help
              en="Margin = (price − cost) / price. With 0, only a price below cost counts as too low. A normal price then only gives a warning; a sale, campaign or promotion still needs the Owner."
              bn="মার্জিন = (দাম − কেনা দাম) / দাম। 0 লিখলে শুধু কেনা দামের চেয়ে কম দামকেই খুব কম ধরা হয়। তখন সাধারণ দামে শুধু সতর্কবার্তা আসে, কিন্তু সেল, ক্যাম্পেইন বা প্রমোশনে মালিকের কারণ লাগে।"
            />
          )}
        </div>
      )}
    </Container>
  );
}

/**
 * When quotation share links end (issue 1786): optional, empty = never by themselves. Links that
 * would stop at once are counted and confirmed before saving.
 */
function QuotationsSection({ canEdit }: { canEdit: boolean }) {
  const { t } = useLang();
  const prompt = usePrompt();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["settings", "quotations"],
    queryFn: () => apiGet<{ value: QuotationsSettings | null }>("/admin/settings/quotations"),
  });
  const saved = q.data?.value ?? { link_days: null };
  const [text, setText] = useState("");
  useEffect(() => {
    if (q.data) setText(String(q.data.value?.link_days ?? ""));
  }, [q.data]);
  const value = linkDaysValue(text);
  const changed = !!q.data && !same(value, saved);
  useUnsaved("quotations", changed);
  const errors = quotationsErrors(value);
  const save = useMutation({
    mutationFn: async () => {
      if (value.link_days !== null) {
        const { count } = await apiGet<{ count: number }>("/admin/quotation-links/ending", {
          days: value.link_days,
        });
        const ask = endNowQuestion(count);
        const ok =
          count === 0 ||
          (await prompt({
            title: t(ask.title),
            description: t(ask.description),
            confirmText: t({ en: "Save and end links", bn: "সেভ করে লিংক বন্ধ করুন" }),
            cancelText: t({ en: "Go back", bn: "ফিরে যান" }),
          }));
        if (!ok) return false;
      }
      await apiPost("/admin/settings/quotations", { value });
      return true;
    },
    onSuccess: (done) => {
      if (!done) return;
      toast.success(t({ en: "Quotation setting saved", bn: "কোটেশনের সেটিং সেভ হয়েছে" }));
      qc.invalidateQueries({ queryKey: ["settings", "quotations"] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
  return (
    <Container className="divide-y p-0">
      <PageHeader
        title={{ en: "Quotation links", bn: "কোটেশনের লিংক" }}
        help={{
          en: "Optional. Each package builder quotation has a link that opens the package on the website; the QR code on its PDF opens the same link. You can also withdraw a single link on the Demand page, under Quotations.",
          bn: "ঐচ্ছিক। প্যাকেজ বিল্ডারের প্রতিটি কোটেশনের একটি লিংক থাকে, যা ওয়েবসাইটে প্যাকেজটি খোলে; PDF-এর QR কোডও একই লিংক খোলে। “চাহিদা” (Demand) পেজের “কোটেশন” অংশ থেকে একটি একটি করেও লিংক বন্ধ করা যায়।",
        }}
        langSwitch={false}
        level="h2"
      />
      {q.isError ? (
        <Text className="text-ui-fg-error px-6 py-4">{t(errorText(q.error))}</Text>
      ) : (
        <div className="flex flex-col gap-y-3 px-6 py-4">
          <div className="flex flex-wrap items-end gap-4">
            <div className="flex flex-col gap-y-1">
              <Label htmlFor="link_days">
                {t({
                  en: "Days a link works after the quotation expires",
                  bn: "কোটেশনের মেয়াদ শেষ হওয়ার পর লিংক যত দিন চলবে",
                })}
              </Label>
              <Input
                id="link_days"
                type="number"
                min={1}
                max={365}
                step={1}
                className="w-32"
                value={text}
                disabled={!canEdit}
                aria-invalid={!!errors.link_days}
                onChange={(e) => setText(e.target.value)}
              />
            </div>
            {canEdit && (
              <Button
                size="small"
                disabled={Object.keys(errors).length > 0 || !changed}
                isLoading={save.isPending}
                onClick={() => save.mutate()}
              >
                {t({ en: "Save", bn: "সেভ করুন" })}
              </Button>
            )}
          </div>
          {errors.link_days ? (
            <Text size="xsmall" className="text-ui-fg-error">
              {t(errors.link_days)}
            </Text>
          ) : (
            <Help
              en="Empty: links do not end by themselves. With a number, later quotations and those already sent end by it too. A new link made after the quotation expired counts from the day it was made. If you later enter more days or empty the field, ended links can work again; withdrawn links never do. Links that shoppers share themselves, and older links that are not only for one quotation, never end by this setting."
              bn="ফাঁকা রাখলে লিংক নিজে থেকে বন্ধ হয় না। দিন লিখলে তা আগে পাঠানো ও পরের সব কোটেশনের লিংকে কার্যকর হয়। কোটেশনের মেয়াদ শেষের পরে নতুন লিংক তৈরি করলে দিন গোনা হয় সেই তারিখ থেকে। পরে দিন বাড়ালে বা ঘরটি ফাঁকা করলে মেয়াদ শেষ হওয়া লিংক আবার কাজ করতে পারে; আপনার বন্ধ করা লিংক আর কখনো কাজ করবে না। গ্রাহকের নিজের শেয়ার করা লিংক এবং একাধিক কোটেশনের পুরোনো লিংক এই সেটিংয়ে বন্ধ হয় না।"
            />
          )}
        </div>
      )}
    </Container>
  );
}

/**
 * Stock and out-of-stock settings (#314, #323): the low-stock threshold (`stock`) and the two
 * customer forms on out-of-stock products (`demand`). Each has its own Save; both are audited
 * and reach the website at once.
 */
function StockSection({ canEdit }: { canEdit: boolean }) {
  const { t } = useLang();
  const qc = useQueryClient();
  const stockQ = useQuery({
    queryKey: ["settings", "stock"],
    queryFn: () => apiGet<{ value: StockSettings | null }>("/admin/settings/stock"),
  });
  const demandQ = useQuery({
    queryKey: ["settings", "demand"],
    queryFn: () => apiGet<{ value: DemandSettings | null }>("/admin/settings/demand"),
  });
  const savedStock = stockQ.data?.value ?? STOCK_DEFAULT;
  const savedDemand = demandQ.data?.value ?? DEMAND_DEFAULT;
  // The threshold and the listing order (issue 817) are one setting with two Save buttons: each
  // keeps its own edit, so one Save never sends the other's unsaved choice, and a refetch after a
  // save keeps an unsaved edit of the other field.
  const [stock, setStock] = useState<StockSettings>(STOCK_DEFAULT);
  const [listing, setListing] = useState<OutOfStockListing>("last");
  const lastSaved = useRef<StockSettings | null>(null);
  const [demand, setDemand] = useState<DemandSettings>(DEMAND_DEFAULT);
  useEffect(() => {
    if (!stockQ.data) return;
    const next = stockQ.data.value ?? STOCK_DEFAULT;
    const prev = lastSaved.current;
    lastSaved.current = next;
    // Follow the server only where the field still shows what was saved before.
    setStock((cur) =>
      !prev || cur.in_stock_min === prev.in_stock_min
        ? { in_stock_min: next.in_stock_min }
        : { in_stock_min: cur.in_stock_min },
    );
    setListing((cur) =>
      !prev || cur === (prev.out_of_stock_listing ?? "last")
        ? (next.out_of_stock_listing ?? "last")
        : cur,
    );
  }, [stockQ.data]);
  useEffect(() => {
    if (demandQ.data) setDemand(demandQ.data.value ?? DEMAND_DEFAULT);
  }, [demandQ.data]);
  const listingChanged = listing !== (savedStock.out_of_stock_listing ?? "last");
  const minChanged = stock.in_stock_min !== savedStock.in_stock_min;
  useUnsaved("stock", !!stockQ.data && (minChanged || listingChanged));
  useUnsaved("demand", !!demandQ.data && !same(demand, savedDemand));
  const errors = stockErrors(stock);
  const saveStock = useMutation({
    // The saved listing order goes with it, never an unsaved one.
    mutationFn: () =>
      apiPost("/admin/settings/stock", {
        value: { ...savedStock, in_stock_min: stock.in_stock_min },
      }),
    onSuccess: () => {
      toast.success(t({ en: "Stock setting saved", bn: "স্টক সেটিং সেভ হয়েছে" }));
      qc.invalidateQueries({ queryKey: ["settings", "stock"] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
  const min = stock.in_stock_min;
  const demandErr = demandErrors(demand);
  // The listing order is part of `stock`, but staff set it with the other out-of-stock choices:
  // that section's Save writes whichever of the two changed.
  const saveOutOfStock = useMutation({
    mutationFn: async () => {
      if (!same(demand, savedDemand)) await apiPost("/admin/settings/demand", { value: demand });
      if (listing !== (savedStock.out_of_stock_listing ?? "last")) {
        await apiPost("/admin/settings/stock", {
          value: { ...savedStock, out_of_stock_listing: listing },
        });
      }
    },
    onSuccess: () => {
      toast.success(t({ en: "Out-of-stock settings saved", bn: "স্টকে নেই সেটিং সেভ হয়েছে" }));
      qc.invalidateQueries({ queryKey: ["settings", "demand"] });
      qc.invalidateQueries({ queryKey: ["settings", "stock"] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
  const waitingMin = demand.waiting_count_min ?? 3;
  const listingOptions: { value: OutOfStockListing; label: Pair }[] = [
    {
      value: "last",
      label: { en: "Show them after the products in stock", bn: "স্টকে থাকা পণ্যের পরে দেখান" },
    },
    {
      value: "natural",
      label: {
        en: "Show them in the normal order (stock does not change the order)",
        bn: "সাধারণ ক্রমে দেখান (স্টক ক্রম বদলায় না)",
      },
    },
    {
      value: "hide",
      label: {
        en: "Hide them from category and brand pages",
        bn: "ক্যাটাগরি ও ব্র্যান্ড পেজ থেকে লুকান",
      },
    },
  ];
  const toggles: { key: "notify_me" | "product_requests"; label: Pair; help: Pair }[] = [
    {
      key: "notify_me",
      label: {
        en: "Show “Notify me” on out-of-stock products",
        bn: "স্টকে নেই এমন পণ্যে “স্টকে এলে জানান” দেখান",
      },
      help: {
        en: "Customers leave an email and get a message when the product is back in stock.",
        bn: "গ্রাহক ইমেইল দিয়ে রাখেন; পণ্য স্টকে এলে তাঁকে ইমেইলে জানানো হয়।",
      },
    },
    {
      key: "product_requests",
      label: {
        en: "Show the “Request this product” form",
        bn: "“পণ্যটির জন্য অনুরোধ করুন” ফর্ম দেখান",
      },
      help: {
        en: "Customers ask for a product and leave a phone number. Requests appear on the Demand page.",
        bn: "গ্রাহক পণ্য চেয়ে ফোন নম্বর দিয়ে রাখেন। অনুরোধগুলো চাহিদা পেজে দেখা যায়।",
      },
    },
  ];
  return (
    <>
      <Container className="divide-y p-0">
        <PageHeader
          title={{ en: "Low stock", bn: "স্টক সীমিত" }}
          help={{
            en: "Customers see In stock, Low stock or Out of stock. The exact count is shown only when stock is low (“Only N left”).",
            bn: "গ্রাহক স্টকে আছে, স্টক সীমিত বা স্টকে নেই দেখেন। সঠিক সংখ্যা দেখানো হয় শুধু স্টক সীমিত হলে (“মাত্র Nটি বাকি”)।",
          }}
          langSwitch={false}
          level="h2"
        />
        {stockQ.isError ? (
          <Text className="text-ui-fg-error px-6 py-4">{t(errorText(stockQ.error))}</Text>
        ) : (
          <div className="flex flex-col gap-y-3 px-6 py-4">
            <div className="flex flex-wrap items-end gap-4">
              <div className="flex flex-col gap-y-1">
                <Label htmlFor="in_stock_min">
                  {t({
                    en: "“In stock” from this many units",
                    bn: "কমপক্ষে এতগুলো থাকলে “স্টকে আছে”",
                  })}
                </Label>
                <Input
                  id="in_stock_min"
                  type="number"
                  min={1}
                  step={1}
                  className="w-32"
                  value={Number.isFinite(min) ? String(min) : ""}
                  disabled={!canEdit}
                  aria-invalid={!!errors.in_stock_min}
                  onChange={(e) =>
                    setStock({
                      in_stock_min: e.target.value === "" ? NaN : Number(e.target.value),
                    })
                  }
                />
              </div>
              {canEdit && (
                <Button
                  size="small"
                  disabled={Object.keys(errors).length > 0 || !minChanged}
                  isLoading={saveStock.isPending}
                  onClick={() => saveStock.mutate()}
                >
                  {t({ en: "Save", bn: "সেভ করুন" })}
                </Button>
              )}
            </div>
            {errors.in_stock_min ? (
              <Text size="xsmall" className="text-ui-fg-error">
                {t(errors.in_stock_min)}
              </Text>
            ) : (
              <Help {...thresholdHelp(min)} />
            )}
          </div>
        )}
      </Container>
      <Container className="divide-y p-0">
        <PageHeader
          title={{ en: "Out-of-stock products", bn: "স্টকে নেই এমন পণ্য" }}
          help={{
            en: "What customers can do on a product that is out of stock.",
            bn: "স্টকে না থাকা পণ্যের পেজে গ্রাহক কী করতে পারবেন।",
          }}
          langSwitch={false}
          level="h2"
        />
        {demandQ.isError ? (
          <Text className="text-ui-fg-error px-6 py-4">{t(errorText(demandQ.error))}</Text>
        ) : (
          <div className="flex flex-col gap-y-4 px-6 py-4">
            {toggles.map((x) => (
              <div key={x.key} className="flex items-center justify-between gap-x-4">
                <div>
                  <Label htmlFor={x.key}>{t(x.label)}</Label>
                  <Help {...x.help} />
                </div>
                <Switch
                  className="shrink-0"
                  id={x.key}
                  checked={demand[x.key]}
                  disabled={!canEdit}
                  onCheckedChange={(v) => setDemand({ ...demand, [x.key]: v })}
                />
              </div>
            ))}
            <div className="flex items-center justify-between gap-x-4">
              <div>
                <Label htmlFor="waiting_count">
                  {t({
                    en: "Show how many people are waiting",
                    bn: "কতজন অপেক্ষায় আছেন তা দেখান",
                  })}
                </Label>
                <Help
                  en="The product page says “N people are waiting for this”, counted from Notify me sign-ups. Only the number is shown, never who."
                  bn="পণ্যের পেজে লেখা থাকে “Nজন এই পণ্যের অপেক্ষায় আছেন”, “স্টকে এলে জানান” সাইন-আপ থেকে গোনা। শুধু সংখ্যা দেখানো হয়, কারা তা নয়।"
                />
              </div>
              <Switch
                className="shrink-0"
                id="waiting_count"
                checked={demand.waiting_count === true}
                disabled={!canEdit || !demand.notify_me}
                onCheckedChange={(v) => setDemand({ ...demand, waiting_count: v })}
              />
            </div>
            {demand.waiting_count === true && (
              <div className="flex flex-col gap-y-1">
                <Label htmlFor="waiting_count_min">
                  {t({
                    en: "Show it from this many people",
                    bn: "কমপক্ষে এতজন হলে দেখান",
                  })}
                </Label>
                <Input
                  id="waiting_count_min"
                  type="number"
                  min={2}
                  step={1}
                  className="w-32"
                  value={Number.isFinite(waitingMin) ? String(waitingMin) : ""}
                  disabled={!canEdit}
                  aria-invalid={!!demandErr.waiting_count_min}
                  onChange={(e) =>
                    setDemand({
                      ...demand,
                      waiting_count_min: e.target.value === "" ? NaN : Number(e.target.value),
                    })
                  }
                />
                {demandErr.waiting_count_min ? (
                  <Text size="xsmall" className="text-ui-fg-error">
                    {t(demandErr.waiting_count_min)}
                  </Text>
                ) : (
                  <Help
                    en="At least 2, so a page never says “1 person is waiting”."
                    bn="কমপক্ষে 2, যাতে কোনো পেজে “1 জন অপেক্ষায় আছেন” লেখা না থাকে।"
                  />
                )}
              </div>
            )}
            <div className="flex flex-col gap-y-1">
              <Label htmlFor="out_of_stock_listing">
                {t({
                  en: "Out-of-stock products in category and brand pages",
                  bn: "ক্যাটাগরি ও ব্র্যান্ড পেজে স্টকে নেই এমন পণ্য",
                })}
              </Label>
              <Select
                value={listing}
                disabled={!canEdit}
                onValueChange={(v) => setListing(v as OutOfStockListing)}
              >
                <Select.Trigger id="out_of_stock_listing" className="w-full max-w-md">
                  <Select.Value />
                </Select.Trigger>
                <Select.Content>
                  {listingOptions.map((o) => (
                    <Select.Item key={o.value} value={o.value}>
                      {t(o.label)}
                    </Select.Item>
                  ))}
                </Select.Content>
              </Select>
              <Help
                en="Only category and brand pages change. Hidden products still open from their link and still show in search, on the home page, in deals and in related products."
                bn="শুধু ক্যাটাগরি ও ব্র্যান্ড পেজ বদলায়। লুকানো পণ্য তার লিংকে খোলে, আর সার্চে, হোম পেজে, ডিলে ও সম্পর্কিত পণ্যে দেখা যায়।"
              />
            </div>
            {canEdit && (
              <div className="flex justify-end">
                <Button
                  size="small"
                  disabled={
                    Object.keys(demandErr).length > 0 ||
                    (same(demand, savedDemand) && !listingChanged)
                  }
                  isLoading={saveOutOfStock.isPending}
                  onClick={() => saveOutOfStock.mutate()}
                >
                  {t({ en: "Save", bn: "সেভ করুন" })}
                </Button>
              </div>
            )}
          </div>
        )}
      </Container>
    </>
  );
}

type Courier = { code: string; name: string };

/** Courier list from GET /admin/couriers (backend #702); "not yet" while it is not deployed. */
async function loadCouriers(): Promise<{ couriers: Courier[]; pending: boolean }> {
  try {
    const { couriers } = await apiGet<{ couriers: Courier[] }>("/admin/couriers");
    return { couriers: trackableCouriers(couriers), pending: false };
  } catch (err) {
    if (!isApiMissing(err)) throw err;
    return { couriers: [], pending: true };
  }
}

function CouriersSection({ canEdit }: { canEdit: boolean }) {
  const { t } = useLang();
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ["couriers"], queryFn: loadCouriers });
  const saved = useQuery({
    queryKey: ["settings", "couriers"],
    queryFn: () => apiGet<{ value: Couriers }>("/admin/settings/couriers"),
  });
  const [edits, setEdits] = useState<Record<string, string>>({});
  useEffect(() => {
    if (saved.data) setEdits({ ...saved.data.value.tracking_url_templates });
  }, [saved.data]);
  const value = couriersValue(edits);
  useUnsaved(
    "couriers",
    !!saved.data && !same(value, couriersValue(saved.data.value.tracking_url_templates)),
  );
  const errors = courierErrors(value);
  const save = useMutation({
    mutationFn: () => apiPost("/admin/settings/couriers", { value }),
    onSuccess: () => {
      toast.success(t({ en: "Tracking links saved", bn: "ট্র্যাকিং লিংক সেভ হয়েছে" }));
      qc.invalidateQueries({ queryKey: ["settings", "couriers"] });
      qc.invalidateQueries({ queryKey: ["couriers"] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
  const error = list.error ?? saved.error;
  return (
    <Container className="divide-y p-0">
      <PageHeader
        title={{ en: "Couriers", bn: "কুরিয়ার" }}
        help={{
          en: "Tracking link for each courier, so customers can follow their parcel. Use the courier's https link with {tracking_number} where the number goes. Leave a box empty if the courier has no tracking page.",
          bn: "প্রতিটি কুরিয়ারের ট্র্যাকিং লিংক, যাতে গ্রাহক পার্সেল ট্র্যাক করতে পারেন। কুরিয়ারের https লিংক দিন, নম্বরের জায়গায় {tracking_number} লিখুন। কুরিয়ারের ট্র্যাকিং পেজ না থাকলে ঘরটি ফাঁকা রাখুন।",
        }}
        langSwitch={false}
        level="h2"
      />
      {list.data?.pending && <ApiPending api="GET /admin/couriers" />}
      {error ? (
        <Text className="text-ui-fg-error px-6 py-4">{t(errorText(error))}</Text>
      ) : (
        list.data &&
        saved.data &&
        list.data.couriers.length > 0 && (
          <div className="flex flex-col gap-y-3 px-6 py-4">
            {list.data.couriers.map((c) => (
              <div key={c.code} className="flex flex-col gap-y-1">
                <Label htmlFor={`courier-${c.code}`}>{c.name}</Label>
                {canEdit ? (
                  <Input
                    id={`courier-${c.code}`}
                    type="url"
                    placeholder={t({
                      en: "e.g. https://courier.example/track/{tracking_number}",
                      bn: "যেমন: https://courier.example/track/{tracking_number}",
                    })}
                    value={edits[c.code] ?? ""}
                    aria-invalid={!!errors[c.code]}
                    onChange={(e) => setEdits({ ...edits, [c.code]: e.target.value })}
                  />
                ) : (
                  <Text size="small">
                    {edits[c.code] || t({ en: "No tracking link", bn: "ট্র্যাকিং লিংক নেই" })}
                  </Text>
                )}
                {errors[c.code] && (
                  <Text size="xsmall" className="text-ui-fg-error">
                    {t({
                      en: "Use an https link that contains {tracking_number}.",
                      bn: "https লিংক দিন, যার মধ্যে {tracking_number} আছে।",
                    })}
                  </Text>
                )}
              </div>
            ))}
            {!canEdit && (
              <Text size="small" className="text-ui-fg-subtle">
                {t({
                  en: "Only the Owner can change this.",
                  bn: "শুধু মালিক এটি বদলাতে পারেন।",
                })}
              </Text>
            )}
            {canEdit && (
              <div className="flex justify-end">
                <Button
                  size="small"
                  disabled={Object.keys(errors).length > 0}
                  isLoading={save.isPending}
                  onClick={() => save.mutate()}
                >
                  {t({ en: "Save tracking links", bn: "ট্র্যাকিং লিংক সেভ করুন" })}
                </Button>
              </div>
            )}
          </div>
        )
      )}
    </Container>
  );
}

type Integration = {
  slug: string;
  name: string;
  category?: string;
  configured: boolean;
  /** Permission needed to change this one; missing from a server older than this screen. */
  edit_requires?: string | null;
  fields: IntegrationField[];
  last_test_at?: string | null;
  last_test_ok?: boolean | null;
  last_test_message?: string | null;
};

function IntegrationCard({
  item,
  canEdit,
  locked,
}: {
  item: Integration;
  canEdit: boolean;
  locked: boolean;
}) {
  const { t } = useLang();
  const qc = useQueryClient();
  const [edits, setEdits] = useState<Record<string, string>>({});
  const body = integrationBody(item.fields, edits);
  useUnsaved(`integration.${item.slug}`, !!body);
  const prompt = usePrompt();
  const removeKey = useMutation({
    mutationFn: (f: IntegrationField) =>
      apiDelete(`/admin/integrations/${item.slug}/secrets/${f.key}`),
    onSuccess: (_res, f) => {
      toast.success(
        t({ en: `${f.label}: removed`, bn: `${f.label_bn ?? f.label}: মুছে ফেলা হয়েছে` }),
      );
      qc.invalidateQueries({ queryKey: ["integrations"] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
  const confirmRemoveKey = async (f: IntegrationField) => {
    const text = keyRemovalText(item, f);
    const ok = await prompt({
      title: t(text.title),
      description: t(text.description),
      confirmText: t({ en: "Remove key", bn: "কী মুছুন" }),
      cancelText: t({ en: "Cancel", bn: "বাতিল" }),
    });
    if (ok) removeKey.mutate(f);
  };
  const confirmSave = async () => {
    const text = clearingText(item, body!.values);
    const ok =
      !text ||
      (await prompt({
        title: t(text.title),
        description: t(text.description),
        confirmText: t({ en: "Save and stop it", bn: "সেভ করে বন্ধ করুন" }),
        cancelText: t({ en: "Cancel", bn: "বাতিল" }),
      }));
    if (ok) save.mutate();
  };
  const save = useMutation({
    mutationFn: () =>
      apiPost<{ access_sync?: "not_configured" | "unchanged" | "updated" | "failed" }>(
        `/admin/integrations/${item.slug}`,
        body!,
      ),
    onSuccess: (res) => {
      toast.success(t({ en: `${item.name} saved`, bn: `${item.name} সেভ হয়েছে` }));
      // Cloudflare Access staff sync runs on save: say whether Cloudflare took it.
      if (res?.access_sync === "failed") {
        toast.error(
          t({
            en: "Cloudflare refused the sync. Check the account ID, group ID and token permission.",
            bn: "Cloudflare সিঙ্ক নেয়নি। অ্যাকাউন্ট আইডি, গ্রুপ আইডি ও টোকেনের অনুমতি দেখুন।",
          }),
        );
      } else if (res?.access_sync === "updated" || res?.access_sync === "unchanged") {
        toast.success(
          t({
            en: "Staff emails are in step with Cloudflare Access",
            bn: "স্টাফদের ইমেইল Cloudflare Access-এর সঙ্গে মিলানো হয়েছে",
          }),
        );
      }
      setEdits({});
      qc.invalidateQueries({ queryKey: ["integrations"] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
  // "Test connection" (couriers): one harmless call with the saved keys; nothing is booked.
  const test = useMutation({
    mutationFn: () =>
      apiPost<{ integration: Integration }>(`/admin/integrations/${item.slug}/test`, {}),
    onSuccess: (res) => {
      if (res?.integration.last_test_ok) {
        toast.success(
          t({
            en: `${item.name} answered: the keys work`,
            bn: `${item.name} সাড়া দিয়েছে: কী ঠিক আছে`,
          }),
        );
      } else {
        toast.error(
          res?.integration.last_test_message ?? t({ en: "The test failed", bn: "টেস্ট ব্যর্থ হয়েছে" }),
        );
      }
      qc.invalidateQueries({ queryKey: ["integrations"] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
  return (
    <div className="flex flex-col gap-y-3 px-6 py-4">
      <div className="flex items-center gap-x-2">
        <Text weight="plus">{item.name}</Text>
        <Badge size="2xsmall" color={item.configured ? "green" : "orange"}>
          {item.configured
            ? t({ en: "Connected", bn: "সংযুক্ত" })
            : t({ en: "Not set up", bn: "সেট করা হয়নি" })}
        </Badge>
      </div>
      {locked && (
        <Text size="small" className="text-ui-fg-subtle">
          {t({
            en: "Only the Owner can change this: it affects access, security messages, payments or the cash that couriers collect.",
            bn: "শুধু মালিক এটি বদলাতে পারেন: এটি অ্যাক্সেস, নিরাপত্তার মেসেজ, পেমেন্ট বা কুরিয়ারের সংগ্রহ করা টাকায় প্রভাব ফেলে।",
          })}
        </Text>
      )}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {item.fields.map((f) => (
          <div key={f.key} className="flex flex-col gap-y-1">
            <Label htmlFor={`i-${item.slug}-${f.key}`}>
              {t({ en: f.label, bn: f.label_bn ?? f.label })}
              {f.required ? " *" : ""}
            </Label>
            {f.options?.length === 1 ? (
              // One allowed value: fixed by the card, saved with the other fields.
              <Text size="small">{f.options[0]}</Text>
            ) : !canEdit ? (
              <Text size="small">
                {f.value
                  ? optionName(item.category, f.key, f.value)
                    ? t(optionName(item.category, f.key, f.value)!)
                    : f.value
                  : "—"}
              </Text>
            ) : f.options ? (
              <Select
                value={edits[f.key] ?? f.value ?? ""}
                onValueChange={(v) => setEdits({ ...edits, [f.key]: v })}
              >
                <Select.Trigger id={`i-${item.slug}-${f.key}`}>
                  <Select.Value placeholder={t({ en: "Choose", bn: "নির্বাচন করুন" })} />
                </Select.Trigger>
                <Select.Content>
                  {f.options.map((o) => (
                    <Select.Item key={o} value={o}>
                      {optionName(item.category, f.key, o)
                        ? t(optionName(item.category, f.key, o)!)
                        : o}
                    </Select.Item>
                  ))}
                </Select.Content>
              </Select>
            ) : (
              <Input
                id={`i-${item.slug}-${f.key}`}
                type={f.secret ? "password" : "text"}
                autoComplete="off"
                placeholder={
                  f.secret && f.value
                    ? t({
                        en: `${f.value} (leave blank to keep)`,
                        bn: `${f.value} (আগেরটি রাখতে ফাঁকা রাখুন)`,
                      })
                    : ""
                }
                value={edits[f.key] ?? (f.secret ? "" : (f.value ?? ""))}
                onChange={(e) => setEdits({ ...edits, [f.key]: e.target.value })}
              />
            )}
            {canEdit && f.removal === "ok" && (
              <Button
                size="small"
                variant="transparent"
                className="text-ui-fg-error self-start"
                aria-label={t({
                  en: `Remove key: ${f.label}`,
                  bn: `কী মুছুন: ${f.label_bn ?? f.label}`,
                })}
                disabled={removeKey.isPending || save.isPending}
                onClick={() => void confirmRemoveKey(f)}
              >
                {t({ en: "Remove key", bn: "কী মুছুন" })}
              </Button>
            )}
            {canEdit && (f.removal === "switch_off" || f.removal === "in_use") && (
              <Text size="xsmall" className="text-ui-fg-subtle">
                {f.removal === "switch_off"
                  ? t({
                      en: "To remove this key, first switch this connection off and save.",
                      bn: "এই কী মুছতে আগে সংযোগটি বন্ধ করে সেভ করুন।",
                    })
                  : t({
                      en: "In use: save a new key to replace it. To remove it, first empty another required (*) text box and save; the connection then stops.",
                      bn: "এই কী ব্যবহার হচ্ছে: বদলাতে নতুন কী সেভ করুন। মুছতে হলে আগে অন্য একটি আবশ্যক (*) লেখার ঘর ফাঁকা করে সেভ করুন; তখন সংযোগটি বন্ধ হয়ে যাবে।",
                    })}
              </Text>
            )}
          </div>
        ))}
      </div>
      {testModeAtCheckout(item) && (
        <Text size="small" className="text-ui-fg-error">
          {t({
            en: "Test mode is on at checkout: orders look paid, but no real money arrives. Before customers order, set “Mode” to “Live” and enter the live keys, or switch “Show at checkout” off.",
            bn: "চেকআউটে টেস্ট মোড চালু আছে: অর্ডার পেইড দেখাবে, কিন্তু আসল টাকা আসবে না। গ্রাহক অর্ডার করার আগে “মোড” ঘরে “লাইভ” বেছে নিন এবং লাইভ কী দিন, অথবা “চেকআউটে দেখান” বন্ধ করুন।",
          })}
        </Text>
      )}
      {canEdit && item.category === "payments" && (
        <Text size="small" className="text-ui-fg-subtle">
          {t({
            en: "A new key must belong to the same merchant account: otherwise payments already started cannot be confirmed.",
            bn: "নতুন কী অবশ্যই একই মার্চেন্ট অ্যাকাউন্টের হতে হবে: না হলে শুরু হওয়া পেমেন্ট নিশ্চিত করা যাবে না।",
          })}
        </Text>
      )}
      {item.last_test_at && (
        <Text size="small" className={item.last_test_ok ? "" : "text-ui-fg-error"}>
          {item.last_test_ok
            ? t({ en: "Last test: the keys work", bn: "শেষ টেস্ট: কী ঠিক আছে" })
            : `${t({ en: "Last test failed:", bn: "শেষ টেস্ট ব্যর্থ:" })} ${item.last_test_message ?? ""}`}
        </Text>
      )}
      {canEdit && (
        <div className="flex justify-end gap-x-2">
          {item.category === "couriers" && item.configured && (
            <Button
              size="small"
              variant="secondary"
              disabled={!!body}
              isLoading={test.isPending}
              onClick={() => test.mutate()}
            >
              {t({ en: "Test connection", bn: "সংযোগ টেস্ট করুন" })}
            </Button>
          )}
          <Button
            size="small"
            disabled={!body}
            isLoading={save.isPending}
            onClick={() => void confirmSave()}
          >
            {t({ en: `Save ${item.name}`, bn: `${item.name} সেভ করুন` })}
          </Button>
        </div>
      )}
    </div>
  );
}

/** Integration keys; GET /admin/integrations comes with backend PR #679 (until then: "not yet"). */
async function loadIntegrations(): Promise<{ integrations: Integration[]; pending: boolean }> {
  try {
    const { integrations } = await apiGet<{ integrations: Integration[] }>("/admin/integrations");
    return { integrations, pending: false };
  } catch (err) {
    if (!isApiMissing(err)) throw err;
    return { integrations: [], pending: true };
  }
}

function IntegrationsSection({ canEdit }: { canEdit: boolean }) {
  const { t } = useLang();
  const { me } = usePermissions();
  const q = useQuery({ queryKey: ["integrations"], queryFn: loadIntegrations });
  return (
    <Container className="divide-y p-0">
      <PageHeader
        title={{ en: "Integrations", bn: "ইন্টিগ্রেশন" }}
        help={{
          en: "Keys are stored encrypted and never shown again. Leave a key blank to keep it.",
          bn: "কী এনক্রিপ্ট করে রাখা হয় এবং আর দেখানো হয় না। আগের কী রাখতে ঘরটি ফাঁকা রাখুন।",
        }}
        langSwitch={false}
        level="h2"
      />
      {q.data?.pending && <ApiPending api="GET /admin/integrations" />}
      {q.isError ? (
        <Text className="text-ui-fg-error px-6 py-4">{t(errorText(q.error))}</Text>
      ) : (
        q.data?.integrations.map((i) => {
          const locked = integrationLocked(me, i);
          return (
            <IntegrationCard key={i.slug} item={i} canEdit={canEdit && !locked} locked={locked} />
          );
        })
      )}
    </Container>
  );
}

/** Business & legal settings (#367): one place for every contact and legal detail. */
const BusinessSettingsPage = () => {
  const { t } = useLang();
  const prompt = usePrompt();
  const { me, isLoading } = usePermissions();
  const access = settingsAccess(me);
  const q = useQuery({
    queryKey: ["settings", "business"],
    queryFn: () => apiGet<{ value: BusinessSettings }>("/admin/settings/business"),
    enabled: access.view,
  });
  const [chosen, setChosen] = useState<string>();
  const [unsaved, setUnsaved] = useState<string[]>([]);
  const report = useCallback((key: string, on: boolean) => {
    setUnsaved((cur) =>
      cur.includes(key) === on ? cur : on ? [...cur, key] : cur.filter((k) => k !== key),
    );
  }, []);
  const dirty = unsaved.length > 0;

  const confirmLeave = () =>
    prompt({
      title: t({ en: "Leave without saving?", bn: "সেভ না করে চলে যাবেন?" }),
      description: t({
        en: "You have changes that are not saved. If you leave now, they are lost.",
        bn: "আপনার কিছু পরিবর্তন সেভ করা হয়নি। এখন চলে গেলে সেগুলো হারিয়ে যাবে।",
      }),
      confirmText: t({ en: "Leave without saving", bn: "সেভ না করে যান" }),
      cancelText: t({ en: "Stay here", bn: "এখানে থাকুন" }),
    });
  // Leaving for another admin page, and closing or reloading the tab (the browser's own warning).
  const blocker = useBlocker(dirty);
  useEffect(() => {
    if (blocker.state !== "blocked") return;
    void confirmLeave().then((ok) => (ok ? blocker.proceed() : blocker.reset()));
  }, [blocker.state]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  if (isLoading) return null;
  if (!access.view && !access.integrations) return <NoAccess />;

  const settingsView = !!me?.permissions.includes("settings.view");
  // One part at a time, each with its own Save; only the parts this role may open.
  const tabs: { key: string; label: Pair; content: ReactNode }[] = [
    {
      key: "details",
      label: { en: "Business details", bn: "ব্যবসার তথ্য" },
      content: access.view && q.data && (
        <BusinessForm
          initial={q.data.value}
          canEdit={access.edit}
          highlightsOnly={access.highlightsOnly}
        />
      ),
    },
    {
      key: "order_alerts",
      label: { en: "Order alerts", bn: "অর্ডার অ্যালার্ট" },
      content: settingsView && <OrderAlertsSection canEdit={access.orderAlerts} />,
    },
    {
      key: "stock",
      label: { en: "Stock", bn: "স্টক" },
      content: settingsView && <StockSection canEdit={access.edit} />,
    },
    {
      key: "pricing",
      label: { en: "Pricing", bn: "দাম" },
      content: settingsView && <PricingSection canEdit={access.pricing} />,
    },
    {
      key: "quotations",
      label: { en: "Quotations", bn: "কোটেশন" },
      content: settingsView && <QuotationsSection canEdit={access.edit} />,
    },
    { key: "tax", label: { en: "VAT", bn: "ভ্যাট" }, content: access.tax && <TaxSection /> },
    {
      key: "delivery",
      label: { en: "Delivery", bn: "ডেলিভারি" },
      content: settingsView && <DeliverySection canEdit={access.edit} />,
    },
    {
      key: "payments",
      label: { en: "Payments", bn: "পেমেন্ট" },
      content: settingsView && <Payments canEdit={access.edit} />,
    },
    {
      key: "couriers",
      label: { en: "Couriers", bn: "কুরিয়ার" },
      content: settingsView && <CouriersSection canEdit={access.couriers} />,
    },
    {
      key: "integrations",
      label: { en: "Integrations", bn: "ইন্টিগ্রেশন" },
      content: access.integrations && <IntegrationsSection canEdit={access.integrationsEdit} />,
    },
  ].filter((tab) => tab.content !== false);
  const tab = chosen ?? (access.view ? "details" : tabs[0]?.key);

  return (
    <UnsavedContext.Provider value={report}>
      <Tabs
        value={tab}
        onValueChange={async (next) => {
          if (!dirty || (await confirmLeave())) setChosen(next);
        }}
        className="flex flex-col gap-y-3"
      >
        <Container className="divide-y p-0">
          <PageHeader
            title={{ en: "Business & legal", bn: "ব্যবসা ও আইনি তথ্য" }}
            help={{
              en: "Contact details, address, hours and legal numbers. The website, emails and invoices read them from here.",
              bn: "যোগাযোগ, ঠিকানা, সময় ও আইনি নম্বর। ওয়েবসাইট, ইমেইল ও ইনভয়েস এখান থেকেই নেয়।",
            }}
          />
          {q.isError && <Text className="text-ui-fg-error px-6 py-4">{t(errorText(q.error))}</Text>}
          <div className="flex flex-wrap items-center justify-between gap-2 px-6 py-3">
            <Tabs.List className="flex-wrap">
              {tabs.map((x) => (
                <Tabs.Trigger key={x.key} value={x.key}>
                  {t(x.label)}
                </Tabs.Trigger>
              ))}
            </Tabs.List>
            {dirty && (
              <Badge size="2xsmall" color="orange" role="status">
                {t({ en: "Unsaved changes", bn: "পরিবর্তন সেভ হয়নি" })}
              </Badge>
            )}
          </div>
        </Container>
        {tabs.map((x) => (
          <Tabs.Content key={x.key} value={x.key} className="flex flex-col gap-y-3">
            {x.content}
          </Tabs.Content>
        ))}
      </Tabs>
    </UnsavedContext.Provider>
  );
};

export const config = defineRouteConfig({ label: "Business & legal", icon: BuildingStorefront });

export default BusinessSettingsPage;
