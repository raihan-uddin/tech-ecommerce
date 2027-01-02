import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminOrder, DetailWidgetProps } from "@medusajs/framework/types";
import { Button, Container, Label, Text, Textarea, toast, usePrompt } from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Help, PageHeader } from "../components/notices";
import { ReplacementReturnCard } from "../components/replacement-return";
import { shortDay } from "../lib/dates";
import { useLang, type Text as Pair } from "../lib/i18n";
import { oneClick } from "../lib/one-click";
import {
  CUSTOMER_TEXTS,
  RETURN_MESSAGE_MAX,
  returnAction,
  type OrderReturnView,
  type ReplacementReturnView,
} from "../lib/order-returns";
import { usePermissions } from "../lib/permissions";
import { apiDelete, apiGet, apiPost, errorText } from "../lib/sdk";

const SAVED: Pair = { en: "Saved", bn: "সেভ হয়েছে" };

/** The two ways to end a return the customer asked for. */
const END = {
  decline: {
    state: "declined",
    button: { en: "Decline this request", bn: "অনুরোধটি নাকচ করুন" },
    confirm: {
      en: "The customer reads that we could not accept the request. Declining cannot be undone. You can still change the message later.",
      bn: "গ্রাহক পড়বেন যে অনুরোধটি আমরা গ্রহণ করতে পারিনি। নাকচ করলে আর ফেরানো যাবে না। মেসেজটি পরে বদলানো যাবে।",
    },
    unsaved: {
      en: "The request is declined, but the message was not saved. The customer sees no reason yet. Save the message again.",
      bn: "অনুরোধটি নাকচ হয়েছে, কিন্তু মেসেজ সেভ হয়নি। গ্রাহক এখনো কোনো কারণ দেখছেন না। মেসেজটি আবার সেভ করুন।",
    },
  },
  cancel: {
    state: "closed",
    button: { en: "Cancel this return", bn: "এই রিটার্ন বাতিল করুন" },
    confirm: {
      en: "The customer reads that the return was closed. Cancelling cannot be undone. You can still change the message later.",
      bn: "গ্রাহক পড়বেন যে রিটার্নটি বন্ধ করা হয়েছে। বাতিল করলে আর ফেরানো যাবে না। মেসেজটি পরে বদলানো যাবে।",
    },
    unsaved: {
      en: "The return is cancelled, but the message was not saved. The customer sees no reason yet. Save the message again.",
      bn: "রিটার্নটি বাতিল হয়েছে, কিন্তু মেসেজ সেভ হয়নি। গ্রাহক এখনো কোনো কারণ দেখছেন না। মেসেজটি আবার সেভ করুন।",
    },
  },
} as const;

/** The storefront's text of a state with the shop's message, as the customer will read them. */
function Preview({
  state,
  message = "",
}: {
  state: "declined" | "closed" | "finished";
  message?: string;
}) {
  const { t } = useLang();
  return (
    <div className="flex flex-col gap-y-1 rounded-md bg-ui-bg-subtle p-3">
      <Text size="xsmall" weight="plus" className="text-ui-fg-subtle">
        {t({ en: "The customer will read exactly this", bn: "গ্রাহক ঠিক এটিই পড়বেন" })}
      </Text>
      <Text size="small">{t(CUSTOMER_TEXTS[state])}</Text>
      {message && (
        <>
          <Text size="small" weight="plus">
            {t(CUSTOMER_TEXTS.message)}
          </Text>
          <Text size="small" className="whitespace-pre-line break-words">
            {message}
          </Text>
        </>
      )}
    </div>
  );
}

const NotShown = () => (
  <Help
    en="The customer does not see this return any more, because there is a newer one."
    bn="গ্রাহক এই রিটার্নটি আর দেখেন না, কারণ এর পরে আরেকটি রিটার্ন আছে।"
  />
);

