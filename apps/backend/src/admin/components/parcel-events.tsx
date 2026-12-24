import {
  Badge,
  Button,
  Checkbox,
  Input,
  Label,
  Select,
  Text,
  Textarea,
  toast,
  usePrompt,
} from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { shortDate } from "../lib/dates";
import { useLang, type Text as Pair } from "../lib/i18n";
import { COURIER_STATUS } from "../lib/orders";
import { apiDelete, apiGet, apiPost, errorText, isConflict, knownText } from "../lib/sdk";
import { Help } from "./notices";

type ParcelEvent = {
  id: string;
  status: string | null;
  branch: string | null;
  note: string | null;
  note_public: boolean;
  happened_at: string;
  by: string | null;
};
type Parcel = {
  id: string;
  canceled: boolean;
  /** It left the shop: only then the customer sees its updates. */
  sent: boolean;
  current: { status: string; at: string | null } | null;
  /** Why no status or no note can be added now; null = it can. */
  no_status: string | null;
  no_note: string | null;
  events: ParcelEvent[];
};
type Answer = { statuses: string[]; max: { branch: number; note: number }; parcels: Parcel[] };

const NOTE_ONLY = "note";
/** The field holds a Dhaka time, whatever the computer is set to. */
const dhakaTime = (v: string) => `${v}:00+06:00`;
/** The customer's words for what staff enter here (storefront messages, `parcelEvent`). */
const ENTERED: Record<string, Pair> = {
  at_hub: { en: "At the delivery branch", bn: "ডেলিভারি ব্রাঞ্চে আছে" },
  failed_attempt: { en: "Delivery attempt failed", bn: "ডেলিভারি দেওয়া যায়নি" },
};
const statusLabel = (s: string) => ENTERED[s] ?? COURIER_STATUS[s] ?? { en: s, bn: s };

/** Parcel updates (issue 483): what happened to each parcel of the order, entered by staff. */
export function ParcelEvents({ orderId, canFulfil }: { orderId: string; canFulfil: boolean }) {
  const { lang, t } = useLang();
  const q = useQuery({
    // Under Medusa's own order key, so packing, sending or delivering a parcel refreshes this too.
    queryKey: ["orders", "detail", orderId, "parcel-events"],
    queryFn: () => apiGet<Answer>(`/admin/orders/${orderId}/parcel-events`),
  });
  if (q.isError) {
    return (
      <Text size="small" className="px-6 py-4 text-ui-fg-error">
        {t(errorText(q.error))}
      </Text>
    );
  }
  if (!q.data?.parcels.length) return null;
  const { parcels } = q.data;
  return (
    <div lang={lang} className="flex flex-col gap-y-3 px-6 py-4" data-testid="parcel-events">
      <Text weight="plus">{t({ en: "Parcel updates", bn: "পার্সেলের আপডেট" })}</Text>
      {parcels.map((p, i) => (
        <ParcelBlock
          key={p.id}
          orderId={orderId}
          parcel={p}
          title={
            parcels.length > 1 ? t({ en: `Parcel ${i + 1}`, bn: `পার্সেল ${i + 1}` }) : undefined
          }
          answer={q.data}
          canFulfil={canFulfil}
        />
      ))}
    </div>
  );
}

