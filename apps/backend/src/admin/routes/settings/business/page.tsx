import { defineRouteConfig } from "@medusajs/admin-sdk";
import { BuildingStorefront } from "@medusajs/icons";
import {
  Badge,
  Button,
  Container,
  Heading,
  Input,
  Label,
  Select,
  Switch,
  Text,
  Textarea,
  toast,
} from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { ApiPending, Help, NoAccess, PageHeader } from "../../../components/notices";
import { usePermissions } from "../../../lib/permissions";
import { apiGet, apiPost, errorMessage, isApiMissing } from "../../../lib/sdk";
import {
  businessErrors,
  fullWeek,
  integrationBody,
  orderAlertErrors,
  parseEmails,
  setPath,
  settingsAccess,
  taxErrors,
  type BusinessSettings,
  type IntegrationField,
  type OrderAlerts,
  type TaxSettings,
} from "../../../lib/settings";

const noRetryOn404 = (n: number, e: unknown) => !isApiMissing(e) && n < 2;
const DAY_NAMES = {
  sat: "Saturday · শনিবার",
  sun: "Sunday · রবিবার",
  mon: "Monday · সোমবার",
  tue: "Tuesday · মঙ্গলবার",
  wed: "Wednesday · বুধবার",
  thu: "Thursday · বৃহস্পতিবার",
  fri: "Friday · শুক্রবার",
} as const;
const PHONE_LABELS = ["sales", "support", "installation", "accounts", "other"] as const;
const MAX_HIGHLIGHTS = 4;

function get(obj: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], obj);
}

function Section(props: { title: string; en: string; bn: string; children: ReactNode }) {
  return (
    <Container className="divide-y p-0">
      <div className="px-6 py-4">
        <Heading level="h2">{props.title}</Heading>
        <Help en={props.en} bn={props.bn} />
      </div>
      <div className="grid grid-cols-1 gap-4 px-6 py-4 md:grid-cols-2">{props.children}</div>
    </Container>
  );
}

type FormCtx = {
  value: BusinessSettings;
  set: (path: string, v: unknown) => void;
  errors: Record<string, string>;
  disabled: boolean;
};

/**
 * One input bound to a dotted path. `optional` fields are saved as null when empty (the schema's
 * nullable fields); required text stays an empty string.
 */
function Field(props: {
  ctx: FormCtx;
  path: string;
  label: string;
  type?: "text" | "email" | "url" | "number";
  optional?: boolean;
  lang?: string;
  placeholder?: string;
  multiline?: boolean;
  disabled?: boolean;
}) {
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
      <Label htmlFor={id}>{props.label}</Label>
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
          {err}
        </Text>
      )}
    </div>
  );
}

/** One text in English and বাংলা. */
function L10nField(props: {
  ctx: FormCtx;
  path: string;
  label: string;
  multiline?: boolean;
  disabled?: boolean;
}) {
  return (
    <>
      <Field {...props} path={`${props.path}.en`} label={`${props.label} (English)`} />
      <Field {...props} path={`${props.path}.bn`} label={`${props.label} (বাংলা)`} lang="bn" />
    </>
  );
}

/** Address lines are stored per language: address.en.street, address.bn.street. */
function AddressField({ ctx, part }: { ctx: FormCtx; part: string }) {
  const label = part[0]!.toUpperCase() + part.slice(1);
  return (
    <>
      <Field ctx={ctx} path={`address.en.${part}`} label={`${label} (English)`} />
      <Field ctx={ctx} path={`address.bn.${part}`} label={`${label} (বাংলা)`} lang="bn" />
    </>
  );
}

