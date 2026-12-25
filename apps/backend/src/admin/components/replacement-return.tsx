import { Button, Container, Label, Select, Textarea, toast, usePrompt } from "@medusajs/ui";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { useLang, type Text as Pair } from "../lib/i18n";
import { formatTaka } from "../lib/money";
import type { ReplacementReturnView } from "../lib/order-returns";
import { apiPost, errorText } from "../lib/sdk";
import { Help, PageHeader } from "./notices";

const NOT_COMING: Record<string, Pair> = {
  customer_keeps: { en: "The customer keeps it", bn: "গ্রাহক পণ্যটি রেখে দিচ্ছেন" },
  lost: { en: "It was lost on the way", bn: "পথে হারিয়ে গেছে" },
  unreachable: {
    en: "We cannot reach the customer",
    bn: "গ্রাহকের সাথে যোগাযোগ করা যাচ্ছে না",
  },
  other: { en: "Another reason", bn: "অন্য কারণ" },
};
const NOT_CHARGED: Record<string, Pair> = {
  faulty: { en: "The product is faulty or wrong", bn: "পণ্যটি নষ্ট বা ভুল ছিল" },
  lost: NOT_COMING.lost!,
  agreed: { en: "Agreed with the customer", bn: "গ্রাহকের সাথে এভাবেই ঠিক হয়েছে" },
  other: NOT_COMING.other!,
};

const CLOSE: Pair = { en: "The old product will not come back", bn: "পুরোনো পণ্য আর আসবে না" };
const NOT_PAY: Pair = {
  en: "The customer does not pay for it",
  bn: "গ্রাহককে এর দাম দিতে হবে না",
};

function title(r: ReplacementReturnView): Pair {
  if (r.state === "closed") {
    return {
      en: "Closed: the old product did not come back",
      bn: "বন্ধ: পুরোনো পণ্য ফেরত আসেনি",
    };
  }
  return r.kind === "exchange"
    ? { en: "Exchange: old product not here yet", bn: "এক্সচেঞ্জ: পুরোনো পণ্য এখনো আসেনি" }
    : { en: "Claim: old product not here yet", bn: "ক্লেইম: পুরোনো পণ্য এখনো আসেনি" };
}

function help(r: ReplacementReturnView): Pair {
  const amount = formatTaka(r.not_charged);
  switch (r.state) {
    case "waiting":
      return {
        en: "Did the old product arrive? Press “Receive items” on this page as usual. Will it never arrive? Then close this return here.",
        bn: "পুরোনো পণ্যটি এসেছে? এই পেজেই আগের মতো “Receive items” চাপুন। আর কখনো আসবে না? তাহলে এখান থেকে রিটার্নটি বন্ধ করুন।",
      };
    case "closed":
      return r.reason === "customer_keeps"
        ? {
            en: `The order says that ${amount} is still to pay, because the customer has both products. Must the customer pay for the old one? Then do nothing here. If not, press the button.`,
            bn: `গ্রাহকের কাছে দুটি পণ্যই আছে, তাই অর্ডারে এখনো ${amount} বাকি দেখাচ্ছে। পুরোনো পণ্যের দাম গ্রাহককে দিতে হবে? তাহলে এখানে কিছু করবেন না। দিতে না হলে বাটনটি চাপুন।`,
          }
        : {
            en: `The order says that ${amount} is still to pay for the old product. Must the customer pay it? Then do nothing here. If not, press the button.`,
            bn: `পুরোনো পণ্যের জন্য অর্ডারে এখনো ${amount} বাকি দেখাচ্ছে। এই টাকা গ্রাহককে দিতে হবে? তাহলে এখানে কিছু করবেন না। দিতে না হলে বাটনটি চাপুন।`,
          };
    default:
      return {
        en: "Some of the old products arrived. Will the rest never arrive? Choose the reason and mark the return as finished. Nothing more is added to the stock, and no money is moved.",
        bn: "পুরোনো পণ্যের কিছু এসেছে। বাকিগুলো আর আসবে না? কারণ বেছে নিয়ে রিটার্নের কাজ শেষ বলে মার্ক করুন। স্টকে আর কোনো পণ্য যোগ হবে না, টাকার হিসাবও বদলাবে না।",
      };
  }
}

