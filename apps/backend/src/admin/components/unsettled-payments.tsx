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
  order: { id: string; display_id: number } | null;
};
const KEY = ["unsettled-payments"];

function PaymentRow({ p }: { p: Payment }) {
  const { lang, t } = useLang();
  const { can } = usePermissions();
  const prompt = usePrompt();
  const qc = useQueryClient();
  const [reference, setReference] = useState("");
  const [amount, setAmount] = useState(String(p.amount));
  const settle = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: Record<string, unknown> }) =>
      apiPost(`/admin/unsettled-payments/${p.id}/${path}`, body ?? {}),
    onSuccess: () => toast.success(t({ en: "Saved", bn: "সেভ হয়েছে" })),
    onError: (err) => toast.error(t(errorText(err))),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: KEY });
      qc.invalidateQueries({ queryKey: ["orders"] });
      if (p.order) qc.invalidateQueries({ queryKey: ["order-helper", p.order.id] });
    },
  });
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
        path: "refund-sent",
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
    if (ok) settle.mutate({ path: "count" });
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
            <Link
              to={`/orders/${p.order.id}`}
              className="text-ui-fg-interactive-hover hover:underline"
            >
              {t({ en: `Order #${p.order.display_id}`, bn: `অর্ডার #${p.order.display_id}` })}
            </Link>{" "}
            {t({
              en: "also has this online payment. Count it for the order, or refund it.",
              bn: "এই অর্ডারে এই অনলাইন পেমেন্টও আছে। অর্ডারে ধরুন, অথবা রিফান্ড করুন।",
            })}
          </Text>
        )}
      </div>
      <div className="flex flex-wrap items-end gap-2">
        {p.order && can("payments.mark_paid") && (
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

/**
 * Money a gateway took that no order counts (issue 518). Shown only when there is any. Staff
 * count it for the order, or send it back from the merchant panel and record that here.
 */
export function UnsettledPayments() {
  const { lang, t } = useLang();
  const { can } = usePermissions();
  const q = useQuery({
    queryKey: KEY,
    queryFn: () => apiGet<{ payments: Payment[] }>("/admin/unsettled-payments"),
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
  const payments = q.data?.payments ?? [];
  if (!payments.length) return null;
  const lists = [
    {
      title: { en: "Paid, no order: refund needed", bn: "টাকা এসেছে, অর্ডার নেই: রিফান্ড দরকার" },
      help: {
        en: "The shop could not place these orders. Call the customer, send the refund from the gateway's merchant panel, then record it here.",
        bn: "এই অর্ডারগুলো শপ তৈরি করতে পারেনি। গ্রাহককে কল করুন, গেটওয়ের মার্চেন্ট প্যানেল থেকে রিফান্ড পাঠান, তারপর এখানে রেকর্ড করুন।",
      },
      rows: payments.filter((p) => !p.order),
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
      rows: payments.filter((p) => p.order),
    },
  ].filter((l) => l.rows.length);
  return (
    <>
      {lists.map((l) => (
        <Container key={l.title.en} className="mb-3 divide-y p-0" data-testid="unsettled-payments">
          <PageHeader level="h2" langSwitch={false} title={l.title} help={l.help} />
          <ul lang={lang} className="divide-y">
            {l.rows.map((p) => (
              <PaymentRow key={`${p.id}-${p.amount}`} p={p} />
            ))}
          </ul>
          <div lang={lang} className="px-6 py-3">
            <Help en="This page never sends money." bn="এই পেজ থেকে কখনো টাকা যায় না।" />
          </div>
        </Container>
      ))}
    </>
  );
}