/** Decline or cancel with a message, or change the message afterwards. */
function MessageForm({
  r,
  action,
  onDone,
}: {
  r: OrderReturnView;
  action: "decline" | "cancel" | "edit";
  onDone: () => Promise<unknown>;
}) {
  const { t } = useLang();
  const prompt = usePrompt();
  const [text, setText] = useState(r.message ?? "");
  const message = text.trim();
  const end = action === "edit" ? null : END[action];
  const save = useMutation({
    mutationFn: async (): Promise<{ ok: boolean; text: Pair }> => {
      if (action === "decline") await apiDelete(`/admin/returns/${r.id}/request`);
      if (action === "cancel") await apiPost(`/admin/returns/${r.id}/cancel`, {});
      if (!end || message) {
        try {
          await apiPost(`/admin/returns/${r.id}/notice`, { message: message || null });
        } catch (e) {
          // Medusa's own step is done by now: say so, and the form stays to save it again.
          if (end) return { ok: false, text: end.unsaved };
          throw e;
        }
      }
      if (!end && !message) {
        return {
          ok: true,
          text: {
            en: "Message removed. The customer no longer sees it.",
            bn: "মেসেজ মুছে ফেলা হয়েছে। গ্রাহক এটি আর দেখবেন না।",
          },
        };
      }
      return {
        ok: true,
        text: r.shown
          ? {
              en: "Saved. The customer can read it on the order page.",
              bn: "সেভ হয়েছে। গ্রাহক অর্ডারের পেজে এটি পড়তে পারবেন।",
            }
          : SAVED,
      };
    },
    onSuccess: (done) => (done.ok ? toast.success : toast.error)(t(done.text)),
    onError: (e) => toast.error(t(errorText(e))),
    // Also after a refusal: another staff member may have decided meanwhile.
    onSettled: onDone,
  });
  async function submit() {
    if (end) {
      const ok = await prompt({
        title: t({ en: `${end.button.en}?`, bn: `${end.button.bn}?` }),
        description: t(end.confirm),
        confirmText: t(end.button),
        cancelText: t({ en: "Keep it", bn: "রেখে দিন" }),
      });
      if (!ok) return;
    }
    save.mutate();
  }
  const id = `return-message-${r.id}`;
  const removing = !end && !message;
  return (
    <>
      <Label size="small" weight="plus" htmlFor={id}>
        {t({
          en: "Why? A message the customer will read (optional)",
          bn: "কেন? গ্রাহক এই মেসেজ পড়বেন (ঐচ্ছিক)",
        })}
      </Label>
      <Textarea
        id={id}
        rows={3}
        maxLength={RETURN_MESSAGE_MAX}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <Help
        en="At most 500 characters, in the customer's language. No names, phone numbers, addresses or other personal details: others can read it too. Do not promise a refund."
        bn="সর্বোচ্চ 500 অক্ষর, গ্রাহকের ভাষায়। নাম, ফোন নম্বর, ঠিকানা বা অন্য কোনো ব্যক্তিগত তথ্য লিখবেন না: অন্যরাও এটি পড়তে পারেন। রিফান্ড দেওয়ার কথা দেবেন না।"
      />
      {r.message && (
        <Help
          en="A new message replaces the old one."
          bn="নতুন মেসেজ সেভ করলে আগেরটি আর থাকবে না।"
        />
      )}
      {r.shown ? (
        <Preview state={end ? end.state : (r.state as "declined" | "closed")} message={message} />
      ) : (
        <NotShown />
      )}
      <div className="flex justify-end">
        <Button
          size="small"
          variant={end ? "danger" : "primary"}
          disabled={!end && message === (r.message ?? "")}
          isLoading={save.isPending}
          onClick={submit}
        >
          {t(
            end
              ? end.button
              : removing
                ? { en: "Remove message", bn: "মেসেজ মুছে ফেলুন" }
                : { en: "Save message", bn: "মেসেজ সেভ করুন" },
          )}
        </Button>
      </div>
    </>
  );
}

/** "Our work on this return is finished", and taking that back. It refunds nothing. */
function FinishForm({ r, onDone }: { r: OrderReturnView; onDone: () => Promise<unknown> }) {
  const { t } = useLang();
  const finished = r.state === "finished";
  const save = useMutation({
    mutationFn: () => apiPost(`/admin/returns/${r.id}/notice`, { finished: !finished }),
    onSuccess: () => toast.success(t(SAVED)),
    onError: (e) => toast.error(t(errorText(e))),
    onSettled: onDone,
  });
  return (
    <>
      <Help
        en="This only tells the customer that our work on this return is finished. In the order queue, the order then no longer has the status “Return”. It refunds nothing. If a refund was approved, make it on the order first."
        bn="এতে গ্রাহক শুধু জানবেন যে এই রিটার্ন নিয়ে আমাদের কাজ শেষ। এরপর অর্ডারের তালিকায় অর্ডারটির স্ট্যাটাস আর “রিটার্ন” থাকবে না। এতে কোনো রিফান্ড হয় না। রিফান্ড অনুমোদন করা হয়ে থাকলে আগে অর্ডার থেকে সেটি করুন।"
      />
      {r.partly_received && (
        <Help
          en="Not all products of this return have arrived yet."
          bn="এই রিটার্নের সব পণ্য এখনো আসেনি।"
        />
      )}
      <Preview state="finished" />
      <div className="flex justify-end">
        <Button
          size="small"
          variant={finished ? "secondary" : "primary"}
          isLoading={save.isPending}
          onClick={oneClick(() => save.mutate())}
        >
          {t(
            finished
              ? { en: "Mark as not finished yet", bn: "কাজ শেষ হয়নি বলে মার্ক করুন" }
              : { en: "Mark our work as finished", bn: "কাজ শেষ বলে মার্ক করুন" },
          )}
        </Button>
      </div>
    </>
  );
}

