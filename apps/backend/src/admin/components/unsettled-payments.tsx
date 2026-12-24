import { Button, Container, Input, Label, Text, toast, usePrompt } from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { shortDate } from "../lib/dates";
import { useLang } from "../lib/i18n";
import { formatTaka } from "../lib/money";
import { usePermissions } from "../lib/permissions";
import { apiGet, apiPost, errorText } from "../lib/sdk";
import { Help, PageHeader } from "./notices";

type Payment = {
  id: string;
  gateway: string;
  reference: string;
  amount: number;
  paid_at: string;
  customer: string | null;
  phone: string | null;
  order: (OrderRef & { cancelled: boolean }) | null;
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
  order: OrderRef | null;
};
type StaffNote = {
  id: string;
  kind: "paid_without_stock" | "payment_not_saved";
  gateway: string;
  reference: string;
  amount: number;
  at: string;
  order: OrderRef | null;
  products: { title: string; short: number }[];
};
type Lists = { payments: Payment[]; unclear_refunds: UnclearRefund[]; notes: StaffNote[] };
const KEY = ["unsettled-payments"];

/** Saves one answer of the box and reloads everything that shows it. */
function useSettle(order: OrderRef | null) {
  const { t } = useLang();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ path, body }: { path: string; body?: Record<string, unknown> }) =>
      apiPost(`/admin/unsettled-payments/${path}`, body ?? {}),
    onSuccess: () => toast.success(t({ en: "Saved", bn: "সেভ হয়েছে" })),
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

