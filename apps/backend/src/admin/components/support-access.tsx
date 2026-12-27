import {
  Badge,
  Button,
  Checkbox,
  Drawer,
  Label,
  Select,
  Text,
  Textarea,
  toast,
  usePrompt,
} from "@medusajs/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { shortDate } from "../lib/dates";
import { useLang } from "../lib/i18n";
import { apiPost, errorText } from "../lib/sdk";
import {
  displayName,
  keyLabel,
  SUPPORT_DURATIONS,
  SUPPORT_EXTRAS,
  SUPPORT_REASON_MAX,
  SUPPORT_REASON_MIN,
  supportReasonOk,
  type StaffRow,
} from "../lib/staff";
import { Help } from "./notices";

// Support access for a Developer account (issue 291), in Roles & staff. Shown to `staff.manage`
// only; the server checks every rule again.

/** "Give support access": how long, why, and the extra rights for this time only. */
function GiveDrawer({ row, onClose }: { row: StaffRow; onClose: () => void }) {
  const { t } = useLang();
  const qc = useQueryClient();
  const [duration, setDuration] = useState(SUPPORT_DURATIONS[0]!.value);
  const [reason, setReason] = useState("");
  const [extras, setExtras] = useState<string[]>([]);
  const give = useMutation({
    mutationFn: () =>
      apiPost(`/admin/users/${row.id}/support-access`, { duration, reason: reason.trim(), extras }),
    onSuccess: () => {
      toast.success(t({ en: "Support access given", bn: "সাপোর্ট অ্যাক্সেস দেওয়া হয়েছে" }));
      qc.invalidateQueries({ queryKey: ["staff"] });
      onClose();
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
  return (
    <Drawer open onOpenChange={(open) => !open && onClose()}>
      <Drawer.Content>
        <Drawer.Header>
          <Drawer.Title>
            {t({ en: "Give support access", bn: "সাপোর্ট অ্যাক্সেস দিন" })}: {displayName(row)}
          </Drawer.Title>
        </Drawer.Header>
        <Drawer.Body className="flex flex-col gap-y-4 overflow-y-auto">
          <Help
            en="Our support can sign in with this account only for the time you choose. Then it goes off by itself. To end it earlier, press “End now”. Support can see orders, customers and cost prices, and change products, prices, stock, orders and pages. It can never give refunds or manage staff accounts. Its changes in the admin are marked in the activity log. Changes to pages are not in the log yet."
            bn="আপনি যতক্ষণ সময় দেবেন, আমাদের সাপোর্ট শুধু ততক্ষণ এই অ্যাকাউন্ট দিয়ে লগইন করতে পারবে। তারপর অ্যাকাউন্টটি নিজে থেকেই বন্ধ হয়ে যাবে। আগে শেষ করতে চাইলে “এখনই শেষ করুন” চাপুন। সাপোর্ট অর্ডার, গ্রাহকের তথ্য ও কেনা দাম দেখতে পারবে এবং পণ্য, দাম, স্টক, অর্ডার ও পেজ বদলাতে পারবে। রিফান্ড দেওয়া বা স্টাফ অ্যাকাউন্ট পরিচালনা করা কখনো পারবে না। সাপোর্ট অ্যাডমিনে যা বদলাবে, তা অ্যাক্টিভিটি লগে চিহ্নিত থাকবে। পেজের পরিবর্তন এখনো লগে থাকে না।"
          />
          {row.two_factor === false && (
            <Text size="small" className="text-ui-fg-error" role="note">
              {t({
                en: "This account has no two-factor sign-in yet. Ask our support to set it up right after signing in.",
                bn: "এই অ্যাকাউন্টে এখনো টু-ফ্যাক্টর লগইন চালু নেই। লগইন করার পরই সেটআপ করতে আমাদের সাপোর্টকে বলুন।",
              })}
            </Text>
          )}
          <div className="flex flex-col gap-y-1">
            <Label>{t({ en: "For how long", bn: "কতক্ষণের জন্য" })}</Label>
            <Select value={duration} onValueChange={setDuration}>
              <Select.Trigger aria-label={t({ en: "For how long", bn: "কতক্ষণের জন্য" })}>
                <Select.Value />
              </Select.Trigger>
              <Select.Content>
                {SUPPORT_DURATIONS.map((d) => (
                  <Select.Item key={d.value} value={d.value}>
                    {t(d.label)}
                  </Select.Item>
                ))}
              </Select.Content>
            </Select>
          </div>
          <div className="flex flex-col gap-y-1">
            <Label htmlFor="support-reason">{t({ en: "Reason", bn: "কারণ" })}</Label>
            <Textarea
              id="support-reason"
              value={reason}
              maxLength={SUPPORT_REASON_MAX}
              aria-describedby="support-reason-help"
              onChange={(e) => setReason(e.target.value)}
            />
            <div id="support-reason-help">
              <Help
                en={`What needs help, at least ${SUPPORT_REASON_MIN} characters. No customer names, phone numbers or addresses: the reason stays in the activity log. Only the Owner can read it.`}
                bn={`কী সমস্যা তা লিখুন, অন্তত ${SUPPORT_REASON_MIN} অক্ষর। গ্রাহকের নাম, ফোন নম্বর বা ঠিকানা লিখবেন না: কারণটি অ্যাক্টিভিটি লগে থেকে যায়। শুধু মালিক এটি দেখতে পান।`}
              />
            </div>
          </div>
          <fieldset className="flex flex-col gap-y-2">
            <legend className="txt-compact-small-plus mb-1">
              {t({ en: "Extra rights, for this time only", bn: "বাড়তি অনুমতি, শুধু এই সময়ের জন্য" })}
            </legend>
            {SUPPORT_EXTRAS.map((key) => (
              <div key={key} className="flex items-center gap-x-2">
                <Checkbox
                  id={`support-${key}`}
                  checked={extras.includes(key)}
                  onCheckedChange={(on) =>
                    setExtras(on === true ? [...extras, key] : extras.filter((k) => k !== key))
                  }
                />
                <Label htmlFor={`support-${key}`}>{t(keyLabel(key))}</Label>
              </div>
            ))}
            <Help
              en="Tick only what the problem needs. Not sure? Leave all of them empty. Whatever you tick, support can never give refunds or manage staff accounts."
              bn="সমস্যার জন্য যা দরকার শুধু সেটিতে টিক দিন। নিশ্চিত না হলে সব খালি রাখুন। যেটিতেই টিক দিন, সাপোর্ট কখনো রিফান্ড দিতে বা স্টাফ অ্যাকাউন্ট পরিচালনা করতে পারবে না।"
            />
          </fieldset>
        </Drawer.Body>
        <Drawer.Footer>
          <Drawer.Close asChild>
            <Button variant="secondary">{t({ en: "Cancel", bn: "বাতিল" })}</Button>
          </Drawer.Close>
          <Button
            disabled={!supportReasonOk(reason)}
            isLoading={give.isPending}
            onClick={() => give.mutate()}
          >
            {t({ en: "Give access", bn: "অ্যাক্সেস দিন" })}
          </Button>
        </Drawer.Footer>
      </Drawer.Content>
    </Drawer>
  );
}

/** The "Account on" cell of a Developer account: on until when and why, with give and end. */
export function SupportCell({ row, action }: { row: StaffRow; action?: "give" | "end" }) {
  const { lang, t } = useLang();
  const qc = useQueryClient();
  const prompt = usePrompt();
  const [giving, setGiving] = useState(false);
  const end = useMutation({
    mutationFn: () => apiPost(`/admin/users/${row.id}/support-access/end`, {}),
    onSuccess: () =>
      toast.success(t({ en: "Support access ended", bn: "সাপোর্ট অ্যাক্সেস শেষ হয়েছে" })),
    onError: (e) => toast.error(t(errorText(e))),
    // Also after an error: it may have run out in the meantime.
    onSettled: () => qc.invalidateQueries({ queryKey: ["staff"] }),
  });
  async function askEnd() {
    const ok = await prompt({
      title: t({ en: "End support access now?", bn: "এখনই সাপোর্ট অ্যাক্সেস শেষ করবেন?" }),
      description: t({
        en: `${displayName(row)} is signed out everywhere at once. Changes already made stay. You can give access again later.`,
        bn: `${displayName(row)} সাথে সাথে সব জায়গা থেকে লগআউট হয়ে যাবেন। আগে করা পরিবর্তনগুলো থেকে যাবে। পরে আবার অ্যাক্সেস দিতে পারবেন।`,
      }),
      confirmText: t({ en: "End now", bn: "এখনই শেষ করুন" }),
      cancelText: t({ en: "Cancel", bn: "বাতিল" }),
    });
    if (ok) end.mutate();
  }
  return (
    <div lang={lang} className="flex min-w-48 flex-col items-start gap-y-1 py-2">
      <Badge color={row.disabled ? "grey" : "green"} size="2xsmall">
        {row.disabled ? t({ en: "Off", bn: "বন্ধ" }) : t({ en: "On", bn: "চালু" })}
      </Badge>
      {row.support && (
        <>
          <Text size="xsmall">
            {t({ en: "Support access until", bn: "সাপোর্ট অ্যাক্সেস শেষ হবে:" })}{" "}
            {shortDate(row.support.ends_at, lang)}
          </Text>
          <Text size="xsmall" className="text-ui-fg-subtle whitespace-normal break-words">
            {row.support.reason}
          </Text>
          {row.support.extras.length > 0 && (
            <Text size="xsmall" className="text-ui-fg-subtle whitespace-normal">
              {t({ en: "Extra rights", bn: "বাড়তি অনুমতি" })}:{" "}
              {row.support.extras.map((k) => t(keyLabel(k))).join(", ")}
            </Text>
          )}
        </>
      )}
      {action === "give" && (
        <Button size="small" variant="secondary" onClick={() => setGiving(true)}>
          {t({ en: "Give support access", bn: "সাপোর্ট অ্যাক্সেস দিন" })}
        </Button>
      )}
      {action === "end" && (
        <Button size="small" variant="danger" isLoading={end.isPending} onClick={askEnd}>
          {t({ en: "End now", bn: "এখনই শেষ করুন" })}
        </Button>
      )}
      {giving && <GiveDrawer row={row} onClose={() => setGiving(false)} />}
    </div>
  );
}
