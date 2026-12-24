import { ArrowDownMini, ArrowUpMini } from "@medusajs/icons";
import {
  Badge,
  Button,
  Checkbox,
  Container,
  IconButton,
  Input,
  Label,
  Text,
  toast,
} from "@medusajs/ui";
import { BD_DIVISIONS } from "@technova/ui/geo";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Help, PageHeader } from "./notices";
import { useLang, type Text as Pair } from "../lib/i18n";
import { fileToBase64 } from "../lib/media";
import { apiGet, apiPost, errorText } from "../lib/sdk";
import { LOGO_ACCEPT, MAX_LOGO_BYTES } from "../lib/theme";
import {
  feeValue,
  hasFee,
  limitValue,
  moveMethod,
  paymentsErrors,
  paymentsValue,
  type PaymentRule,
  type PaymentsSettings,
} from "../lib/settings";

/** What each method is, for staff (the shopper sees the name set below). */
const METHOD_LABEL: Record<string, Pair> = {
  cod: {
    en: "Cash on delivery (home delivery only)",
    bn: "ক্যাশ অন ডেলিভারি (শুধু হোম ডেলিভারি)",
  },
  showroom: {
    en: "Pay at showroom (store pickup only)",
    bn: "শোরুমে পেমেন্ট (শুধু স্টোর পিকআপ)",
  },
  sslcommerz: {
    en: "SSLCOMMERZ (shown once switched on under Integrations)",
    bn: "SSLCOMMERZ (ইন্টিগ্রেশনে চালু করলে দেখাবে)",
  },
  bkash: {
    en: "bKash (shown once switched on under Integrations)",
    bn: "bKash (ইন্টিগ্রেশনে চালু করলে দেখাবে)",
  },
  nagad: {
    en: "Nagad (shown once switched on under Integrations)",
    bn: "Nagad (ইন্টিগ্রেশনে চালু করলে দেখাবে)",
  },
};

const DISTRICT_IDS = BD_DIVISIONS.flatMap((d) => d.districts.map((x) => x.id));

type PaymentLogoValue = NonNullable<PaymentRule["logo"]>;

/**
 * A method's logo on the checkout (issue 1115; Figma T-07 198:7760 "Gateway logo (uploaded in
 * admin)"): the official mark the gateway gives the shop, shown in a 30 px tile. Uploaded at once
 * to the media library; the checkout changes when the settings are saved. Empty = the built-in
 * icon.
 */
