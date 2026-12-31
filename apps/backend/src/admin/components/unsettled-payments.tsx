import { Button, Container, Input, Label, Text, toast, usePrompt } from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { SENT_NOT_RECORDED } from "../../lib/payments/section-titles";
import { shortDate } from "../lib/dates";
import { useLang } from "../lib/i18n";
import { formatTakaExact } from "../lib/money";
import { usePermissions } from "../lib/permissions";
import { apiGet, apiPost, errorText } from "../lib/sdk";
import { OWNER_ROLE } from "../lib/staff";
import { Help, PageHeader } from "./notices";

type Payment = {
  id: string;
  gateway: string;
  reference: string;
  amount: number;
  paid_at: string;
  customer: string | null;
  phone: string | null;
  order: (OrderRef & { cancelled: boolean; delivered: boolean }) | null;
  newer_order: OrderRef | null;
};
type OrderRef = { id: string; display_id: number };
type UnclearRefund = {
  id: string;
  payment_id: string;
  gateway: string;
  reference: string;
  amount: number;
  asked_at: string;
  /** Set: the gateway confirmed it, and only our record is missing. */
  refund_reference: string | null;
  order: OrderRef | null;
};
/** What each kind of entry says, after its order's number if it has one. */
const NOTE_TEXT = {
  paid_without_stock: {
    en: "is paid, but there is not enough stock:",
    bn: "পেইড, কিন্তু যথেষ্ট স্টক নেই:",
  },
  payment_not_saved: {
    en: "No order uses this payment, and the shop will not make one by itself. Look it up in the merchant panel. If it was paid and is not refunded yet, call the customer. Then either place the order by hand, or send the money back from the merchant panel, once.",
    bn: "এই পেমেন্ট দিয়ে কোনো অর্ডার হয়নি, আর শপ নিজে থেকে অর্ডার তৈরি করবে না। মার্চেন্ট প্যানেলে খুঁজুন। টাকা এসে থাকলে এবং এখনো রিফান্ড না হয়ে থাকলে গ্রাহককে কল করুন। তারপর হয় হাতে অর্ডার তৈরি করুন, নয়তো মার্চেন্ট প্যানেল থেকে একবারই টাকা ফেরত পাঠান।",
  },
  // The gateway never said whether the payment was made (issue 521).
  payment_unclear: {
    en: "The gateway gave no clear answer about this payment. The shop does not send money back by itself. Look the payment up in the merchant panel. If it was not paid, choose “It was not paid”. If it was paid, has no order and is not refunded yet, call the customer. Then first choose here what you will do: after that the shop makes no order from this payment. Only then place the order by hand, or, if the Owner agrees, send the money back from the merchant panel. Never do both.",
    bn: "গেটওয়ে এই পেমেন্ট সম্পর্কে স্পষ্ট উত্তর দেয়নি। শপ নিজে থেকে টাকা ফেরত পাঠায় না। মার্চেন্ট প্যানেলে পেমেন্টটি খুঁজুন। টাকা না এসে থাকলে “টাকা আসেনি” বেছে নিন। টাকা এসে থাকলে, এর কোনো অর্ডার না থাকলে এবং এখনো রিফান্ড না হয়ে থাকলে গ্রাহককে কল করুন। তারপর আগে এখানে বেছে নিন আপনি কী করবেন: এরপর শপ এই পেমেন্ট দিয়ে আর কোনো অর্ডার তৈরি করবে না। তার পরেই হাতে অর্ডার তৈরি করুন, অথবা মালিক রাজি হলে মার্চেন্ট প্যানেল থেকে টাকা ফেরত পাঠান। একটি করলে অন্যটি করবেন না।",
  },
  payment_for_order: {
    en: "The shop received this payment, but cannot tell whether it is for this order. Do not send the money back yet. Check in the merchant panel that it was not refunded, then open the order. If nothing else was paid for the order, this money is for the order: do not ask the customer to pay again. Press “Count it for this order”. If the order was paid in another way, or is cancelled, ask the Owner about a refund. The shop does not send money back by itself.",
    bn: "শপ এই পেমেন্টের টাকা পেয়েছে, কিন্তু টাকাটি এই অর্ডারের কি না তা বুঝতে পারেনি। এখনই টাকা ফেরত পাঠাবেন না। মার্চেন্ট প্যানেলে দেখে নিন এটি রিফান্ড হয়ে গেছে কি না, তারপর অর্ডারটি খুলুন। অর্ডারটির জন্য আর কোনো টাকা না এসে থাকলে এই টাকা এই অর্ডারেরই: গ্রাহকের কাছে আবার টাকা চাইবেন না। “এই অর্ডারের পেমেন্ট হিসেবে ধরুন” চাপুন। অর্ডারের পেমেন্ট অন্যভাবে হয়ে থাকলে বা অর্ডারটি বাতিল হলে রিফান্ডের ব্যাপারে মালিকের সাথে কথা বলুন। শপ নিজে থেকে টাকা ফেরত পাঠায় না।",
  },
  payment_became_order: {
    en: "This payment has become this order. Do not send the money back because of this entry; close it.",
    bn: "এই পেমেন্ট দিয়ে এই অর্ডারটি হয়েছে। এই এন্ট্রির কারণে টাকা ফেরত পাঠাবেন না, এন্ট্রিটি বন্ধ করুন।",
  },
  payment_order_cancelled: {
    en: "This payment had become this order, which was cancelled. Check the refund on the order before you send any money back, then close this entry.",
    bn: "এই পেমেন্ট দিয়ে এই অর্ডারটি হয়েছিল, পরে অর্ডারটি বাতিল হয়েছে। টাকা ফেরত পাঠানোর আগে অর্ডারে রিফান্ড হয়েছে কি না দেখে নিন, তারপর এন্ট্রিটি বন্ধ করুন।",
  },
  payment_to_do: { en: "Still to do", bn: "এখনো করা বাকি" },
};
/** Staff's own answer about an unclear payment. */
const OUTCOMES = {
  not_paid: { en: "It was not paid", bn: "টাকা আসেনি" },
  send_back: { en: "I will send the money back", bn: "আমি টাকা ফেরত পাঠাব" },
  by_hand: { en: "I will place the order by hand", bn: "আমি হাতে অর্ডার তৈরি করব" },
};
type Outcome = keyof typeof OUTCOMES;
/** The gateway does not say what staff say: nothing is saved until they are sure. */
const CONFIRM = {
  no_answer: {
    title: { en: "The gateway gave no clear answer", bn: "গেটওয়ে স্পষ্ট উত্তর দেয়নি" },
    text: {
      en: "The gateway gave no clear answer. Close this only if you have looked in the merchant panel and no money was received for this payment.",
      bn: "গেটওয়ে স্পষ্ট উত্তর দেয়নি। মার্চেন্ট প্যানেলে দেখে এই পেমেন্টের কোনো টাকা না এসে থাকলে তবেই এন্ট্রিটি বন্ধ করুন।",
    },
  },
  says_not_paid: {
    title: OUTCOMES.by_hand,
    text: {
      en: "The gateway says that this payment was not made. If you place the order by hand, the customer still has to pay for it. Do you still want to place it?",
      bn: "গেটওয়ে বলছে, এই পেমেন্টের টাকা আসেনি। হাতে অর্ডার তৈরি করলে গ্রাহককে এর টাকা দিতে হবে। তবুও কি অর্ডারটি তৈরি করতে চান?",
    },
  },
};
type StaffNote = {
  id: string;
  kind: keyof typeof NOTE_TEXT;
  gateway: string;
  reference: string;
  amount: number | null;
  at: string;
  customer: string | null;
  phone: string | null;
  newer_order: OrderRef | null;
  order: OrderRef | null;
  products: { title: string; short: number }[];
  closed: { outcome: string | null; note: string | null; by: string | null; at: string } | null;
};
type Lists = { payments: Payment[]; unclear_refunds: UnclearRefund[]; notes: StaffNote[] };
type Saved = {
  ok: boolean;
  warning?: "not_listed" | "parcel_unclear" | keyof typeof CONFIRM;
};
const KEY = ["unsettled-payments"];
/** Not "Cancel": next to a refund or an order that could mean cancelling it. */
const GO_BACK = { en: "Go back", bn: "ফিরে যান" };
/** The buttons of an unclear refund, and the confirm button of the question each one asks. */
const WAS_SENT = { en: "Record: it was sent", bn: "পাঠানো হয়েছে, রেকর্ড করুন" };
const NOT_SENT = { en: "Record: it was not sent", bn: "পাঠানো হয়নি, রেকর্ড করুন" };

