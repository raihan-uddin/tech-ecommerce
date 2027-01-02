import { defineRouteConfig } from "@medusajs/admin-sdk";
import { Envelope } from "@medusajs/icons";
import {
  Badge,
  Button,
  Container,
  InlineTip,
  Input,
  Label,
  Select,
  Switch,
  Text,
  Textarea,
  toast,
} from "@medusajs/ui";
import {
  BODY_MAX,
  CHANNEL_LABELS,
  EVENT_HAS_SENDER,
  EVENT_LABELS,
  EVENT_VARIABLES,
  NOTIFICATION_CHANNELS,
  NOTIFICATION_EVENTS,
  REVIEW_REQUEST_DAYS,
  SUBJECT_MAX,
  notificationsSettingsSchema,
  previewNotification,
  reviewRequestDays,
  variableProblem,
  type NotificationChannel,
  type NotificationEvent,
  type NotificationsSettings,
  type OtherAddress,
} from "@technova/clients/notifications";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { NoAccess, PageHeader } from "../../../components/notices";
import { useLang, type Text as Pair } from "../../../lib/i18n";
import {
  draftFromSaved,
  notificationsToSave,
  resetEvent,
  type ChannelDraft,
  type NotificationDraft,
} from "../../../lib/notifications";
import { usePermissions } from "../../../lib/permissions";
import { apiGet, apiPost, errorText } from "../../../lib/sdk";

// Settings → Notifications (issue 368). One shop setting, events × email / SMS / push.
// SMS and push have no provider: the switch and the template are kept, and nothing is delivered.

const SAME = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function Field(props: {
  id: string;
  label: string;
  lang: "en" | "bn";
  value: string;
  maxLength: number;
  disabled: boolean;
  rows?: number;
  onChange: (value: string) => void;
  problem: string | null;
}) {
  return (
    <div className="flex flex-col gap-y-1">
      <Label htmlFor={props.id} size="small">
        {props.label}
      </Label>
      {props.rows ? (
        <Textarea
          id={props.id}
          lang={props.lang}
          rows={props.rows}
          maxLength={props.maxLength}
          disabled={props.disabled}
          value={props.value}
          aria-invalid={!!props.problem}
          onChange={(e) => props.onChange(e.target.value)}
        />
      ) : (
        <Input
          id={props.id}
          size="small"
          lang={props.lang}
          maxLength={props.maxLength}
          disabled={props.disabled}
          value={props.value}
          aria-invalid={!!props.problem}
          onChange={(e) => props.onChange(e.target.value)}
        />
      )}
      {props.problem && (
        <Text size="xsmall" className="text-ui-fg-error">
          {props.problem}
        </Text>
      )}
    </div>
  );
}