/** What the button of a state does: its label, its question first (if any), its call. */
function step(r: ReplacementReturnView, reason: string, note: string) {
  const owed = formatTaka(r.owed);
  switch (r.state) {
    case "waiting": {
      const check: Pair = r.sent_back
        ? {
            en: "The parcel with the old product is marked as sent back to us. First ask the courier where it is. ",
            bn: "পুরোনো পণ্যের পার্সেলটি আমাদের কাছে ফেরত পাঠানো হয়েছে বলে মার্ক করা আছে। আগে কুরিয়ারকে জিজ্ঞেস করুন, সেটি কোথায়। ",
          }
        : { en: "", bn: "" };
      const pay: Pair = r.owed
        ? {
            en: `The order then says that the customer still has to pay ${owed}.`,
            bn: `অর্ডারে তখন দেখাবে যে গ্রাহকের ${owed} দেওয়া বাকি।`,
          }
        : { en: "The customer has nothing left to pay.", bn: "গ্রাহকের কোনো টাকা দেওয়া বাকি নেই।" };
      return {
        button: CLOSE,
        question: {
          en: `${check.en}The return will be closed. No product is added to the stock, and the new product stays on the order. ${pay.en} Nothing is collected or refunded by itself. You cannot undo this. If the old product arrives later, make a new return.`,
          bn: `${check.bn}রিটার্নটি বন্ধ হয়ে যাবে। স্টকে কোনো পণ্য যোগ হবে না, আর নতুন পণ্যটি অর্ডারে থাকবে। ${pay.bn} নিজে থেকে কোনো টাকা নেওয়া বা রিফান্ড করা হবে না। এটি আর ফেরানো যাবে না। পুরোনো পণ্যটি পরে এলে নতুন একটি রিটার্ন তৈরি করুন।`,
        },
        confirm: { en: "Close the return", bn: "রিটার্ন বন্ধ করুন" },
        cancel: { en: "Go back", bn: "ফিরে যান" },
        saved: { en: "The return is closed.", bn: "রিটার্নটি বন্ধ করা হয়েছে।" },
        send: () =>
          apiPost(`/admin/returns/${r.id}/not-coming`, {
            reason,
            owed: r.owed,
            ...(note.trim() && { note: note.trim() }),
          }),
      };
    }
    case "closed": {
      const amount = formatTaka(r.not_charged);
      return {
        button: NOT_PAY,
        question: {
          en: `${amount} is taken off what the customer owes. No money goes back to the customer. This can be done only once and cannot be undone.`,
          bn: `গ্রাহকের বাকি থেকে ${amount} বাদ যাবে। গ্রাহক কোনো টাকা ফেরত পাবেন না। এটি একবারই করা যায় এবং আর ফেরানো যাবে না।`,
        },
        confirm: { en: `Take off ${amount}`, bn: `${amount} বাদ দিন` },
        cancel: { en: "Cancel", bn: "বাতিল" },
        saved: { en: `${amount} was taken off.`, bn: `${amount} বাদ দেওয়া হয়েছে।` },
        send: () =>
          apiPost(`/admin/returns/${r.id}/not-charged`, { reason, amount: r.not_charged }),
      };
    }
    default: {
      const finished = r.state === "part_finished";
      return {
        button: finished
          ? { en: "Mark as not finished yet", bn: "কাজ শেষ হয়নি বলে মার্ক করুন" }
          : { en: "Mark our work as finished", bn: "কাজ শেষ বলে মার্ক করুন" },
        question: null,
        saved: { en: "Saved", bn: "সেভ হয়েছে" },
        send: () =>
          apiPost(
            `/admin/returns/${r.id}/notice`,
            finished ? { finished: false } : { finished: true, reason },
          ),
      };
    }
  }
}

/**
 * The return of an exchange or claim whose old product may never come (issue 2003). For staff with
 * `refunds.create`; the server checks every rule again.
 */
export function ReplacementReturnCard({
  r,
  onDone,
}: {
  r: ReplacementReturnView;
  onDone: () => Promise<unknown>;
}) {
  const { lang, t } = useLang();
  const prompt = usePrompt();
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const s = step(r, reason, note);
  const asksReason = r.state !== "part_finished";
  // A parcel on its way can only be given up as lost, with a note about what was asked.
  const asksNote = r.state === "waiting" && r.sent_back && reason === "lost";
  const save = useMutation({
    mutationFn: s.send,
    onSuccess: () => toast.success(t(s.saved)),
    onError: (e) => toast.error(t(errorText(e))),
    // Also after a refusal: another staff member may have decided meanwhile.
    onSettled: onDone,
  });
  async function submit() {
    if (s.question) {
      const ok = await prompt({
        title: t({ en: `${s.button.en}?`, bn: `${s.button.bn}?` }),
        description: t(s.question),
        confirmText: t(s.confirm),
        cancelText: t(s.cancel),
      });
      if (!ok) return;
    }
    save.mutate();
  }
  const reasons = r.state === "closed" ? NOT_CHARGED : NOT_COMING;
  return (
    <Container className="divide-y p-0">
      <PageHeader title={title(r)} level="h2" langSwitch={false} />
      <div lang={lang} className="flex flex-col gap-y-2 px-6 py-4">
        <Help {...help(r)} />
        {asksReason && (
          <>
            <Label size="small" weight="plus" htmlFor={`reason-${r.id}`}>
              {t(
                r.state === "closed"
                  ? {
                      en: "Why does the customer not pay?",
                      bn: "গ্রাহক কেন টাকা দেবেন না?",
                    }
                  : { en: "Why does it not come back?", bn: "কেন আসবে না?" },
              )}
            </Label>
            <Select value={reason} onValueChange={setReason}>
              <Select.Trigger id={`reason-${r.id}`}>
                <Select.Value />
              </Select.Trigger>
              <Select.Content>
                {Object.entries(reasons).map(([code, label]) => (
                  <Select.Item key={code} value={code}>
                    {t(label)}
                  </Select.Item>
                ))}
              </Select.Content>
            </Select>
          </>
        )}
        {asksNote ? (
          <>
            <Label size="small" weight="plus" htmlFor={`note-${r.id}`}>
              {t({
                en: "What did the courier say? (only staff see this note)",
                bn: "কুরিয়ার কী বলেছে? (এই নোট শুধু স্টাফ দেখেন)",
              })}
            </Label>
            <Textarea
              id={`note-${r.id}`}
              rows={3}
              maxLength={1000}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </>
        ) : (
          asksReason && (
            <Help
              en="Write the details in a note on the order. Only the reason you choose is saved in the activity log."
              bn="বিস্তারিত অর্ডারের নোটে লিখুন। অ্যাক্টিভিটি লগে শুধু আপনার বেছে নেওয়া কারণটি থাকবে।"
            />
          )
        )}
        <div className="flex justify-end">
          <Button
            size="small"
            variant={s.question ? "danger" : r.state === "part_finished" ? "secondary" : "primary"}
            disabled={(asksReason && !reason) || (asksNote && !note.trim())}
            isLoading={save.isPending}
            onClick={submit}
          >
            {t(s.button)}
          </Button>
        </div>
      </div>
    </Container>
  );
}