function ParcelBlock({
  orderId,
  parcel,
  title,
  answer,
  canFulfil,
}: {
  orderId: string;
  parcel: Parcel;
  title?: string;
  answer: Answer;
  canFulfil: boolean;
}) {
  const { lang, t } = useLang();
  const prompt = usePrompt();
  const qc = useQueryClient();
  const base = `/admin/orders/${orderId}/fulfillments/${parcel.id}/events`;
  const refresh = () =>
    qc.invalidateQueries({ queryKey: ["orders", "detail", orderId, "parcel-events"] });
  const withdraw = useMutation({
    mutationFn: (id: string) => apiDelete(`${base}/${id}`),
    onSuccess: () => toast.success(t({ en: "Removed", bn: "সরানো হয়েছে" })),
    onError: (e) => toast.error(t(errorText(e))),
    onSettled: refresh,
  });
  async function confirmWithdraw(e: ParcelEvent) {
    const ok = await prompt({
      variant: "confirmation",
      title: t({ en: "Remove this update?", bn: "এই আপডেটটি সরাবেন?" }),
      description: t({
        en: "The customer will not see it on the website. To correct it, enter it again.",
        bn: "ওয়েবসাইটে গ্রাহক এটি দেখতে পাবেন না। ঠিক করতে চাইলে আবার নতুন করে লিখুন।",
      }),
      confirmText: t({ en: "Remove", bn: "সরান" }),
      cancelText: t({ en: "Keep it", bn: "রেখে দিন" }),
    });
    if (ok) withdraw.mutate(e.id);
  }
  return (
    <div className="flex flex-col gap-y-2" data-parcel={parcel.id}>
      <div className="flex items-center justify-between gap-x-2">
        <Text size="small" weight="plus">
          {title}
        </Text>
        {parcel.canceled ? (
          <Badge size="2xsmall">{t({ en: "Cancelled", bn: "বাতিল হয়েছে" })}</Badge>
        ) : (
          parcel.current && <Badge size="2xsmall">{t(statusLabel(parcel.current.status))}</Badge>
        )}
      </div>
      {parcel.events.length > 0 && (
        <ul className="flex flex-col gap-y-2">
          {parcel.events.map((e) => (
            <li key={e.id} className="flex items-start justify-between gap-x-2">
              <div className="min-w-0">
                <Text size="small">
                  {[e.status && t(statusLabel(e.status)), e.branch].filter(Boolean).join(" · ") ||
                    t({ en: "Note", bn: "নোট" })}
                </Text>
                {e.note && (
                  <Text size="small" className="whitespace-pre-wrap break-words">
                    {e.note}
                  </Text>
                )}
                <Text size="xsmall" className="text-ui-fg-subtle">
                  {[
                    shortDate(e.happened_at, lang),
                    e.by,
                    e.note &&
                      (e.note_public
                        ? parcel.sent
                          ? t({ en: "Customer sees the note", bn: "গ্রাহক নোটটি দেখেন" })
                          : t({
                              en: "Customer sees the note after the parcel is sent",
                              bn: "পার্সেল পাঠানোর পরে গ্রাহক নোটটি দেখবেন",
                            })
                        : t({ en: "Note for staff only", bn: "নোটটি শুধু স্টাফের জন্য" })),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
              </div>
              {canFulfil && (
                <Button
                  size="small"
                  variant="transparent"
                  className="shrink-0"
                  disabled={withdraw.isPending}
                  onClick={() => confirmWithdraw(e)}
                >
                  {t({ en: "Remove", bn: "সরান" })}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canFulfil && !parcel.no_note && (
        <EventForm base={base} parcel={parcel} answer={answer} refresh={refresh} />
      )}
    </div>
  );
}

function EventForm({
  base,
  parcel,
  answer,
  refresh,
}: {
  base: string;
  parcel: Parcel;
  answer: Answer;
  refresh: () => void;
}) {
  const { t } = useLang();
  // One key per form: sent twice, it is one event.
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [chosen, setChosen] = useState("");
  const [branch, setBranch] = useState("");
  const [note, setNote] = useState("");
  const [visible, setVisible] = useState(false);
  const [time, setTime] = useState("");
  const what = parcel.no_status ? NOTE_ONLY : chosen;
  const status = what === NOTE_ONLY ? null : what || null;
  const save = useMutation({
    mutationFn: () =>
      apiPost(base, {
        key,
        status,
        branch: status ? branch : null,
        note,
        note_public: visible && !!note.trim(),
        ...(time && { happened_at: dhakaTime(time) }),
      }),
    onSuccess: () => {
      toast.success(t({ en: "Saved", bn: "সেভ হয়েছে" }));
      setKey(crypto.randomUUID());
      setChosen("");
      setBranch("");
      setNote("");
      setVisible(false);
      setTime("");
    },
    onError: (e) => {
      toast.error(t(errorText(e)));
      // This key's event is there already (the list below shows it): what is in the form now is
      // another one. After a lost answer the key stays, so sending again saves nothing twice.
      if (isConflict(e)) setKey(crypto.randomUUID());
    },
    // Also after a refusal: somebody else may have entered it, or the parcel was delivered.
    onSettled: refresh,
  });
  const id = (name: string) => `parcel-${name}-${parcel.id}`;
  return (
    <div className="flex flex-col gap-y-2">
      {parcel.no_status ? (
        <Text size="small" className="text-ui-fg-subtle">
          {t(knownText(parcel.no_status))}
        </Text>
      ) : (
        <div className="flex flex-col gap-y-1">
          <Label htmlFor={id("status")}>{t({ en: "What happened", bn: "কী হয়েছে" })}</Label>
          <Select size="small" value={chosen} onValueChange={setChosen}>
            <Select.Trigger id={id("status")}>
              <Select.Value placeholder={t({ en: "Choose", bn: "বেছে নিন" })} />
            </Select.Trigger>
            <Select.Content>
              {answer.statuses.map((s) => (
                <Select.Item key={s} value={s}>
                  {t(statusLabel(s))}
                </Select.Item>
              ))}
              <Select.Item value={NOTE_ONLY}>{t({ en: "Only a note", bn: "শুধু নোট" })}</Select.Item>
            </Select.Content>
          </Select>
        </div>
      )}
      {status && (
        <div className="flex flex-col gap-y-1">
          <Label htmlFor={id("branch")}>
            {t({ en: "Branch (optional)", bn: "ব্রাঞ্চ (ঐচ্ছিক)" })}
          </Label>
          <Input
            id={id("branch")}
            size="small"
            maxLength={answer.max.branch}
            value={branch}
            onChange={(e) => setBranch(e.target.value)}
          />
          <Help
            en="The customer sees this. Write only the name of the branch."
            bn="গ্রাহক এটি দেখবেন। শুধু ব্রাঞ্চের নাম লিখুন।"
          />
        </div>
      )}
      {what && (
        <>
          <div className="flex flex-col gap-y-1">
            <Label htmlFor={id("note")}>
              {status
                ? t({ en: "Note (optional)", bn: "নোট (ঐচ্ছিক)" })
                : t({ en: "Note", bn: "নোট" })}
            </Label>
            <Textarea
              id={id("note")}
              rows={2}
              maxLength={answer.max.note}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
          <div className="flex items-center gap-x-2">
            <Checkbox
              id={id("visible")}
              checked={visible}
              onCheckedChange={(v) => setVisible(v === true)}
            />
            <Label htmlFor={id("visible")}>
              {t({ en: "The customer sees this note", bn: "গ্রাহক এই নোট দেখবেন" })}
            </Label>
          </div>
          {visible && (
            <Help
              en="Do not write a phone number, address or name."
              bn="ফোন নম্বর, ঠিকানা বা কারও নাম লিখবেন না।"
            />
          )}
          <div className="flex flex-col gap-y-1">
            <Label htmlFor={id("time")}>
              {t({
                en: "When it happened (empty = now)",
                bn: "কখন হয়েছে (ফাঁকা রাখলে এখনকার সময়)",
              })}
            </Label>
            <Input
              id={id("time")}
              type="datetime-local"
              size="small"
              value={time}
              onChange={(e) => setTime(e.target.value)}
            />
          </div>
          <Button
            size="small"
            className="self-start"
            isLoading={save.isPending}
            disabled={!status && !note.trim()}
            onClick={() => save.mutate()}
          >
            {t({ en: "Save", bn: "সেভ" })}
          </Button>
        </>
      )}
    </div>
  );
}