function ChannelEditor(props: {
  event: NotificationEvent;
  channel: NotificationChannel;
  draft: ChannelDraft;
  disabled: boolean;
  onChange: (next: ChannelDraft) => void;
}) {
  const { t } = useLang();
  const { event, channel, draft } = props;
  const row = draft[channel];
  const previewSaved: NotificationsSettings = {
    templates: { [event]: { [channel]: row } },
  };
  const setEnabled = (enabled: boolean) =>
    props.onChange({ ...draft, [channel]: { ...row, enabled } });
  const setText = (which: "subject" | "body", lang: "en" | "bn", value: string) => {
    if (channel !== "email" && which === "subject") return;
    const current = row as ChannelDraft["email"];
    const next = { ...current, [which]: { ...current[which], [lang]: value } };
    props.onChange({ ...draft, [channel]: next });
  };
  return (
    <fieldset className="border-ui-border-base flex flex-col gap-y-3 rounded-lg border p-4">
      <legend className="px-1">
        <Text weight="plus" size="small">
          {t(CHANNEL_LABELS[channel])}
        </Text>
      </legend>
      <div className="flex items-center gap-x-2">
        <Switch
          className="shrink-0"
          id={`${event}-${channel}-on`}
          checked={row.enabled}
          disabled={props.disabled}
          onCheckedChange={setEnabled}
        />
        <Label htmlFor={`${event}-${channel}-on`}>{t({ en: "Send this", bn: "এটি পাঠান" })}</Label>
      </div>
      {channel === "email" &&
        (["en", "bn"] as const).map((lang) => (
          <Field
            key={`subject-${lang}`}
            id={`${event}-subject-${lang}`}
            label={t({
              en: `Subject (${lang === "en" ? "English" : "Bangla"})`,
              bn: `বিষয় (${lang === "en" ? "ইংরেজি" : "বাংলা"})`,
            })}
            lang={lang}
            value={(row as ChannelDraft["email"]).subject[lang]}
            maxLength={SUBJECT_MAX}
            disabled={props.disabled}
            problem={variableProblem(event, (row as ChannelDraft["email"]).subject[lang])}
            onChange={(value) => setText("subject", lang, value)}
          />
        ))}
      {(["en", "bn"] as const).map((lang) => (
        <Field
          key={`body-${lang}`}
          id={`${event}-${channel}-body-${lang}`}
          label={t({
            en: `Message (${lang === "en" ? "English" : "Bangla"})`,
            bn: `বার্তা (${lang === "en" ? "ইংরেজি" : "বাংলা"})`,
          })}
          lang={lang}
          rows={4}
          value={row.body[lang]}
          maxLength={BODY_MAX}
          disabled={props.disabled}
          problem={variableProblem(event, row.body[lang])}
          onChange={(value) => setText("body", lang, value)}
        />
      ))}
      <Preview event={event} channel={channel} saved={previewSaved} />
    </fieldset>
  );
}

function Preview(props: {
  event: NotificationEvent;
  channel: NotificationChannel;
  saved: NotificationsSettings;
}) {
  const { t } = useLang();
  const [lang, setLang] = useState<"en" | "bn">("bn");
  const preview = previewNotification(props.saved, props.event, props.channel, lang);
  const segments = preview.segments;
  return (
    <div className="flex flex-col gap-y-2">
      <div className="flex items-center justify-between gap-2">
        <Text size="small" weight="plus">
          {t({ en: "Preview", bn: "প্রিভিউ" })}
        </Text>
        <Select value={lang} onValueChange={(v) => setLang(v as "en" | "bn")}>
          <Select.Trigger
            className="w-28"
            aria-label={t({ en: "Preview language", bn: "প্রিভিউয়ের ভাষা" })}
          >
            <Select.Value />
          </Select.Trigger>
          <Select.Content>
            <Select.Item value="en">English</Select.Item>
            <Select.Item value="bn">বাংলা</Select.Item>
          </Select.Content>
        </Select>
      </div>
      <div lang={lang} className="bg-ui-bg-subtle flex flex-col gap-y-1 rounded-md p-3">
        {props.channel === "email" && (
          <Text size="small" weight="plus">
            {preview.subject || "—"}
          </Text>
        )}
        <Text size="small" className="whitespace-pre-wrap">
          {preview.text || t({ en: "Nothing to preview.", bn: "প্রিভিউ করার মতো কিছু নেই।" })}
        </Text>
      </div>
      {segments && (
        <Text size="xsmall" className="text-ui-fg-subtle">
          {t({ en: "Estimate", bn: "আনুমানিক" })}
          {" · "}
          {segments.encoding === "ucs2" ? "UCS-2" : "GSM-7"}
          {" · "}
          {segments.length} {t({ en: "characters", bn: "অক্ষর" })}
          {" · "}
          {segments.segments} {t({ en: "SMS", bn: "এসএমএস" })}
          {segments.segments > 0
            ? ` · ${segments.limit} ${t({ en: "per SMS", bn: "প্রতি এসএমএস" })}`
            : ""}
        </Text>
      )}
    </div>
  );
}