/** Counted by the Owner while a cancelled parcel may still be at its courier (issue 1978). */
const cancelledParcel = (order: OrderRef | null) => ({
  title: {
    en: `Order #${order?.display_id}: is the cancelled parcel really cancelled at the courier?`,
    bn: `অর্ডার #${order?.display_id}: বাতিল করা পার্সেলটি কি কুরিয়ারের কাছেও বাতিল হয়েছে?`,
  },
  description: {
    en: "Nothing is saved yet. A cancelled parcel of this order may still be at the courier and collect cash. Look in the courier portal. Is there more than one? Check each of them. Is it not cancelled there? Go back and cancel it there first. Count the payment only if the parcel is cancelled there and no cash was taken. Your answer is written into the activity log, and it cannot be undone.",
    bn: "এখনো কিছু সেভ হয়নি। এই অর্ডারের একটি বাতিল পার্সেল এখনো কুরিয়ারের কাছে থাকতে পারে এবং কুরিয়ার ক্যাশ নিতে পারে। কুরিয়ার পোর্টালে দেখুন। একাধিক থাকলে প্রতিটি দেখুন। সেখানে বাতিল হয়নি? ফিরে গিয়ে আগে সেখানে বাতিল করুন। পার্সেলটি সেখানে বাতিল হয়ে থাকলে এবং কোনো ক্যাশ নেওয়া না হয়ে থাকলে তবেই পেমেন্টটি ধরুন। আপনার উত্তর অ্যাক্টিভিটি লগে লেখা থাকবে, আর এটি ফেরানো যাবে না।",
  },
  confirm: {
    en: "Cancelled there, no cash taken: count it",
    bn: "সেখানে বাতিল, ক্যাশ নেওয়া হয়নি: পেমেন্ট ধরুন",
  },
});