function BusinessForm(props: {
  initial: BusinessSettings;
  canEdit: boolean;
  highlightsOnly: boolean;
}) {
  const { initial, canEdit, highlightsOnly } = props;
  const qc = useQueryClient();
  // Seven rows in week order from the start, so error indexes match the rows shown.
  const withWeek = (b: BusinessSettings) => ({ ...b, opening_hours: fullWeek(b.opening_hours) });
  const [value, setValue] = useState<BusinessSettings>(() => withWeek(initial));
  useEffect(() => setValue(withWeek(initial)), [initial]);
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
    mutationFn: () => apiPost("/admin/settings/business", { value }),
    onSuccess: () => {
      toast.success("Business details saved. The website updates within a minute.");
      qc.invalidateQueries({ queryKey: ["settings", "business"] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const phones = value.phones;
  const hours = value.opening_hours;
  const highlights = value.highlights;
  const canEditHighlights = canEdit || highlightsOnly;
  const errorCount = Object.keys(errors).length;

  return (
    <div className="flex flex-col gap-y-3">
      <Section
        title="Business"
        en="Names shown in the header, footer, emails and invoices."
        bn="হেডার, ফুটার, ইমেইল ও ইনভয়েসে যে নাম দেখায়।"
      >
        <L10nField ctx={ctx} path="trading_name" label="Shop name" />
        <Field ctx={ctx} path="legal_name" label="Legal name (as on the trade licence)" />
        <Field ctx={ctx} path="short_name" label="Short name" />
        <L10nField ctx={ctx} path="tagline" label="Tagline" />
      </Section>

      <Section
        title="Contact"
        en="Phone numbers, WhatsApp and emails customers see."
        bn="গ্রাহকরা যে ফোন নম্বর, হোয়াটসঅ্যাপ ও ইমেইল দেখেন।"
      >
        <Field ctx={ctx} path="hotline" label="Hotline (mobile)" placeholder="01XXXXXXXXX" />
        <Field ctx={ctx} path="whatsapp" label="WhatsApp" placeholder="01XXXXXXXXX" optional />
        <Field ctx={ctx} path="emails.info" label="Email: general" type="email" optional />
        <Field ctx={ctx} path="emails.sales" label="Email: sales" type="email" optional />
        <Field ctx={ctx} path="emails.support" label="Email: support" type="email" optional />
        <Field ctx={ctx} path="domain" label="Website domain" placeholder="example.com" />
        {phones.map((p, i) => (
          <div key={i} className="flex items-end gap-x-2 md:col-span-2">
            <div className="flex w-48 flex-col gap-y-1">
              <Label>Phone for</Label>
              <Select
                value={p.label}
                disabled={!canEdit}
                onValueChange={(v) => ctx.set(`phones.${i}.label`, v)}
              >
                <Select.Trigger aria-label="Phone for">
                  <Select.Value />
                </Select.Trigger>
                <Select.Content>
                  {PHONE_LABELS.map((l) => (
                    <Select.Item key={l} value={l}>
                      {l[0]!.toUpperCase() + l.slice(1)}
                    </Select.Item>
                  ))}
                </Select.Content>
              </Select>
            </div>
            <div className="flex-1">
              <Field ctx={ctx} path={`phones.${i}.number`} label="Number" />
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
                Remove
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
              Add phone number
            </Button>
          </div>
        )}
      </Section>

      <Section
        title="Address"
        en="Showroom address in English and বাংলা, and the map pin."
        bn="শোরুমের ঠিকানা ইংরেজি ও বাংলায়, এবং ম্যাপের অবস্থান।"
      >
        {(["shop", "floor", "building", "street", "area", "city", "postcode"] as const).map((k) => (
          <AddressField key={k} ctx={ctx} part={k} />
        ))}
        <Field ctx={ctx} path="address.country" label="Country code" placeholder="BD" />
        <Field ctx={ctx} path="address.maps_url" label="Google Maps link" type="url" optional />
        <Field ctx={ctx} path="address.lat" label="Latitude" type="number" optional />
        <Field ctx={ctx} path="address.lng" label="Longitude" type="number" optional />
      </Section>

      <Section
        title="Opening hours"
        en="Shown on the contact page and in Google results."
        bn="যোগাযোগ পাতায় ও গুগলের ফলাফলে দেখায়।"
      >
        {hours.map((h, i) => {
          const set = (patch: object) =>
            ctx.set(
              "opening_hours",
              hours.map((x, j) => (j === i ? { ...x, ...patch } : x)),
            );
          return (
            <div key={h.day} className="flex flex-wrap items-center gap-2 md:col-span-2">
              <Text size="small" className="w-48">
                {DAY_NAMES[h.day]}
              </Text>
              <Switch
                checked={!h.closed}
                disabled={!canEdit}
                onCheckedChange={(open) => set({ closed: !open })}
                aria-label={`Open on ${h.day}`}
              />
              {h.closed ? (
                <Badge size="2xsmall">Closed · বন্ধ</Badge>
              ) : (
                <>
                  <Input
                    type="time"
                    className="w-32"
                    value={h.open ?? ""}
                    disabled={!canEdit}
                    onChange={(e) => set({ open: e.target.value || null })}
                    aria-label={`Opens on ${h.day}`}
                  />
                  <Input
                    type="time"
                    className="w-32"
                    value={h.close ?? ""}
                    disabled={!canEdit}
                    onChange={(e) => set({ close: e.target.value || null })}
                    aria-label={`Closes on ${h.day}`}
                  />
                </>
              )}
              {errors[`opening_hours.${i}`] && (
                <Text size="xsmall" className="text-ui-fg-error">
                  {errors[`opening_hours.${i}`]}
                </Text>
              )}
            </div>
          );
        })}
        <L10nField ctx={ctx} path="holiday_note" label="Holiday note" />
      </Section>

      <Section
        title="Social links"
        en="Full links, starting with https://"
        bn="পূর্ণ লিংক দিন, https:// দিয়ে শুরু।"
      >
        {(["facebook", "youtube", "instagram", "tiktok", "linkedin"] as const).map((k) => (
          <Field
            key={k}
            ctx={ctx}
            path={`social.${k}`}
            label={k[0]!.toUpperCase() + k.slice(1)}
            type="url"
            optional
          />
        ))}
      </Section>

      <Section
        title="Legal"
        en="Printed on invoices and the website footer."
        bn="ইনভয়েস ও ওয়েবসাইটের ফুটারে ছাপা হয়।"
      >
        <Field ctx={ctx} path="legal.trade_licence" label="Trade licence no." optional />
        <Field ctx={ctx} path="legal.tin" label="TIN (12 digits)" optional />
        <Field ctx={ctx} path="legal.bin" label="BIN, VAT registration (9 or 13 digits)" optional />
        <Field ctx={ctx} path="legal.dbid" label="DBID" optional />
      </Section>

      <Section
        title="Support"
        en="Support hours and the short return policy."
        bn="সাপোর্টের সময় ও সংক্ষিপ্ত রিটার্ন নীতি।"
      >
        <Field
          ctx={ctx}
          path="support.hours"
          label="Support hours"
          placeholder="10am–8pm, Sat–Thu"
        />
        <div />
        <L10nField
          ctx={ctx}
          path="support.return_policy_summary"
          label="Return policy summary"
          multiline
        />
      </Section>

      <Section
        title="Highlights"
        en="Up to 4 short promises in the footer, e.g. “Official warranty”. Only write what the shop really offers."
        bn="ফুটারে সর্বোচ্চ 4টি ছোট প্রতিশ্রুতি। দোকান যা সত্যিই দেয় শুধু তা-ই লিখুন।"
      >
        {highlights.map((_, i) => (
          <div key={i} className="flex items-end gap-x-2 md:col-span-2">
            <div className="grid flex-1 grid-cols-1 gap-2 md:grid-cols-2">
              <L10nField
                ctx={ctx}
                path={`highlights.${i}`}
                label={`Highlight ${i + 1}`}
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
                Remove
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
              Add highlight
            </Button>
          </div>
        )}
      </Section>

      {canEditHighlights && (
        <Container className="flex items-center justify-between px-6 py-4">
          <Text size="small" className={errorCount ? "text-ui-fg-error" : "text-ui-fg-subtle"}>
            {errorCount
              ? `Fix ${errorCount} field(s) above before saving.`
              : "Changes show on the website within a minute."}
          </Text>
          <Button
            disabled={errorCount > 0}
            isLoading={save.isPending}
            onClick={() => save.mutate()}
          >
            Save business details
          </Button>
        </Container>
      )}
    </div>
  );
}

function OrderAlertsSection({ canEdit }: { canEdit: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["settings", "order_alerts"],
    queryFn: () => apiGet<{ value: OrderAlerts }>("/admin/settings/order_alerts"),
    retry: noRetryOn404,
  });
  const [text, setText] = useState("");
  useEffect(() => q.data && setText(q.data.value.emails.join("\n")), [q.data]);
  const value = { emails: parseEmails(text) };
  const error = orderAlertErrors(value);
  const save = useMutation({
    mutationFn: () => apiPost("/admin/settings/order_alerts", { value }),
    onSuccess: () => {
      toast.success("Order alert recipients saved");
      qc.invalidateQueries({ queryKey: ["settings", "order_alerts"] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Container className="divide-y p-0">
      <div className="px-6 py-4">
        <Heading level="h2">New-order alerts</Heading>
        <Help
          en="Staff emails that get a message for every new order (one per line, up to 10)."
          bn="প্রতিটি নতুন অর্ডারে যে কর্মীদের ইমেইল যাবে (প্রতি লাইনে একটি, সর্বোচ্চ 10টি)।"
        />
      </div>
      {q.isError && isApiMissing(q.error) ? (
        <ApiPending api="/admin/settings/order_alerts" />
      ) : (
        <div className="flex flex-col gap-y-2 px-6 py-4">
          <Textarea
            aria-label="Order alert emails"
            rows={4}
            value={text}
            disabled={!canEdit}
            onChange={(e) => setText(e.target.value)}
          />
          {error && text.trim() !== "" && (
            <Text size="xsmall" className="text-ui-fg-error">
              {error}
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
                Save alert emails
              </Button>
            </div>
          )}
        </div>
      )}
    </Container>
  );
}

function TaxSection() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["settings", "tax"],
    queryFn: () => apiGet<{ value: TaxSettings }>("/admin/settings/tax"),
    retry: noRetryOn404,
  });
  const [t, setT] = useState<TaxSettings>({ vat_rate_pct: 0, prices_include_tax: true });
  useEffect(() => q.data && setT(q.data.value), [q.data]);
  const errors = taxErrors(t);
  const save = useMutation({
    mutationFn: () => apiPost("/admin/settings/tax", { value: t }),
    onSuccess: () => {
      toast.success("VAT saved");
      qc.invalidateQueries({ queryKey: ["settings", "tax"] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Container className="divide-y p-0">
      <div className="px-6 py-4">
        <Heading level="h2">VAT (Owner only)</Heading>
        <Help
          en="Ask your accountant before changing. Applies to new orders."
          bn="বদলানোর আগে হিসাবরক্ষকের সঙ্গে কথা বলুন। নতুন অর্ডারে প্রযোজ্য।"
        />
      </div>
      {q.isError && isApiMissing(q.error) ? (
        <ApiPending api="/admin/settings/tax" />
      ) : (
        <div className="flex flex-wrap items-end gap-4 px-6 py-4">
          <div className="flex flex-col gap-y-1">
            <Label htmlFor="vat">VAT rate (%)</Label>
            <Input
              id="vat"
              type="number"
              className="w-32"
              value={String(t.vat_rate_pct)}
              onChange={(e) => setT({ ...t, vat_rate_pct: Number(e.target.value) })}
            />
            {errors.vat_rate_pct && (
              <Text size="xsmall" className="text-ui-fg-error">
                {errors.vat_rate_pct}
              </Text>
            )}
          </div>
          <div className="flex items-center gap-x-2">
            <Switch
              id="incl"
              checked={t.prices_include_tax}
              onCheckedChange={(v) => setT({ ...t, prices_include_tax: v })}
            />
            <Label htmlFor="incl">Prices already include VAT</Label>
          </div>
          <Button
            size="small"
            disabled={Object.keys(errors).length > 0}
            isLoading={save.isPending}
            onClick={() => save.mutate()}
          >
            Save VAT
          </Button>
        </div>
      )}
    </Container>
  );
}

type Integration = {
  slug: string;
  name: string;
  configured: boolean;
  fields: IntegrationField[];
};

function IntegrationCard({ item, canEdit }: { item: Integration; canEdit: boolean }) {
  const qc = useQueryClient();
  const [edits, setEdits] = useState<Record<string, string>>({});
  const body = integrationBody(item.fields, edits);
  const save = useMutation({
    mutationFn: () => apiPost(`/admin/integrations/${item.slug}`, body!),
    onSuccess: () => {
      toast.success(`${item.name} saved`);
      setEdits({});
      qc.invalidateQueries({ queryKey: ["integrations"] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <div className="flex flex-col gap-y-3 px-6 py-4">
      <div className="flex items-center gap-x-2">
        <Text weight="plus">{item.name}</Text>
        <Badge size="2xsmall" color={item.configured ? "green" : "orange"}>
          {item.configured ? "Connected · সংযুক্ত" : "Not set up · চালু হয়নি"}
        </Badge>
      </div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {item.fields.map((f) => (
          <div key={f.key} className="flex flex-col gap-y-1">
            <Label htmlFor={`i-${item.slug}-${f.key}`}>
              {f.label}
              {f.required ? " *" : ""}
            </Label>
            {canEdit ? (
              <Input
                id={`i-${item.slug}-${f.key}`}
                type={f.secret ? "password" : "text"}
                autoComplete="off"
                placeholder={f.secret ? (f.value ? `${f.value} (leave blank to keep)` : "") : ""}
                value={edits[f.key] ?? (f.secret ? "" : (f.value ?? ""))}
                onChange={(e) => setEdits({ ...edits, [f.key]: e.target.value })}
              />
            ) : (
              <Text size="small">{f.value ?? "—"}</Text>
            )}
          </div>
        ))}
      </div>
      {canEdit && (
        <div className="flex justify-end">
          <Button
            size="small"
            disabled={!body}
            isLoading={save.isPending}
            onClick={() => save.mutate()}
          >
            Save {item.name}
          </Button>
        </div>
      )}
    </div>
  );
}

function IntegrationsSection({ canEdit }: { canEdit: boolean }) {
  const q = useQuery({
    queryKey: ["integrations"],
    queryFn: () => apiGet<{ integrations: Integration[] }>("/admin/integrations"),
    retry: noRetryOn404,
  });
  return (
    <Container className="divide-y p-0">
      <div className="px-6 py-4">
        <Heading level="h2">Integrations</Heading>
        <Help
          en="Keys are stored encrypted and never shown again. Leave a key blank to keep it."
          bn="কী এনক্রিপ্ট করে রাখা হয় এবং আর দেখানো হয় না। আগের কী রাখতে ঘরটি ফাঁকা রাখুন।"
        />
      </div>
      {q.isError ? (
        isApiMissing(q.error) ? (
          <ApiPending api="/admin/integrations" />
        ) : (
          <Text className="text-ui-fg-error px-6 py-4">{errorMessage(q.error)}</Text>
        )
      ) : (
        q.data?.integrations.map((i) => <IntegrationCard key={i.slug} item={i} canEdit={canEdit} />)
      )}
    </Container>
  );
}

/** Business & legal settings (#367): one place for every contact and legal detail. */
const BusinessSettingsPage = () => {
  const { me, isLoading } = usePermissions();
  const access = settingsAccess(me);
  const q = useQuery({
    queryKey: ["settings", "business"],
    queryFn: () => apiGet<{ value: BusinessSettings }>("/admin/settings/business"),
    enabled: access.view,
    retry: noRetryOn404,
  });
  if (isLoading) return null;
  if (!access.view && !access.integrations) return <NoAccess />;

  return (
    <div className="flex flex-col gap-y-3">
      <Container className="p-0">
        <PageHeader
          title="Business & legal"
          en="Contact details, address, hours and legal numbers. The website, emails and invoices read them from here."
          bn="যোগাযোগ, ঠিকানা, সময় ও আইনি নম্বর। ওয়েবসাইট, ইমেইল ও ইনভয়েস এখান থেকেই নেয়।"
        />
        {q.isError &&
          (isApiMissing(q.error) ? (
            <ApiPending api="/admin/settings/business" />
          ) : (
            <Text className="text-ui-fg-error px-6 py-4">{errorMessage(q.error)}</Text>
          ))}
      </Container>
      {q.data && (
        <BusinessForm
          initial={q.data.value}
          canEdit={access.edit}
          highlightsOnly={access.highlightsOnly}
        />
      )}
      {me?.permissions.includes("settings.view") && <OrderAlertsSection canEdit={access.edit} />}
      {access.tax && <TaxSection />}
      {access.integrations && <IntegrationsSection canEdit={access.integrationsEdit} />}
    </div>
  );
};

export const config = defineRouteConfig({ label: "Business & legal", icon: BuildingStorefront });

export default BusinessSettingsPage;