function PaymentRow({ p }: { p: Payment }) {
  const { lang, t } = useLang();
  const { can } = usePermissions();
  const prompt = usePrompt();
  const [reference, setReference] = useState("");
  const [amount, setAmount] = useState(String(p.amount));
  const settle = useSettle(p.order);
  const sum = Number(amount);
  const cancelText = t({ en: "Cancel", bn: "বাতিল" });

  const refundSent = async () => {
    const taka = formatTaka(sum);
    const ok = await prompt({
      variant: "confirmation",
      title: t({
        en: `Did you send ${taka} from the ${p.gateway} merchant panel?`,
        bn: `${p.gateway} মার্চেন্ট প্যানেল থেকে ${taka} পাঠিয়েছেন?`,
      }),
      description: t({
        en: "This only records that you sent it. It does not send money, and it cannot be undone.",
        bn: "এতে শুধু রেকর্ড হয় যে আপনি টাকা পাঠিয়েছেন। টাকা যায় না, আর এটি ফেরানো যায় না।",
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
  const count = async () => {
    const ok = await prompt({
      variant: "confirmation",
      title: t({
        en: `Count this payment for order #${p.order?.display_id}?`,
        bn: `এই পেমেন্ট অর্ডার #${p.order?.display_id}-এ ধরবেন?`,
      }),
      description: t({
        en: "The order is then paid online and the courier collects no cash. Money beyond what is due stays here to be refunded. It cannot be undone.",
        bn: "তখন অর্ডারটি অনলাইনে পেইড হবে এবং কুরিয়ার কোনো ক্যাশ নেবে না। বাকি টাকার চেয়ে বেশি থাকলে তা রিফান্ডের জন্য এখানে থাকবে। এটি ফেরানো যায় না।",
      }),
      confirmText: t({ en: "Count it", bn: "অর্ডারে ধরুন" }),
      cancelText,
    });
    if (ok) settle.mutate({ path: `${p.id}/count` });
  };

  return (
    <li className="flex flex-col gap-y-3 px-6 py-3">
      <div className="flex flex-col">
        <Text size="small" weight="plus">
          {p.gateway} · {formatTaka(p.amount)} · {p.reference}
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
                  en: "also has this online payment. Count it for the order, or refund it.",
                  bn: "এই অর্ডারে এই অনলাইন পেমেন্টও আছে। অর্ডারে ধরুন, অথবা রিফান্ড করুন।",
                })}
          </Text>
        )}
        {p.newer_order && (
          <Text size="small">
            <OrderLink order={p.newer_order} />{" "}
            {t({
              en: "came later with the same phone or email. Check with the customer.",
              bn: "পরে একই ফোন বা ইমেইল দিয়ে এসেছে। গ্রাহকের সাথে কথা বলে দেখুন।",
            })}
          </Text>
        )}
      </div>
      <div className="flex flex-wrap items-end gap-2">
        {p.order && !p.order.cancelled && can("payments.mark_paid") && (
          <Button size="small" disabled={settle.isPending} onClick={count}>
            {t({ en: "Count it for this order", bn: "এই অর্ডারে ধরুন" })}
          </Button>
        )}
        {can("refunds.create") && (
          <>
            <div className="flex flex-col gap-y-1">
              <Label htmlFor={`refund-amount-${p.id}`} size="small">
                {t({ en: "Refunded amount (৳)", bn: "রিফান্ডের পরিমাণ (৳)" })}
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
              {t({ en: "I have sent this refund", bn: "এই রিফান্ড পাঠিয়েছি" })}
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
  const settle = useSettle(r.order);
  const [text, setText] = useState("");
  const typed = text.trim();
  const taka = formatTaka(r.amount);
  const answer = async (sent: boolean) => {
    const ok = await prompt({
      variant: "confirmation",
      title: sent
        ? t({
            en: `Is the refund of ${taka} in the ${r.gateway} merchant panel?`,
            bn: `${r.gateway} মার্চেন্ট প্যানেলে ${taka} রিফান্ডটি আছে?`,
          })
        : t({
            en: `Is there no refund of ${taka} in the ${r.gateway} merchant panel?`,
            bn: `${r.gateway} মার্চেন্ট প্যানেলে ${taka} রিফান্ডটি নেই?`,
          }),
      description: sent
        ? t({
            en: "This records the refund. It does not send money, and it cannot be undone.",
            bn: "এতে রিফান্ডটি রেকর্ড হয়। টাকা যায় না, আর এটি ফেরানো যায় না।",
          })
        : t({
            en: "This sends nothing. The payment can then be refunded again. If the refund was sent after all, the customer would get the money twice.",
            bn: "এতে কিছু পাঠানো হয় না। এরপর পেমেন্টটি আবার রিফান্ড করা যাবে। রিফান্ডটি আসলে পাঠানো হয়ে থাকলে গ্রাহক দুবার টাকা পাবেন।",
          }),
      confirmText: sent
        ? t({ en: "Yes, it was sent", bn: "হ্যাঁ, পাঠানো হয়েছে" })
        : t({ en: "Yes, it was not sent", bn: "হ্যাঁ, পাঠানো হয়নি" }),
      cancelText: t({ en: "Cancel", bn: "বাতিল" }),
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
          {shortDate(r.asked_at, lang)}
        </Text>
        {r.order && (
          <Text size="small">
            <OrderLink order={r.order} />
          </Text>
        )}
      </div>
      {can("refunds.create") && (
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex flex-col gap-y-1">
            <Label htmlFor={`unclear-${r.id}`} size="small">
              {t({ en: "Refund reference, or a note", bn: "রিফান্ড রেফারেন্স, অথবা নোট" })}
            </Label>
            <Input
              id={`unclear-${r.id}`}
              size="small"
              maxLength={100}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </div>
          {[true, false].map((sent) => (
            <Button
              key={String(sent)}
              size="small"
              variant="secondary"
              disabled={typed.length < 3}
              isLoading={settle.isPending}
              onClick={() => answer(sent)}
            >
              {sent
                ? t({ en: "It was sent", bn: "পাঠানো হয়েছে" })
                : t({ en: "I checked, it was not sent", bn: "দেখেছি, পাঠানো হয়নি" })}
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
  const settle = useSettle(n.order);
  const [note, setNote] = useState("");
  return (
    <li className="flex flex-col gap-y-3 px-6 py-3">
      <div className="flex flex-col">
        <Text size="small" weight="plus">
          {n.gateway} · {formatTaka(n.amount)} · {n.reference}
        </Text>
        <Text size="small" className="text-ui-fg-subtle">
          {shortDate(n.at, lang)}
        </Text>
        <Text size="small">
          {n.order && (
            <>
              <OrderLink order={n.order} />{" "}
            </>
          )}
          {n.kind === "paid_without_stock"
            ? t({
                en: "is paid, but there is not enough stock:",
                bn: "এর টাকা এসেছে, কিন্তু যথেষ্ট স্টক নেই:",
              })
            : t({
                en: "The shop could not save this payment. Look it up in the merchant panel and send the money back from there.",
                bn: "শপ এই পেমেন্ট সেভ করতে পারেনি। মার্চেন্ট প্যানেলে খুঁজে সেখান থেকে টাকা ফেরত দিন।",
              })}{" "}
          {n.products
            .map((p) =>
              t({ en: `${p.title} (${p.short} short)`, bn: `${p.title} (${p.short}টি কম)` }),
            )
            .join(", ")}
        </Text>
      </div>
      {can("payments.mark_paid") && (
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
          <Button
            size="small"
            variant="secondary"
            disabled={note.trim().length < 3}
            isLoading={settle.isPending}
            onClick={() =>
              settle.mutate({ path: `notes/${n.id}/settle`, body: { note: note.trim() } })
            }
          >
            {t({ en: "Settled", bn: "মীমাংসা হয়েছে" })}
          </Button>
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
  const lists = [
    {
      title: { en: "Was this refund sent?", bn: "এই রিফান্ড কি পাঠানো হয়েছে?" },
      help: {
        en: "The gateway did not confirm these refunds. Nothing else of the payment is refunded until you have looked in the merchant panel and answered here.",
        bn: "গেটওয়ে এই রিফান্ডগুলো নিশ্চিত করেনি। মার্চেন্ট প্যানেল দেখে এখানে উত্তর না দেওয়া পর্যন্ত এই পেমেন্টের আর কোনো রিফান্ড হবে না।",
      },
      rows: unclear_refunds.map((r) => <UnclearRefundRow key={r.id} r={r} />),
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
        bn: "অনলাইনে টাকা এসেছে, কিন্তু অর্ডারে ধরা হয়নি",
      },
      help: {
        en: "Settle these before you send the parcel, so the customer does not pay twice.",
        bn: "পার্সেল পাঠানোর আগে এগুলোর মীমাংসা করুন, যাতে গ্রাহককে দুবার টাকা দিতে না হয়।",
      },
      rows: payments.filter((p) => p.order && !p.order.cancelled).map(row),
    },
    {
      title: { en: "Paid online: needs your attention", bn: "অনলাইনে পেইড: আপনার নজর দরকার" },
      help: {
        en: "Call the customer and decide what to do. Then write here what you did.",
        bn: "গ্রাহককে কল করে কী করবেন ঠিক করুন। তারপর কী করেছেন তা এখানে লিখুন।",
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
            <Help en="This page never sends money." bn="এই পেজ থেকে কখনো টাকা যায় না।" />
          </div>
        </Container>
      ))}
    </>
  );
}