/**
 * Saves one answer of the box and reloads everything that shows it. When the gateway does not
 * list the refund that was typed, nothing is saved until staff say that they are sure.
 */
function useSettle(order: OrderRef | null, gateway: string) {
  const { t } = useLang();
  const prompt = usePrompt();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ path, body = {} }: { path: string; body?: Record<string, unknown> }) => {
      const send = (more: object = {}) =>
        apiPost<Saved>(`/admin/unsettled-payments/${path}`, { ...body, ...more });
      const first = await send();
      if (first.warning === "parcel_unclear") {
        const ask = cancelledParcel(order);
        const checked = await prompt({
          variant: "confirmation",
          title: t(ask.title),
          description: t(ask.description),
          confirmText: t(ask.confirm),
          cancelText: t(GO_BACK),
        });
        return checked ? send({ parcel_cancelled: true }) : first;
      }
      if (!first.warning) return first;
      if (first.warning !== "not_listed") {
        const ask = CONFIRM[first.warning];
        const yes = await prompt({
          variant: "confirmation",
          title: t(ask.title),
          description: t(ask.text),
          confirmText: t(OUTCOMES[body.outcome as Outcome]),
          cancelText: t(GO_BACK),
        });
        return yes ? send({ confirmed: true }) : first;
      }
      const sure = await prompt({
        variant: "confirmation",
        title: t({
          en: `${gateway} does not list a refund with this reference`,
          bn: `${gateway}-এর তালিকায় এই রেফারেন্সের কোনো রিফান্ড নেই`,
        }),
        description: t({
          en: `Nothing is saved yet. Look for the refund in the ${gateway} merchant panel. If the reference is different there, or the refund is not there, go back. If you record a refund that was not sent, the customer does not get the money, and the shop no longer shows that it is owed. This cannot be undone.`,
          bn: `এখনো কিছু সেভ হয়নি। ${gateway} মার্চেন্ট প্যানেলে রিফান্ডটি খুঁজুন। সেখানে রেফারেন্স অন্য হলে বা রিফান্ডটি না থাকলে ফিরে যান। পাঠানো হয়নি এমন রিফান্ড রেকর্ড করলে গ্রাহক টাকা পাবেন না, আর টাকা যে বাকি তা শপে আর দেখা যাবে না। এটি ফেরানো যাবে না।`,
        }),
        confirmText: t({ en: "I saw it there, record it", bn: "প্যানেলে দেখেছি, রেকর্ড করুন" }),
        cancelText: t(GO_BACK),
      });
      return sure ? send({ unlisted: true }) : first;
    },
    onSuccess: ({ ok }) => {
      if (ok) toast.success(t({ en: "Saved", bn: "সেভ হয়েছে" }));
    },
    onError: (err) => toast.error(t(errorText(err))),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: KEY });
      qc.invalidateQueries({ queryKey: ["orders"] });
      if (order) qc.invalidateQueries({ queryKey: ["order-helper", order.id] });
    },
  });
}

function OrderLink({ order }: { order: OrderRef }) {
  const { t } = useLang();
  return (
    <Link to={`/orders/${order.id}`} className="text-ui-fg-interactive-hover hover:underline">
      {t({ en: `Order #${order.display_id}`, bn: `অর্ডার #${order.display_id}` })}
    </Link>
  );
}