const NotificationsPage = () => {
  const { t } = useLang();
  const { can, isLoading } = usePermissions();
  const qc = useQueryClient();
  const canView = can("settings.view");
  const canEdit = can("settings.edit");
  const [event, setEvent] = useState<NotificationEvent>("order_placed");
  const [draft, setDraft] = useState<NotificationDraft | null>(null);
  const stored = useQuery({
    queryKey: ["settings", "notifications"],
    queryFn: () =>
      apiGet<{ value: NotificationsSettings | null; other_addresses?: OtherAddress[] }>(
        "/admin/settings/notifications",
      ),
    enabled: canView,
  });
  // Days between delivery and the review request (issue 559); null = as saved.
  const [days, setDays] = useState<number | null>(null);
  const savedDays = reviewRequestDays(stored.data?.value);
  const form = draft ?? draftFromSaved(stored.data?.value);
  const toSave = notificationsToSave(form, days ?? savedDays);
  const savedNow = notificationsToSave(draftFromSaved(stored.data?.value), savedDays);
  const dirty = !SAME(toSave, savedNow);
  const check = notificationsSettingsSchema.safeParse(toSave);
  const save = useMutation({
    mutationFn: () => apiPost("/admin/settings/notifications", { value: toSave }),
    onSuccess: () => {
      toast.success(t({ en: "Notifications saved.", bn: "নোটিফিকেশন সেভ হয়েছে।" }));
      setDraft(null);
      setDays(null);
      void qc.invalidateQueries({ queryKey: ["settings", "notifications"] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });

  if (isLoading) return null;
  if (!canView) return <NoAccess />;

  const variables = EVENT_VARIABLES[event].map((name) => `{${name}}`).join(", ");
  const title: Pair = { en: "Notifications", bn: "নোটিফিকেশন" };

  return (
    <Container className="divide-y p-0">
      <PageHeader
        title={title}
        help={{
          en: "The words of each email, SMS and push. An empty email keeps today's message. SMS and push have no gateway yet: switching one on keeps the template and sends nothing. A web address in a message must be on the shop's own website.",
          bn: "প্রতিটি ইমেইল, এসএমএস ও পুশের কথা। খালি ইমেইল আজকের বার্তাই রাখে। এসএমএস ও পুশের গেটওয়ে এখনো নেই: চালু করলে টেমপ্লেট থাকে, কিছু যায় না। মেসেজে ওয়েব ঠিকানা দিলে তা শপের নিজের ওয়েবসাইটের হতে হবে।",
        }}
      />
      {stored.isError && (
        <div className="px-6 py-4">
          <Text size="small" className="text-ui-fg-error" role="alert">
            {t(errorText(stored.error))}
          </Text>
        </div>
      )}
      {!!stored.data?.other_addresses?.length && (
        <div className="px-6 py-4">
          <InlineTip variant="warning" label={t({ en: "Other websites", bn: "অন্য ওয়েবসাইট" })}>
            {t({
              en: "These saved messages have an address that is not on the shop's own website. Emails that are switched on still go out with it. Check each address. If you don't know it, take it out of the message and save:",
              bn: "সেভ করা এই মেসেজগুলোতে এমন ঠিকানা আছে যা শপের নিজের ওয়েবসাইটের নয়। যে ইমেইলগুলো চালু আছে, সেগুলো এই ঠিকানাসহই গ্রাহকের কাছে যাচ্ছে। প্রতিটি ঠিকানা দেখে নিন। না চিনলে মেসেজ থেকে মুছে দিয়ে সেভ করুন:",
            })}
            <ul className="list-disc ps-4">
              {stored.data.other_addresses.map((a, i) => (
                <li key={i} className="break-words">
                  {t(EVENT_LABELS[a.event])} ({t(CHANNEL_LABELS[a.channel])}): {a.address}
                </li>
              ))}
            </ul>
          </InlineTip>
        </div>
      )}
      <div className="flex flex-col gap-y-4 px-6 py-4">
        <div className="flex max-w-md flex-col gap-y-1">
          <Label htmlFor="notification-event" size="small">
            {t({ en: "Event", bn: "ইভেন্ট" })}
          </Label>
          <Select value={event} onValueChange={(v) => setEvent(v as NotificationEvent)}>
            <Select.Trigger id="notification-event">
              <Select.Value />
            </Select.Trigger>
            <Select.Content>
              {NOTIFICATION_EVENTS.map((id) => (
                <Select.Item key={id} value={id}>
                  {t(EVENT_LABELS[id])}
                </Select.Item>
              ))}
            </Select.Content>
          </Select>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!EVENT_HAS_SENDER[event] && (
            <Badge size="2xsmall" color="orange">
              {t({ en: "Not sent yet", bn: "এখনো পাঠানো হয় না" })}
            </Badge>
          )}
          <Text size="small" className="text-ui-fg-subtle">
            {t({ en: "Variables", bn: "ভেরিয়েবল" })}: {variables}
          </Text>
        </div>
        {event === "review_request" && (
          <div className="flex max-w-md flex-col gap-y-1">
            <Label htmlFor="review-request-days" size="small">
              {t({ en: "Days after delivery", bn: "ডেলিভারির কত দিন পর" })}
            </Label>
            <Input
              id="review-request-days"
              type="number"
              min={REVIEW_REQUEST_DAYS.min}
              max={REVIEW_REQUEST_DAYS.max}
              step={1}
              disabled={!canEdit}
              value={Number.isNaN(days ?? savedDays) ? "" : (days ?? savedDays)}
              onChange={(e) => setDays(e.target.value === "" ? NaN : Number(e.target.value))}
            />
            <Text size="xsmall" className="text-ui-fg-subtle">
              {t({
                en: "Off until you switch the email on. 1 to 30 days. Sent once per order delivered after you switch it on, to customers with an account, while product reviews are on. Every email has a link to stop these emails.",
                bn: "ইমেইলটি চালু না করা পর্যন্ত বন্ধ থাকে। 1 থেকে 30 দিন। চালু করার পর ডেলিভারি হওয়া প্রতিটি অর্ডারে একবার পাঠানো হয়, অ্যাকাউন্ট আছে এমন গ্রাহককে, যতক্ষণ পণ্যের রিভিউ চালু থাকে। প্রতিটি ইমেইলে এই ইমেইল বন্ধ করার লিংক থাকে।",
              })}
            </Text>
          </div>
        )}
        {NOTIFICATION_CHANNELS.map((channel) => (
          <ChannelEditor
            key={channel}
            event={event}
            channel={channel}
            draft={form[event]}
            disabled={!canEdit}
            onChange={(next) => setDraft({ ...form, [event]: next })}
          />
        ))}
      </div>
      {canEdit && (
        <div className="flex flex-wrap items-center justify-end gap-2 px-6 py-4">
          {(draft || days !== null) && !check.success && (
            <Text size="small" className="text-ui-fg-error" role="alert">
              {check.error.issues[0]?.message}
            </Text>
          )}
          <Button
            size="small"
            variant="secondary"
            type="button"
            disabled={save.isPending}
            onClick={() => {
              setDraft(resetEvent(form, event));
              if (event === "review_request") setDays(REVIEW_REQUEST_DAYS.default);
            }}
          >
            {t({ en: "Reset to default", bn: "ডিফল্টে ফিরিয়ে নিন" })}
          </Button>
          <Button
            size="small"
            variant="secondary"
            type="button"
            disabled={(!draft && days === null) || save.isPending}
            onClick={() => {
              setDraft(null);
              setDays(null);
            }}
          >
            {t({ en: "Cancel", bn: "বাতিল" })}
          </Button>
          <Button
            size="small"
            type="button"
            disabled={!dirty || !check.success || save.isPending}
            isLoading={save.isPending}
            onClick={() => check.success && save.mutate()}
          >
            {t({ en: "Save", bn: "সেভ করুন" })}
          </Button>
        </div>
      )}
    </Container>
  );
};

export const config = defineRouteConfig({ label: "Notifications", icon: Envelope });

export default NotificationsPage;