function PaymentLogo(props: {
  code: string;
  value: PaymentLogoValue | undefined;
  disabled: boolean;
  onChange: (logo: PaymentLogoValue | undefined) => void;
}) {
  const { t } = useLang();
  const upload = useMutation({
    mutationFn: async (file: File) =>
      apiPost<PaymentLogoValue>("/admin/settings/payments/logo", {
        code: props.code,
        filename: file.name,
        content: await fileToBase64(file),
      }),
    onSuccess: (logo) => props.onChange(logo),
    onError: (e) => toast.error(t(errorText(e))),
  });
  const id = `pay-${props.code}-logo`;
  return (
    <div className="flex flex-wrap items-center gap-3">
      <div className="border-ui-border-base bg-ui-bg-base flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border">
        {props.value ? (
          <img src={props.value.url} alt="" className="size-full object-contain" />
        ) : (
          <Text size="xsmall" className="text-ui-fg-subtle px-1 text-center">
            {t({ en: "Icon", bn: "আইকন" })}
          </Text>
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-y-1">
        <Label htmlFor={id} size="small">
          {t({ en: "Logo on the checkout", bn: "চেকআউটে লোগো" })}
        </Label>
        <Help
          en="The method's official logo, square works best. PNG, WebP or JPEG up to 2 MB. Empty = the built-in icon."
          bn="পদ্ধতির অফিশিয়াল লোগো, বর্গাকার হলে ভালো দেখায়। PNG, WebP বা JPEG, সর্বোচ্চ 2 MB। খালি = নিজস্ব আইকন।"
        />
        <div className="flex flex-wrap items-center gap-2">
          <input
            id={id}
            type="file"
            accept={LOGO_ACCEPT}
            disabled={props.disabled || upload.isPending}
            className="text-ui-fg-subtle text-xs"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              if (file.size > MAX_LOGO_BYTES) {
                toast.error(t({ en: "The logo is larger than 2 MB", bn: "লোগোটি 2 MB-এর বড়" }));
                return;
              }
              upload.mutate(file);
            }}
          />
          {props.value && !props.disabled && (
            <Button
              size="small"
              variant="transparent"
              type="button"
              onClick={() => props.onChange(undefined)}
            >
              {t({ en: "Use the built-in icon", bn: "নিজস্ব আইকন ব্যবহার করুন" })}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Admin → Payments (#494): the order the checkout lists the payment methods in, the name it
 * shows (EN + বাংলা), and when a method is offered: items total from / up to, and districts.
 * The online gateways also take the customer's fee in percent (issue 494).
 * Saved as the `payments` shop setting; the Store API and cart completion apply it at once.
 */
export function PaymentsSection({
  canEdit,
  onUnsaved,
}: {
  canEdit: boolean;
  /** Reports edits not yet saved (the page warns before they are dropped). */
  onUnsaved: (unsaved: boolean) => void;
}) {
  const { t, lang } = useLang();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["settings", "payments"],
    queryFn: () => apiGet<{ value: PaymentsSettings | null }>("/admin/settings/payments"),
  });
  const saved = paymentsValue(q.data?.value);
  const [value, setValue] = useState<PaymentsSettings>(saved);
  // Limits as typed, so an empty or half-typed field is not turned into a number too early.
  const [limits, setLimits] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    if (!q.data) return;
    const v = paymentsValue(q.data.value);
    setValue(v);
    setLimits(
      Object.fromEntries([
        ["pickup_hold_hours", v.pickup_hold_hours ? String(v.pickup_hold_hours) : ""],
        ...v.methods.flatMap((m) => [
          [`${m.code}.min_order`, m.min_order === null ? "" : String(m.min_order)],
          [`${m.code}.max_order`, m.max_order === null ? "" : String(m.max_order)],
          [`${m.code}.fee_percent`, m.fee_percent ? String(m.fee_percent) : ""],
        ]),
      ]),
    );
  }, [q.data]);

  const toSave: PaymentsSettings = {
    methods: value.methods.map((m) => ({
      ...m,
      min_order: limitValue(limits[`${m.code}.min_order`] ?? ""),
      max_order: limitValue(limits[`${m.code}.max_order`] ?? ""),
      fee_percent: hasFee(m.code) ? feeValue(limits[`${m.code}.fee_percent`] ?? "") : 0,
    })),
    pickup_hold_hours: limitValue(limits.pickup_hold_hours ?? ""),
  };
  const changed = !!q.data && JSON.stringify(toSave) !== JSON.stringify(saved);
  useEffect(() => onUnsaved(changed), [changed, onUnsaved]);
  useEffect(() => () => onUnsaved(false), [onUnsaved]);
  const errors = paymentsErrors(toSave);

  const save = useMutation({
    mutationFn: () => apiPost("/admin/settings/payments", { value: toSave }),
    onSuccess: () => {
      toast.success(t({ en: "Payment settings saved", bn: "পেমেন্ট সেটিং সেভ হয়েছে" }));
      qc.invalidateQueries({ queryKey: ["settings", "payments"] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });

  const update = (i: number, patch: Partial<PaymentRule>) =>
    setValue((v) => ({
      methods: v.methods.map((m, k) => (k === i ? { ...m, ...patch } : m)),
    }));
  const error = (i: number, field: string) => errors[`methods.${i}.${field}`];
  const minAboveMax = (i: number) => {
    const { min_order: min, max_order: max } = toSave.methods[i]!;
    return min !== null && max !== null && min > max;
  };

  return (
    <Container className="divide-y p-0">
      <PageHeader
        title={{ en: "Payment methods", bn: "পেমেন্ট পদ্ধতি" }}
        help={{
          en: "The order the checkout lists the payment methods in, the name it shows, and when each one is offered. Empty limits and no districts: always offered. The website and the order check use these at once.",
          bn: "চেকআউটে পেমেন্ট পদ্ধতিগুলো কোন ক্রমে দেখাবে, কী নামে দেখাবে এবং কখন দেখাবে। সীমা খালি ও কোনো জেলা না বাছলে: সবসময় দেখাবে। ওয়েবসাইট ও অর্ডার যাচাই সাথে সাথে এগুলো মানে।",
        }}
        langSwitch={false}
        level="h2"
      />
      {q.isError ? (
        <Text className="text-ui-fg-error px-6 py-4">{t(errorText(q.error))}</Text>
      ) : (
        <>
          {value.methods.map((m, i) => {
            const districts = m.districts.length;
            return (
              <div key={m.code} className="flex flex-col gap-y-3 px-6 py-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Badge size="2xsmall">{i + 1}</Badge>
                    <Text weight="plus">
                      {t(METHOD_LABEL[m.code] ?? { en: m.code, bn: m.code })}
                    </Text>
                  </div>
                  {canEdit && (
                    <div className="flex gap-1">
                      <IconButton
                        size="small"
                        variant="transparent"
                        disabled={i === 0}
                        aria-label={t({ en: "Move up", bn: "উপরে নিন" })}
                        onClick={() => setValue((v) => ({ methods: moveMethod(v.methods, i, -1) }))}
                      >
                        <ArrowUpMini />
                      </IconButton>
                      <IconButton
                        size="small"
                        variant="transparent"
                        disabled={i === value.methods.length - 1}
                        aria-label={t({ en: "Move down", bn: "নিচে নিন" })}
                        onClick={() => setValue((v) => ({ methods: moveMethod(v.methods, i, 1) }))}
                      >
                        <ArrowDownMini />
                      </IconButton>
                    </div>
                  )}
                </div>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {(["en", "bn"] as const).map((l) => (
                    <div key={l} className="flex flex-col gap-y-1">
                      <Label htmlFor={`pay-${m.code}-name-${l}`}>
                        {l === "en"
                          ? t({ en: "Name (English)", bn: "নাম (ইংরেজি)" })
                          : t({ en: "Name (বাংলা)", bn: "নাম (বাংলা)" })}
                      </Label>
                      <Input
                        id={`pay-${m.code}-name-${l}`}
                        value={m.name[l]}
                        disabled={!canEdit}
                        aria-invalid={!!error(i, `name.${l}`)}
                        onChange={(e) => update(i, { name: { ...m.name, [l]: e.target.value } })}
                      />
                      {error(i, `name.${l}`) && (
                        <Text size="xsmall" className="text-ui-fg-error">
                          {t(error(i, `name.${l}`)!)}
                        </Text>
                      )}
                    </div>
                  ))}
                  {(["min_order", "max_order"] as const).map((f) => (
                    <div key={f} className="flex flex-col gap-y-1">
                      <Label htmlFor={`pay-${m.code}-${f}`}>
                        {f === "min_order"
                          ? t({
                              en: "Offer from an order of (৳)",
                              bn: "যত টাকার অর্ডার থেকে দেখাবে (৳)",
                            })
                          : t({
                              en: "Offer up to an order of (৳)",
                              bn: "যত টাকার অর্ডার পর্যন্ত দেখাবে (৳)",
                            })}
                      </Label>
                      <Input
                        id={`pay-${m.code}-${f}`}
                        type="number"
                        min={1}
                        step={1}
                        placeholder={t({ en: "No limit", bn: "সীমা নেই" })}
                        value={limits[`${m.code}.${f}`] ?? ""}
                        disabled={!canEdit}
                        aria-invalid={!!error(i, f)}
                        onChange={(e) =>
                          setLimits((x) => ({ ...x, [`${m.code}.${f}`]: e.target.value }))
                        }
                      />
                      {error(i, f) && (
                        <Text size="xsmall" className="text-ui-fg-error">
                          {f === "max_order" && minAboveMax(i)
                            ? t({
                                en: "Must be at least the “from” amount",
                                bn: "“থেকে” পরিমাণের সমান বা বেশি হতে হবে",
                              })
                            : t(error(i, f)!)}
                        </Text>
                      )}
                    </div>
                  ))}
                  {m.code === "showroom" && (
                    <div className="flex flex-col gap-y-1">
                      <Label htmlFor="pay-pickup-hold">
                        {t({
                          en: "Hold an unpaid pickup order for (hours)",
                          bn: "পেমেন্ট না হওয়া পিকআপ অর্ডার যত ঘণ্টা রাখা হবে",
                        })}
                      </Label>
                      <Input
                        id="pay-pickup-hold"
                        type="number"
                        min={1}
                        max={720}
                        step={1}
                        placeholder={t({ en: "No limit", bn: "সীমা নেই" })}
                        value={limits.pickup_hold_hours ?? ""}
                        disabled={!canEdit}
                        aria-invalid={!!errors.pickup_hold_hours}
                        aria-describedby="pay-pickup-hold-help"
                        onChange={(e) =>
                          setLimits((x) => ({ ...x, pickup_hold_hours: e.target.value }))
                        }
                      />
                      {errors.pickup_hold_hours ? (
                        <Text size="xsmall" className="text-ui-fg-error">
                          {t(errors.pickup_hold_hours)}
                        </Text>
                      ) : (
                        <Text id="pay-pickup-hold-help" size="xsmall" className="text-ui-fg-subtle">
                          {t({
                            en: "1 to 720. After this many hours an unpaid pickup order that is not packed is cancelled, its stock is released and the customer is emailed. The hours count from when the order was placed, or from when you switched this on if that is later. Empty: never cancelled automatically.",
                            bn: "1 থেকে 720। এত ঘণ্টা পরে পেমেন্ট না হওয়া এবং প্যাক না হওয়া পিকআপ অর্ডার বাতিল হয়, স্টক ছেড়ে দেওয়া হয় এবং গ্রাহককে ইমেইল করা হয়। ঘণ্টা গোনা হয় অর্ডার করার সময় থেকে, অথবা এটি চালু করার সময় থেকে, যেটি পরে। খালি রাখলে: নিজে থেকে কখনো বাতিল হয় না।",
                          })}
                        </Text>
                      )}
                    </div>
                  )}
                  {hasFee(m.code) && (
                    <div className="flex flex-col gap-y-1">
                      <Label htmlFor={`pay-${m.code}-fee_percent`}>
                        {t({
                          en: "Fee to the customer (%)",
                          bn: "গ্রাহকের ফি (%)",
                        })}
                      </Label>
                      <Input
                        id={`pay-${m.code}-fee_percent`}
                        type="number"
                        min={0}
                        max={10}
                        step={0.01}
                        placeholder={t({ en: "No fee", bn: "ফি নেই" })}
                        value={limits[`${m.code}.fee_percent`] ?? ""}
                        disabled={!canEdit}
                        aria-invalid={!!error(i, "fee_percent")}
                        aria-describedby={`pay-${m.code}-fee-help`}
                        onChange={(e) =>
                          setLimits((x) => ({ ...x, [`${m.code}.fee_percent`]: e.target.value }))
                        }
                      />
                      {error(i, "fee_percent") ? (
                        <Text size="xsmall" className="text-ui-fg-error">
                          {t(error(i, "fee_percent")!)}
                        </Text>
                      ) : (
                        <Text
                          id={`pay-${m.code}-fee-help`}
                          size="xsmall"
                          className="text-ui-fg-subtle"
                        >
                          {t({
                            en: "0 to 10. Charged on items + delivery, rounded up to whole taka: 2 on a ৳10,000 order adds ৳200.",
                            bn: "0 থেকে 10। পণ্য + ডেলিভারির উপর, পূর্ণ টাকায় উপরে রাউন্ড করে: ৳10,000 অর্ডারে 2 দিলে ৳200 যোগ হয়।",
                          })}
                        </Text>
                      )}
                    </div>
                  )}
                </div>
                <PaymentLogo
                  code={m.code}
                  value={m.logo}
                  disabled={!canEdit}
                  onChange={(logo) => {
                    const next = { ...m };
                    if (logo) next.logo = logo;
                    else delete next.logo;
                    setValue((v) => ({ methods: v.methods.map((x, k) => (k === i ? next : x)) }));
                  }}
                />
                <div className="flex flex-col gap-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Text size="small">
                      {districts
                        ? t({
                            en: `Only for delivery to ${districts} of 64 districts`,
                            bn: `শুধু 64টির মধ্যে ${districts}টি জেলায় ডেলিভারিতে`,
                          })
                        : t({ en: "Every district", bn: "সব জেলা" })}
                    </Text>
                    <Button
                      size="small"
                      variant="transparent"
                      aria-expanded={open === m.code}
                      onClick={() => setOpen(open === m.code ? null : m.code)}
                    >
                      {open === m.code
                        ? t({ en: "Hide districts", bn: "জেলা লুকান" })
                        : t({ en: "Choose districts", bn: "জেলা বাছুন" })}
                    </Button>
                    {canEdit && districts > 0 && (
                      <Button
                        size="small"
                        variant="transparent"
                        onClick={() => update(i, { districts: [] })}
                      >
                        {t({ en: "All districts", bn: "সব জেলা" })}
                      </Button>
                    )}
                  </div>
                  {open === m.code && (
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
                      {BD_DIVISIONS.map((div) => (
                        <fieldset key={div.id} className="flex flex-col gap-y-1">
                          <legend className="txt-compact-small-plus">{div[lang]}</legend>
                          {div.districts.map((d) => {
                            const id = `pay-${m.code}-d-${d.id}`;
                            return (
                              <div key={d.id} className="flex items-center gap-x-2">
                                <Checkbox
                                  id={id}
                                  disabled={!canEdit}
                                  checked={m.districts.includes(d.id)}
                                  onCheckedChange={(on) =>
                                    update(i, {
                                      // Kept in the list's order, so the same choice saves the same.
                                      districts: on
                                        ? DISTRICT_IDS.filter(
                                            (x) => x === d.id || m.districts.includes(x),
                                          )
                                        : m.districts.filter((x) => x !== d.id),
                                    })
                                  }
                                />
                                <Label htmlFor={id} size="small">
                                  {d[lang]}
                                </Label>
                              </div>
                            );
                          })}
                        </fieldset>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
          <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4">
            <Help
              en="A fee is shown at checkout and charged with the online payment only; cash on delivery and pay at showroom never carry one. Free delivery and the limits above look at the order before the fee. The order check refuses a method these rules do not allow, whatever the page showed."
              bn="ফি চেকআউটে দেখায় এবং শুধু অনলাইন পেমেন্টে নেওয়া হয়; ক্যাশ অন ডেলিভারি ও শোরুমে পেমেন্টে কখনো ফি নেই। ফ্রি ডেলিভারি ও উপরের সীমা ফি ছাড়া অর্ডারের উপর ধরা হয়। এই নিয়মে যে পদ্ধতি চলে না, পেজে যা-ই দেখাক, অর্ডার যাচাই তা নেয় না।"
            />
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
        </>
      )}
    </Container>
  );
}