/** Paid, no order: a later order with the same phone or email. */
function NewerOrder({ order }: { order: OrderRef }) {
  const { t } = useLang();
  return (
    <Text size="small">
      <OrderLink order={order} />{" "}
      {t({
        en: "came later with the same phone or email. Check with the customer.",
        bn: "পরে একই ফোন বা ইমেইল দিয়ে এসেছে। গ্রাহকের সাথে কথা বলে দেখুন।",
      })}
    </Text>
  );
}

/** Asked before a payment is counted for its order. */
function useAskCount() {
  const { t } = useLang();
  const prompt = usePrompt();
  return (order: OrderRef) =>
    prompt({
      variant: "confirmation",
      title: t({
        en: `Count this payment for order #${order.display_id}?`,
        bn: `এই টাকা অর্ডার #${order.display_id}-এর পেমেন্ট হিসেবে ধরবেন?`,
      }),
      description: t({
        en: "The order is then paid online and no cash is collected for it. If the payment is more than the order still needs, the rest stays in this list to be refunded. No money is sent from here, and it cannot be undone.",
        bn: "এতে অর্ডারটি অনলাইনে পেইড হবে এবং এর জন্য আর কোনো ক্যাশ নেওয়া হবে না। পেমেন্টটি অর্ডারের বাকি টাকার চেয়ে বেশি হলে বাড়তি টাকা রিফান্ডের জন্য এই তালিকায় থাকবে। এখান থেকে কোনো টাকা পাঠানো হয় না, আর এটি ফেরানো যাবে না।",
      }),
      confirmText: t({ en: "Count it", bn: "পেমেন্ট হিসেবে ধরুন" }),
      cancelText: t(GO_BACK),
    });
}