/** The returns of exchanges and claims (issue 2003): a card each, as the customer reads none of it. */
const Replacements = ({
  list,
  onDone,
}: {
  list: ReplacementReturnView[];
  onDone: () => Promise<unknown>;
}) => (
  <>
    {list.map((r) => (
      // A new state is a new question: nothing chosen before stays.
      <ReplacementReturnCard key={`${r.id}-${r.state}`} r={r} onDone={onDone} />
    ))}
  </>
);

/**
 * What the customer reads about the order's returns (issue 1835): why staff declined a request or
 * cancelled a return, and that their work on a received one is finished. Accepting, receiving and
 * refunding stay in Medusa's own screens. The server checks every rule again.
 */
const OrderReturnsWidget = ({ data: order }: DetailWidgetProps<AdminOrder>) => {
  const { lang, t } = useLang();
  const { can } = usePermissions();
  const qc = useQueryClient();
  const q = useQuery({
    // Under Medusa's key of the order, which its own return screens refresh.
    queryKey: ["orders", "detail", order.id, "return-notices"],
    queryFn: () =>
      apiGet<{ returns: OrderReturnView[]; replacements?: ReplacementReturnView[] }>(
        `/admin/orders/${order.id}/return-notices`,
      ),
    enabled: can("orders.view"),
  });
  const done = () => qc.invalidateQueries({ queryKey: ["orders"] });
  const mayWrite = can("refunds.create");
  const rows = (q.data?.returns ?? []).flatMap((r) => {
    const action = returnAction(r);
    // Without the permission only what was said is worth showing.
    return action && (mayWrite || r.message) ? [{ r, action }] : [];
  });
  const replacements = mayWrite ? (q.data?.replacements ?? []) : [];
  if (!rows.length) return <Replacements list={replacements} onDone={done} />;
  return (
    <>
      <Replacements list={replacements} onDone={done} />
      <Container className="divide-y p-0">
        <PageHeader
          title={{ en: "Returns: what the customer reads", bn: "রিটার্ন: গ্রাহক যা পড়বেন" }}
          help={{
            en: "The customer reads this on the order page. Anyone who has the order or tracking number and the mobile number can also read it on Track order, without signing in. The notes on the return itself are seen only by staff. The customer gets no email about this. Ask them to look at their order on the website.",
            bn: "গ্রাহক এটি অর্ডারের পেজে পড়বেন। যাঁর কাছে অর্ডার বা ট্র্যাকিং নম্বর আর মোবাইল নম্বর আছে, তিনিও লগইন না করে “অর্ডার ট্র্যাক” পেজে এটি পড়তে পারবেন। রিটার্নের ভেতরের নোট শুধু স্টাফ দেখেন। এ বিষয়ে গ্রাহক কোনো ইমেইল পান না। তাঁকে ওয়েবসাইটে নিজের অর্ডারটি দেখতে বলুন।",
          }}
          level="h2"
          langSwitch={false}
        />
        {rows.map(({ r, action }) => (
          <div key={r.id} lang={lang} className="flex flex-col gap-y-2 px-6 py-4">
            <Text weight="plus">
              {t({
                en: `Return, ${shortDay(r.begun_at, "en")}`,
                bn: `রিটার্ন, ${shortDay(r.begun_at, "bn")}`,
              })}
            </Text>
            {!mayWrite ? (
              r.shown ? (
                <Preview state={r.state as "declined" | "closed"} message={r.message ?? ""} />
              ) : (
                <NotShown />
              )
            ) : action === "finish" || action === "reopen" ? (
              <FinishForm r={r} onDone={done} />
            ) : (
              <MessageForm r={r} action={action} onDone={done} />
            )}
          </div>
        ))}
      </Container>
    </>
  );
};

export const config = defineWidgetConfig({ zone: "order.details.side.before" });

export default OrderReturnsWidget;