function PaymentRow({ p }: { p: Payment }) {
  const { lang, t } = useLang();
  const { can, me } = usePermissions();
  const owner = me?.role === OWNER_ROLE;
  const prompt = usePrompt();
  const [reference, setReference] = useState("");
  const [amount, setAmount] = useState(String(p.amount));
  const settle = useSettle(p.order, p.gateway);
  const askCount = useAskCount();
  const sum = Number(amount);
  const cancelText = t(GO_BACK);

  const refundSent = async () => {
    const taka = formatTakaExact(sum);
    const ok = await prompt({
      variant: "confirmation",
      title: t({
        en: `Did you send ${taka} from the ${p.gateway} merchant panel?`,
        bn: `${p.gateway} মার্চেন্ট প্যানেল থেকে ${taka} পাঠিয়েছেন?`,
      }),
      description: t({
        en: "This only records that you sent it. No money is sent from here, and it cannot be undone.",
        bn: "এতে শুধু রেকর্ড হবে যে আপনি টাকা পাঠিয়েছেন। এখান থেকে কোনো টাকা পাঠানো হয় না, আর এটি ফেরানো যাবে না।",
      }),
      confirmText: t({ en: "Yes, I sent it", bn: "হ্যাঁ, পাঠিয়েছি" }),
      cancelText,
    });
    if (ok) {
      settle.mutate({
        path: `${p.id}/refund-sent`,
        body: { amount: sum, refund_reference: reference.trim() },
      });
    }
  };
  /** Delivered already: only the Owner can say that no cash was collected (issue 1978). */
  const countDelivered = async () => {
    const ok = await prompt({
      variant: "confirmation",
      title: t({
        en: `Order #${p.order?.display_id}: was cash collected at the delivery?`,
        bn: `অর্ডার #${p.order?.display_id}: ডেলিভারির সময় কি ক্যাশ নেওয়া হয়েছে?`,
      }),
      description: t({
        en: "Ask the courier or the person who delivered it before you answer. If no cash was collected, the online payment is counted for this order, and nobody will look for its cash any more. If cash was collected, go back and record it. Then send back only what the customer paid more than the order costs. If the payment is more than the order still needs, the rest stays in this list to be refunded. No money is sent from here. Once counted, it cannot be undone.",
        bn: "উত্তর দেওয়ার আগে কুরিয়ার বা যিনি ডেলিভারি দিয়েছেন তাঁকে জিজ্ঞেস করুন। ক্যাশ নেওয়া না হয়ে থাকলে অনলাইন পেমেন্টটি এই অর্ডারের পেমেন্ট হিসেবে ধরা হবে, আর এর ক্যাশের খোঁজ কেউ করবে না। ক্যাশ নেওয়া হয়ে থাকলে ফিরে গিয়ে তা রেকর্ড করুন। তারপর গ্রাহক অর্ডারের দামের চেয়ে যতটুকু বেশি দিয়েছেন, শুধু ততটুকু ফেরত পাঠান। পেমেন্টটি অর্ডারের বাকি টাকার চেয়ে বেশি হলে বাড়তি টাকা রিফান্ডের জন্য এই তালিকায় থাকবে। এখান থেকে কোনো টাকা পাঠানো হয় না। একবার ধরা হলে আর ফেরানো যাবে না।",
      }),
      confirmText: t({
        en: "No cash collected: count it",
        bn: "ক্যাশ নেওয়া হয়নি: পেমেন্ট ধরুন",
      }),
      cancelText: t({ en: "Collected, or not sure", bn: "নেওয়া হয়েছে, বা নিশ্চিত নই" }),
    });
    if (ok) settle.mutate({ path: `${p.id}/count-by-owner`, body: { no_cash_collected: true } });
  };
  const count = async () => {
    if (await askCount(p.order!)) {
      settle.mutate({ path: `${p.id}/${owner ? "count-by-owner" : "count"}` });
    }
  };

  return (
    <li className="flex flex-col gap-y-3 px-6 py-3">
      <div className="flex flex-col">
        <Text size="small" weight="plus">
          {p.gateway} · {formatTakaExact(p.amount)} · {p.reference}
        </Text>
        <Text size="small" className="text-ui-fg-subtle">
          {[shortDate(p.paid_at, lang), p.customer, p.phone].filter(Boolean).join(" · ")}
        </Text>
        {p.order && (
          <Text size="small">
            <OrderLink order={p.order} />{" "}
            {p.order.cancelled
              ? t({
                  en: "is cancelled, but this money is not refunded.",
                  bn: "বাতিল হয়েছে, কিন্তু এই টাকা রিফান্ড করা হয়নি।",
                })
              : t({
                  en: "also has this online payment, but does not count it. Count it for the order, or send it back from the merchant panel and record that here.",
                  bn: "তৈরি হয়েছে, কিন্তু এই অনলাইন পেমেন্ট এতে ধরা হয়নি। অর্ডারের পেমেন্ট হিসেবে ধরুন, অথবা মার্চেন্ট প্যানেল থেকে ফেরত পাঠিয়ে এখানে রেকর্ড করুন।",
                })}
          </Text>
        )}
        {p.newer_order && <NewerOrder order={p.newer_order} />}
      </div>
      <div className="flex flex-wrap items-end gap-2">
        {p.order && !p.order.cancelled && can("payments.mark_paid") && (
          <Button
            size="small"
            disabled={settle.isPending}
            onClick={p.order.delivered && owner ? countDelivered : count}
          >
            {t({ en: "Count it for this order", bn: "এই অর্ডারের পেমেন্ট হিসেবে ধরুন" })}
          </Button>
        )}
        {can("refunds.create") && (
          <>
            <div className="flex flex-col gap-y-1">
              <Label htmlFor={`refund-amount-${p.id}`} size="small">
                {t({ en: "Amount you sent (৳)", bn: "যত টাকা পাঠিয়েছেন (৳)" })}
              </Label>
              <Input
                id={`refund-amount-${p.id}`}
                type="number"
                size="small"
                min={0.01}
                max={p.amount}
                step={0.01}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-y-1">
              <Label htmlFor={`refund-ref-${p.id}`} size="small">
                {t({
                  en: `Refund reference from ${p.gateway}`,
                  bn: `${p.gateway}-এর রিফান্ড রেফারেন্স`,
                })}
              </Label>
              <Input
                id={`refund-ref-${p.id}`}
                size="small"
                maxLength={100}
                value={reference}
                onChange={(e) => setReference(e.target.value)}
              />
            </div>
            <Button
              size="small"
              variant="secondary"
              disabled={!(sum > 0 && sum <= p.amount) || reference.trim().length < 3}
              isLoading={settle.isPending}
              onClick={refundSent}
            >
              {t({ en: "Record: I have sent this refund", bn: "রিফান্ড পাঠিয়েছি, রেকর্ড করুন" })}
            </Button>
          </>
        )}
      </div>
    </li>
  );
}

/** The gateway never confirmed this refund: staff look in its panel and say what they found. */
function UnclearRefundRow({ r }: { r: UnclearRefund }) {
  const { lang, t } = useLang();
  const { can } = usePermissions();
  const prompt = usePrompt();
  const settle = useSettle(r.order, r.gateway);
  const [text, setText] = useState("");
  const typed = r.refund_reference ?? text.trim();
  const taka = formatTakaExact(r.amount);
  const answer = async (sent: boolean) => {
    const ok = await prompt({
      variant: "confirmation",
      title: sent
        ? t({
            en: `Record that the refund of ${taka} was sent?`,
            bn: `${taka} রিফান্ড পাঠানো হয়েছে বলে রেকর্ড করবেন?`,
          })
        : t({
            en: `Record that the refund of ${taka} was NOT sent?`,
            bn: `${taka} রিফান্ড পাঠানো হয়নি বলে রেকর্ড করবেন?`,
          }),
      description: r.refund_reference
        ? t({
            en: `${r.gateway} confirmed that it already sent this refund. This only records it. No money is sent from here, and it cannot be undone.`,
            bn: `${r.gateway} নিশ্চিত করেছে যে রিফান্ডটি আগেই পাঠানো হয়েছে। এতে শুধু সেটি রেকর্ড হবে। এখান থেকে কোনো টাকা পাঠানো হয় না, আর এটি ফেরানো যাবে না।`,
          })
        : sent
          ? t({
              en: `Only if you have seen this refund in the ${r.gateway} merchant panel. No money is sent from here, and it cannot be undone.`,
              bn: `${r.gateway} মার্চেন্ট প্যানেলে রিফান্ডটি দেখে থাকলে তবেই করুন। এখান থেকে কোনো টাকা পাঠানো হয় না, আর এটি ফেরানো যাবে না।`,
            })
          : t({
              en: `Only if you looked in the ${r.gateway} merchant panel and it is not there, also not as pending. No money is sent from here. The payment can then be refunded again: if the first refund goes through after all, the customer gets the money twice. It cannot be undone.`,
              bn: `${r.gateway} মার্চেন্ট প্যানেলে দেখে রিফান্ডটি না পেলে, এমনকি পেন্ডিং হিসেবেও না থাকলে, তবেই করুন। এখান থেকে কোনো টাকা পাঠানো হয় না। এরপর পেমেন্টটি আবার রিফান্ড করা যাবে: আগের রিফান্ডটি পরে চলে গেলে গ্রাহক দুবার টাকা পাবেন। এটি ফেরানো যাবে না।`,
            }),
      confirmText: t(sent ? WAS_SENT : NOT_SENT),
      cancelText: t(GO_BACK),
    });
    if (!ok) return;
    settle.mutate({
      path: `${r.payment_id}/refunds/${r.id}/answer`,
      body: sent ? { sent, refund_reference: typed } : { sent, note: typed },
    });
  };
  return (
    <li className="flex flex-col gap-y-3 px-6 py-3">
      <div className="flex flex-col">
        <Text size="small" weight="plus">
          {r.gateway} · {taka} · {r.reference}
        </Text>
        <Text size="small" className="text-ui-fg-subtle">
          {[shortDate(r.asked_at, lang), r.refund_reference].filter(Boolean).join(" · ")}
        </Text>
        {r.order && (
          <Text size="small">
            <OrderLink order={r.order} />
          </Text>
        )}
      </div>
      {can("refunds.create") && (
        <div className="flex flex-wrap items-end gap-2">
          {!r.refund_reference && (
            <div className="flex flex-col gap-y-1">
              <Label htmlFor={`unclear-${r.id}`} size="small">
                {t({
                  en: "If it was sent: the refund reference from the panel. If not: a note.",
                  bn: "পাঠানো হয়ে থাকলে: প্যানেলের রিফান্ড রেফারেন্স। না হলে: একটি নোট।",
                })}
              </Label>
              <Input
                id={`unclear-${r.id}`}
                size="small"
                maxLength={100}
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
            </div>
          )}
          {(r.refund_reference ? [true] : [true, false]).map((sent) => (
            <Button
              key={String(sent)}
              size="small"
              variant="secondary"
              disabled={typed.length < 3}
              isLoading={settle.isPending}
              onClick={() => answer(sent)}
            >
              {sent ? t(WAS_SENT) : t(NOT_SENT)}
            </Button>
          ))}
        </div>
      )}
    </li>
  );
}

/** Something staff deal with outside this page; they close it with a note. */
function NoteRow({ n }: { n: StaffNote }) {
  const { lang, t } = useLang();
  const { can } = usePermissions();
  const settle = useSettle(n.order, n.gateway);
  const askCount = useAskCount();
  const [note, setNote] = useState("");
  // A payment is a customer's money: the refund right as well.
  const maySettle =
    can("payments.mark_paid") && (n.kind === "paid_without_stock" || can("refunds.create"));
  /** An unclear payment is closed with an answer; the order is there already for the second kind. */
  const outcomes: Outcome[] =
    n.kind === "payment_unclear"
      ? ["not_paid", "send_back", "by_hand"]
      : n.kind === "payment_for_order"
        ? ["not_paid", "send_back"]
        : [];
  const close = (outcome?: Outcome) =>
    settle.mutate({
      path: `notes/${n.id}/settle`,
      body: { note: note.trim(), ...(outcome && { outcome }) },
    });
  const count = async (order: OrderRef) => {
    if (await askCount(order)) settle.mutate({ path: `notes/${n.id}/count` });
  };
  return (
    <li className="flex flex-col gap-y-3 px-6 py-3">
      <div className="flex flex-col">
        <Text size="small" weight="plus">
          {[n.gateway, n.amount && formatTakaExact(n.amount), n.reference]
            .filter(Boolean)
            .join(" · ")}
        </Text>
        <Text size="small" className="text-ui-fg-subtle">
          {[shortDate(n.at, lang), n.customer, n.phone].filter(Boolean).join(" · ")}
        </Text>
        <Text size="small">
          {n.order && (
            <>
              <OrderLink order={n.order} />{" "}
            </>
          )}
          {t(NOTE_TEXT[n.kind])}{" "}
          {n.products
            .map((p) =>
              t({ en: `${p.title} (${p.short} short)`, bn: `${p.title} (${p.short}টি কম)` }),
            )
            .join(", ")}
        </Text>
        {n.closed && (
          <Text size="small">
            {[
              n.closed.outcome &&
                n.closed.outcome in OUTCOMES &&
                t(OUTCOMES[n.closed.outcome as Outcome]),
              n.closed.note,
              n.closed.by,
              shortDate(n.closed.at, lang),
            ]
              .filter(Boolean)
              .join(" · ")}
          </Text>
        )}
        {n.newer_order && <NewerOrder order={n.newer_order} />}
      </div>
      {n.kind === "payment_for_order" && n.order && can("payments.mark_paid") && (
        <div>
          <Button size="small" isLoading={settle.isPending} onClick={() => count(n.order!)}>
            {t({ en: "Count it for this order", bn: "এই অর্ডারের পেমেন্ট হিসেবে ধরুন" })}
          </Button>
        </div>
      )}
      {maySettle && (
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex flex-col gap-y-1">
            <Label htmlFor={`note-${n.id}`} size="small">
              {t({ en: "What did you do?", bn: "কী করেছেন?" })}
            </Label>
            <Input
              id={`note-${n.id}`}
              size="small"
              maxLength={500}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
          {(outcomes.length ? outcomes : [undefined]).map((outcome) => (
            <Button
              key={outcome ?? "done"}
              size="small"
              variant="secondary"
              disabled={note.trim().length < 3}
              isLoading={settle.isPending}
              onClick={() => close(outcome)}
            >
              {t(
                outcome
                  ? OUTCOMES[outcome]
                  : { en: "Done, remove from the list", bn: "কাজ শেষ, তালিকা থেকে সরান" },
              )}
            </Button>
          ))}
        </div>
      )}
    </li>
  );
}

/**
 * Online money that waits for staff (issue 518). Shown only when there is any: money no order
 * needs, refunds the gateway never confirmed, and paid orders that are short of stock. Nothing
 * here sends money.
 */
export function UnsettledPayments() {
  const { lang, t } = useLang();
  const { can } = usePermissions();
  const q = useQuery({
    queryKey: KEY,
    queryFn: () => apiGet<Lists>("/admin/unsettled-payments"),
    enabled: can("orders.view"),
    refetchInterval: 60_000,
  });
  if (q.isError) {
    return (
      <Container className="mb-3">
        <Text size="small" className="text-ui-fg-error">
          {t({
            en: "Could not check for online payments that need a refund:",
            bn: "রিফান্ড দরকার এমন অনলাইন পেমেন্ট আছে কি না দেখা যায়নি:",
          })}{" "}
          {t(errorText(q.error))}
        </Text>
      </Container>
    );
  }
  const { payments = [], unclear_refunds = [], notes = [] } = q.data ?? {};
  const row = (p: Payment) => <PaymentRow key={`${p.id}-${p.amount}`} p={p} />;
  const refundRows = (which: (r: UnclearRefund) => boolean) =>
    unclear_refunds.filter(which).map((r) => <UnclearRefundRow key={r.id} r={r} />);
  const lists = [
    {
      title: { en: "Was this refund sent?", bn: "এই রিফান্ড কি পাঠানো হয়েছে?" },
      help: {
        en: "The gateway did not confirm these refunds. Nothing else of the payment is refunded until you have looked in the merchant panel and answered here.",
        bn: "গেটওয়ে এই রিফান্ডগুলো নিশ্চিত করেনি। মার্চেন্ট প্যানেল দেখে এখানে উত্তর না দেওয়া পর্যন্ত এই পেমেন্টের আর কোনো রিফান্ড হবে না।",
      },
      rows: refundRows((r) => !r.refund_reference),
    },
    {
      title: SENT_NOT_RECORDED,
      help: {
        en: "The gateway already sent these refunds, but the shop could not save them. Do not send them again, or the customer gets the money twice. Record them here. Until then nothing else of the payment is refunded.",
        bn: "গেটওয়ে এই রিফান্ডগুলো আগেই পাঠিয়েছে, কিন্তু শপ সেভ করতে পারেনি। আবার পাঠাবেন না, তাহলে গ্রাহক দুবার টাকা পাবেন। এখানে রেকর্ড করুন। তার আগে এই পেমেন্টের আর কোনো রিফান্ড হবে না।",
      },
      rows: refundRows((r) => !!r.refund_reference),
    },
    {
      title: {
        en: "Cancelled order: refund needed",
        bn: "বাতিল অর্ডার: রিফান্ড দরকার",
      },
      help: {
        en: "Send the refund from the gateway's merchant panel, then record it here.",
        bn: "গেটওয়ের মার্চেন্ট প্যানেল থেকে রিফান্ড পাঠান, তারপর এখানে রেকর্ড করুন।",
      },
      rows: payments.filter((p) => p.order?.cancelled).map(row),
    },
    {
      title: { en: "Paid, no order: refund needed", bn: "টাকা এসেছে, অর্ডার নেই: রিফান্ড দরকার" },
      help: {
        en: "The shop could not place these orders. Call the customer, send the refund from the gateway's merchant panel, then record it here.",
        bn: "এই অর্ডারগুলো শপ তৈরি করতে পারেনি। গ্রাহককে কল করুন, গেটওয়ের মার্চেন্ট প্যানেল থেকে রিফান্ড পাঠান, তারপর এখানে রেকর্ড করুন।",
      },
      rows: payments.filter((p) => !p.order).map(row),
    },
    {
      title: {
        en: "Paid online, but the order does not count it",
        bn: "অনলাইনে টাকা এসেছে, কিন্তু অর্ডারের পেমেন্ট হিসেবে ধরা হয়নি",
      },
      help: {
        en: "Decide before you send the parcel, so the customer does not pay twice. If you count the payment, no cash is collected for it. If you refund it, the cash is still collected.",
        bn: "পার্সেল পাঠানোর আগেই ঠিক করুন, যাতে গ্রাহককে দুবার টাকা দিতে না হয়। পেমেন্টটি অর্ডারে ধরলে এর জন্য আর ক্যাশ নেওয়া হবে না। রিফান্ড করলে ক্যাশ নেওয়া হবে।",
      },
      rows: payments.filter((p) => p.order && !p.order.cancelled).map(row),
    },
    {
      title: { en: "Paid online: needs your attention", bn: "অনলাইনে পেইড: আপনার নজর দরকার" },
      help: {
        en: "Call the customer and decide what to do. Then write here what you did, with the refund reference if you sent money back. This only saves your note.",
        bn: "গ্রাহককে কল করে কী করবেন ঠিক করুন। তারপর কী করেছেন তা এখানে লিখুন; টাকা ফেরত পাঠালে রিফান্ড রেফারেন্সও লিখুন। এতে শুধু আপনার নোট সেভ হয়।",
      },
      rows: notes.map((n) => <NoteRow key={n.id} n={n} />),
    },
  ].filter((l) => l.rows.length);
  return (
    <>
      {lists.map((l) => (
        <Container key={l.title.en} className="mb-3 divide-y p-0" data-testid="unsettled-payments">
          <PageHeader level="h2" langSwitch={false} title={l.title} help={l.help} />
          <ul lang={lang} className="divide-y">
            {l.rows}
          </ul>
          <div lang={lang} className="px-6 py-3">
            <Help
              en="No money is ever sent from this list."
              bn="এই তালিকা থেকে কখনো কোনো টাকা পাঠানো হয় না।"
            />
          </div>
        </Container>
      ))}
    </>
  );
}
