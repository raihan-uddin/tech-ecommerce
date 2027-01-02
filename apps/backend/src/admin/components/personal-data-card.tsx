import { Button, Checkbox, Container, Label, Text, toast, usePrompt } from "@medusajs/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { PageHeader } from "./notices";
import { shortDay } from "../lib/dates";
import { useLang, type Text as Pair } from "../lib/i18n";
import { formatTaka } from "../lib/money";
import { orderCardKey } from "../lib/orders";
import { usePermissions } from "../lib/permissions";
import { apiDelete, apiGet, apiPost, errorText } from "../lib/sdk";
import { OWNER_ROLE } from "../lib/staff";

/** What the erase leaves because another record or order has the same email or mobile. */
const KEPT = {
  tickets: { en: "contact messages", bn: "যোগাযোগের মেসেজ" },
  leads: { en: "builder requests", bn: "বিল্ডার অনুরোধ" },
  requests: { en: "product requests", bn: "পণ্যের অনুরোধ" },
  alerts: { en: "alerts", bn: "অ্যালার্ট" },
  emails: { en: "log of sent emails", bn: "পাঠানো ইমেইলের তালিকা" },
  addresses: { en: "old checkout addresses", bn: "চেকআউটের পুরোনো ঠিকানা" },
} satisfies Record<string, Pair>;

/** `GET /admin/customers/:id/open-points` (lib/customer-open-points.ts). */
export type OpenPoints = {
  deleted: boolean;
  last_order_id: string | null;
  erased: boolean;
  request: { id: string; created_at: string } | null;
  open_orders: number[];
  open_returns: number[];
  warranty: { order: number; title: string; until: string }[];
  unpaid: { order: number; amount: number }[];
  owed: { order: number | null; amount: number }[];
  other_records: { id: string; has_account: boolean; deleted: boolean; order_id: string | null }[];
  kept: Record<keyof typeof KEPT, number>;
  /** Only for an order without a customer record: the orders with the same mobile. */
  other_orders?: { id: string; display_id: number; name: string; city: string }[];
  /** Names exactly the points to confirm; null when there are none. */
  fingerprint: string | null;
  can_email: boolean;
  email_unconfirmed: boolean;
};

/** What became of the email to a customer who asked for the erase; null: there was no request. */
type DoneEmail = "sent" | "failed" | "no_address" | "not_confirmed" | null;

/**
 * Personal data requests (security review M2, docs/runbooks/personal-data-requests.md): the
 * Owner downloads everything the shop holds about this customer, or erases their personal
 * details. Both are audited on the server, which also refuses every other role.
 * `orderId`: the card is on that order's page. Without a customer it is about an order that has no
 * customer record (issue 2059), erase only.
 */
export function PersonalDataCard({
  customer,
  orderId,
  note,
}: {
  customer?: { id: string; erased: boolean };
  orderId?: string;
  /** Shown above the points until the data is erased. */
  note?: Pair;
}) {
  const { lang, t } = useLang();
  const { me } = usePermissions();
  const prompt = usePrompt();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  /** The fingerprint of the points the Owner ticked; a change in them takes the tick away. */
  const [ticked, setTicked] = useState<string | null>(null);
  /** What stays, as it was when the Owner ticked that support knows; a change takes the tick away. */
  const [told, setTold] = useState<string | null>(null);
  const [doneEmail, setDoneEmail] = useState<DoneEmail>(null);
  const owner = me?.role === OWNER_ROLE;
  const erased = !!customer?.erased;
  const path = customer ? `/admin/customers/${customer.id}` : `/admin/orders/${orderId}`;
  const q = useQuery({
    queryKey: orderId
      ? orderCardKey(orderId, "open-points")
      : ["customer-open-points", customer?.id],
    queryFn: () => apiGet<{ open_points: OpenPoints }>(`${path}/open-points`),
    enabled: owner,
  });
  if (!owner) return null;

  const points = q.data?.open_points;
  const request = points?.request ?? null;
  /** They asked for this, but the shop does not email an address that was never confirmed. */
  const unconfirmed = !!request && !!points?.email_unconfirmed;
  const orders = (numbers: number[]) => numbers.map((n) => `#${n}`).join(", ");
  const amounts = (rows: OpenPoints["owed"]) =>
    rows
      .map((r) => {
        const paid = t({ en: "Paid, no order", bn: "টাকা এসেছে, অর্ডার নেই" });
        return `${r.order === null ? paid : `#${r.order}`}: ${formatTaka(r.amount)}`;
      })
      .join(", ");
  const all: [Pair, string][] = points
    ? [
        [{ en: "Open returns", bn: "চলমান রিটার্ন" }, orders(points.open_returns)],
        [{ en: "Still to be paid", bn: "গ্রাহকের কাছে বকেয়া" }, amounts(points.unpaid)],
        [{ en: "Refund to check", bn: "রিফান্ড যাচাই করতে হবে" }, amounts(points.owed)],
        [
          { en: "Under warranty", bn: "ওয়ারেন্টি চলছে" },
          points.warranty
            .map((w) => `#${w.order}: ${w.title} (${shortDay(w.until, lang)})`)
            .join(", "),
        ],
      ]
    : [];
  const kept = (Object.keys(KEPT) as (keyof typeof KEPT)[])
    .filter((kind) => points?.kept[kind])
    .map((kind) => `${t(KEPT[kind])} (${points!.kept[kind]})`)
    .join(", ");
  const warnings = all.filter(([, text]) => text);
  const seen = !!points?.fingerprint && ticked === points.fingerprint;
  const staying = kept ? JSON.stringify(points?.kept) : null;
  const supportKnows = !!staying && told === staying;
  const blocked =
    !points ||
    points.open_orders.length > 0 ||
    (warnings.length > 0 && !seen) ||
    (!!staying && !supportKnows);

  const download = async () => {
    if (!customer) return;
    setBusy(true);
    try {
      const data = await apiGet<unknown>(`${path}/personal-data`);
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
      );
      const a = document.createElement("a");
      a.href = url;
      a.download = `customer-${customer.id}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error(t(errorText(err)));
    } finally {
      setBusy(false);
    }
  };

  const erase = async () => {
    const ok = await prompt({
      title: customer
        ? t({ en: "Erase this customer's personal data?", bn: "এই গ্রাহকের ব্যক্তিগত তথ্য মুছবেন?" })
        : t({
            en: "Erase the personal data of this order?",
            bn: "এই অর্ডার থেকে ব্যক্তিগত তথ্য মুছবেন?",
          }),
      description: [
        unconfirmed &&
          t({
            en: "This customer's email address is not confirmed, so no email will be sent. Tell them before you erase: their contact details are gone afterwards.",
            bn: "এই গ্রাহকের ইমেইল ঠিকানা নিশ্চিত করা হয়নি, তাই কোনো ইমেইল যাবে না। তথ্য মোছার আগেই গ্রাহককে নিজে জানিয়ে দিন: পরে তাঁর যোগাযোগের তথ্য আর থাকবে না।",
          }),
        !customer &&
          t({
            en: "Name, phone, email, addresses and notes are removed from this order, its deliveries and its returns. The order, its products and amounts stay. Other orders are not changed. This cannot be undone.",
            bn: "এই অর্ডার, এর ডেলিভারি ও রিটার্ন থেকে নাম, ফোন, ইমেইল, ঠিকানা ও নোট মুছে যাবে। অর্ডার, পণ্য ও টাকার হিসাব থাকবে। অন্য কোনো অর্ডার বদলাবে না। এটি আর ফেরানো যাবে না।",
          }),
        customer &&
          t({
            en: "Name, phone, email and addresses are removed from the account, orders, deliveries, reviews, questions, alerts and requests, and the customer can no longer sign in. Orders and amounts stay. This cannot be undone.",
            bn: "অ্যাকাউন্ট, অর্ডার, ডেলিভারি, রিভিউ, প্রশ্ন, অ্যালার্ট ও অনুরোধ থেকে নাম, ফোন, ইমেইল ও ঠিকানা মুছে যাবে, আর গ্রাহক আর লগইন করতে পারবেন না। অর্ডার ও টাকার হিসাব থাকবে। এটি আর ফেরানো যাবে না।",
          }),
        kept &&
          t({
            en: `But these stay, because another record or order has the same email or mobile: ${kept}.`,
            bn: `তবে এগুলো থেকে যাবে, কারণ অন্য একটি রেকর্ডে বা অর্ডারে একই ইমেইল বা মোবাইল আছে: ${kept}।`,
          }),
      ]
        .filter(Boolean)
        .join(" "),
      verificationText: "ERASE",
      confirmText: t({ en: "Erase", bn: "মুছুন" }),
      cancelText: t({ en: "Cancel", bn: "বাতিল" }),
    });
    if (!ok) return;
    setBusy(true);
    try {
      const res = await apiPost<{ done_email?: DoneEmail }>(`${path}/erase`, {
        confirm: "ERASE",
        ...(request ? { request_id: request.id } : {}),
        ...(seen ? { open_points_seen: ticked } : {}),
      });
      setDoneEmail(res.done_email ?? null);
      setTicked(null);
      setTold(null);
      toast.success(t({ en: "Personal data erased", bn: "ব্যক্তিগত তথ্য মুছে ফেলা হয়েছে" }));
      await queryClient.invalidateQueries();
    } catch (err) {
      toast.error(t(errorText(err)));
      // The request or an open point may have changed: show what is true now, also in the widget
      // around this card on an order's page.
      setTicked(null);
      setTold(null);
      await queryClient.invalidateQueries();
    } finally {
      setBusy(false);
    }
  };

  const close = async () => {
    if (!request) return;
    const ok = await prompt({
      title: t({ en: "Close this request without deleting?", bn: "কিছু না মুছে অনুরোধটি বন্ধ করবেন?" }),
      description: t({
        en: "Nothing is deleted. The customer is not emailed: tell them yourself. They can ask again.",
        bn: "কিছুই মোছা হবে না। গ্রাহককে কোনো ইমেইল যাবে না: নিজে জানিয়ে দিন। গ্রাহক আবার অনুরোধ করতে পারবেন।",
      }),
      confirmText: t({ en: "Close request", bn: "অনুরোধ বন্ধ করুন" }),
      cancelText: t({ en: "Cancel", bn: "বাতিল" }),
    });
    if (!ok) return;
    setBusy(true);
    try {
      await apiDelete(`/admin/demand/deletion-requests/${request.id}`);
      toast.success(t({ en: "Request closed", bn: "অনুরোধ বন্ধ হয়েছে" }));
    } catch (err) {
      toast.error(t(errorText(err)));
    } finally {
      await queryClient.invalidateQueries();
      setBusy(false);
    }
  };

  return (
    <Container className="divide-y p-0" data-testid="personal-data">
      <PageHeader
        title={{ en: "Personal data", bn: "ব্যক্তিগত তথ্য" }}
        help={{
          en: "For a customer's request to see or delete their data. Check first that the request comes from this customer's phone and email.",
          bn: "গ্রাহক নিজের তথ্য দেখতে বা মুছতে চাইলে। আগে নিশ্চিত হোন যে অনুরোধটি এই গ্রাহকের ফোন ও ইমেইল থেকেই এসেছে।",
        }}
        level="h2"
        langSwitch={false}
      />
      {doneEmail ? (
        <Text
          size="small"
          lang={lang}
          role="status"
          className={`px-6 py-4 ${doneEmail === "sent" ? "" : "text-ui-fg-error"}`}
        >
          {doneEmail === "sent"
            ? t({
                en: "We emailed the customer that their account is deleted.",
                bn: "অ্যাকাউন্ট মুছে ফেলার কথা গ্রাহককে ইমেইলে জানানো হয়েছে।",
              })
            : doneEmail === "failed"
              ? t({
                  en: "The email to the customer was not confirmed as sent. Tell them yourself.",
                  bn: "গ্রাহকের ইমেইলটি গেছে কি না নিশ্চিত নয়। নিজে জানিয়ে দিন।",
                })
              : doneEmail === "not_confirmed"
                ? t({
                    en: "The customer's email address was not confirmed, so no email was sent.",
                    bn: "গ্রাহকের ইমেইল ঠিকানা নিশ্চিত করা ছিল না, তাই কোনো ইমেইল পাঠানো হয়নি।",
                  })
                : t({
                    en: "The customer had no email address. Tell them yourself.",
                    bn: "গ্রাহকের কোনো ইমেইল ঠিকানা ছিল না। নিজে জানিয়ে দিন।",
                  })}
        </Text>
      ) : null}
      {note && !erased ? (
        <Text size="small" lang={lang} className="px-6 py-4">
          {t(note)}
        </Text>
      ) : null}
      {erased ? (
        <Text size="small" lang={lang} className="px-6 py-4 text-ui-fg-subtle">
          {t({
            en: "This customer's data was erased before. Erase the remaining data if the shop has since learned to erase more, or if the developer asks you to.",
            bn: "এই গ্রাহকের তথ্য আগেই মোছা হয়েছে। শপ এখন আগের চেয়ে বেশি জায়গা থেকে তথ্য মুছতে পারে, অথবা ডেভেলপার বললে, বাকি তথ্য মুছুন।",
          })}
        </Text>
      ) : null}
      {erased && points && !warnings.length && !points.open_orders.length && !kept ? null : (
        <div lang={lang} className="flex flex-col gap-3 px-6 py-4">
          {request ? (
            <div className="flex flex-wrap items-center gap-3">
              <Text size="small" weight="plus">
                {t({
                  en: `The customer asked to delete the account on ${shortDay(request.created_at, lang)}.`,
                  bn: `গ্রাহক ${shortDay(request.created_at, lang)} তারিখে অ্যাকাউন্ট মুছে ফেলার অনুরোধ করেছেন।`,
                })}
              </Text>
              <Button size="small" variant="secondary" disabled={busy} onClick={close}>
                {t({ en: "Close without deleting", bn: "না মুছে বন্ধ করুন" })}
              </Button>
            </div>
          ) : null}
          {q.isError ? (
            <Text size="small" className="text-ui-fg-error" role="alert">
              {t(errorText(q.error))}
            </Text>
          ) : !points ? (
            <Text size="small" className="text-ui-fg-subtle">
              {t({ en: "Loading…", bn: "লোড হচ্ছে…" })}
            </Text>
          ) : null}
          {points?.open_orders.length ? (
            <Text size="small" className="text-ui-fg-error">
              {t({
                en: `Finish or cancel these orders before you erase: ${orders(points.open_orders)}`,
                bn: `মোছার আগে এই অর্ডারগুলো শেষ করুন বা বাতিল করুন: ${orders(points.open_orders)}`,
              })}
            </Text>
          ) : null}
          {warnings.length ? (
            <>
              <dl className="flex flex-col gap-1">
                {warnings.map(([label, text]) => (
                  <div key={label.en} className="flex flex-wrap gap-x-2">
                    <dt className="txt-small-plus">{t(label)}:</dt>
                    <dd className="txt-small min-w-0 break-words text-ui-fg-subtle">{text}</dd>
                  </div>
                ))}
              </dl>
              <div className="flex items-start gap-2">
                <Checkbox
                  id="open-points-seen"
                  checked={seen}
                  onCheckedChange={(v) =>
                    setTicked(v === true ? (points?.fingerprint ?? null) : null)
                  }
                />
                <Label htmlFor="open-points-seen" size="small">
                  {t({
                    en: "I have read these points and want to erase anyway.",
                    bn: "আমি এগুলো দেখেছি, তবু তথ্য মুছতে চাই।",
                  })}
                </Label>
              </div>
            </>
          ) : points && !points.open_orders.length ? (
            <Text size="small" className="text-ui-fg-subtle">
              {t({
                en: "No open orders, returns, warranties or amounts.",
                bn: "কোনো চলমান অর্ডার, রিটার্ন, ওয়ারেন্টি বা বকেয়া নেই।",
              })}
            </Text>
          ) : null}
          {points?.other_records.length ? (
            <div className="txt-small text-ui-fg-subtle">
              {t({
                en: "Other records with the same email or mobile. They may be someone else's, such as a family member's. Only if you know for certain that one belongs to the same person, erase that one first, on its own page, and this one last, because this list is gone afterwards:",
                bn: "একই ইমেইল বা মোবাইলের অন্য রেকর্ড। এগুলো অন্য কারও হতে পারে, যেমন পরিবারের কোনো সদস্যের। শুধু যদি নিশ্চিত জানেন যে কোনোটি একই গ্রাহকের, তাহলে আগে তার নিজের পেজ থেকে সেটি মুছুন, আর এই পেজেরটি সবার শেষে, কারণ এরপর এই তালিকা আর দেখা যাবে না:",
              })}{" "}
              {points.other_records.map((r, i) => (
                <span key={r.id}>
                  {i ? ", " : ""}
                  {r.deleted && !r.order_id ? (
                    t({
                      en: `deleted record ${i + 1}, without an order (tell our support)`,
                      bn: `মুছে ফেলা রেকর্ড ${i + 1}, কোনো অর্ডার নেই (আমাদের সাপোর্টকে জানান)`,
                    })
                  ) : (
                    <Link
                      to={r.deleted ? `/orders/${r.order_id}` : `/customers/${r.id}`}
                      className="text-ui-fg-interactive-hover hover:underline"
                    >
                      {r.deleted
                        ? t({
                            en: `deleted record ${i + 1} (open an order)`,
                            bn: `মুছে ফেলা রেকর্ড ${i + 1} (অর্ডার খুলুন)`,
                          })
                        : r.has_account
                          ? t({ en: `account ${i + 1}`, bn: `অ্যাকাউন্ট ${i + 1}` })
                          : t({ en: `guest ${i + 1}`, bn: `গেস্ট ${i + 1}` })}
                    </Link>
                  )}
                </span>
              ))}
            </div>
          ) : null}
          {points?.other_orders?.length ? (
            <div className="txt-small text-ui-fg-subtle">
              {t({
                en: "Other orders with the same mobile. They stay as they are, and they may be someone else's, such as a family member's. Compare the name and city. Does one belong to this customer? Open it and erase it there too:",
                bn: "একই মোবাইলের অন্য অর্ডার। এগুলো যেমন আছে তেমনই থাকবে, আর এগুলো অন্য কারও হতে পারে, যেমন পরিবারের কোনো সদস্যের। নাম ও শহর মিলিয়ে দেখুন। কোনোটি এই গ্রাহকেরই? সেটি খুলে সেখান থেকেও তথ্য মুছুন:",
              })}
              <ul data-testid="other-orders">
                {points.other_orders.map((o) => (
                  <li key={o.id} className="break-words">
                    <Link
                      to={`/orders/${o.id}`}
                      className="text-ui-fg-interactive-hover hover:underline"
                    >
                      #{o.display_id}
                    </Link>{" "}
                    {[o.name, o.city].filter(Boolean).join(", ")}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {kept ? (
            <>
              <Text size="small">
                {t({
                  en: `These stay after the erase: ${kept}. Another record or order has the same email or mobile, and it may be someone else's, such as a family member's. Tell our support before you erase. Only if you know for certain that both records belong to the same person, erase the other one first: then these are deleted together with this one.`,
                  bn: `তথ্য মোছার পরেও এগুলো থেকে যাবে: ${kept}। অন্য একটি রেকর্ডে বা অর্ডারে একই ইমেইল বা মোবাইল আছে, আর সেটি অন্য কারও হতে পারে, যেমন পরিবারের কোনো সদস্যের। মোছার আগে আমাদের সাপোর্টকে জানান। শুধু যদি নিশ্চিত জানেন যে দুটি রেকর্ডই একই গ্রাহকের, তাহলে আগে অন্যটি মুছুন: তখন এই রেকর্ডের সাথে এগুলোও মুছে যাবে।`,
                })}
              </Text>
              <div className="flex items-start gap-2">
                <Checkbox
                  id="support-knows"
                  checked={supportKnows}
                  onCheckedChange={(v) => setTold(v === true ? staying : null)}
                />
                <Label htmlFor="support-knows" size="small">
                  {t({
                    en: "I have told support about the entries that stay, and support has saved the list.",
                    bn: "যেসব তথ্য থেকে যাবে, তা আমি সাপোর্টকে জানিয়েছি, আর সাপোর্ট তালিকাটি সেভ করেছে।",
                  })}
                </Label>
              </div>
            </>
          ) : null}
          {request && points && !points.can_email ? (
            <Text size="small" weight="plus">
              {t({
                en: "Note the customer's mobile number first: after the erase you cannot look it up, and you may have to tell them yourself.",
                bn: "আগে গ্রাহকের মোবাইল নম্বরটি লিখে রাখুন: মোছার পরে এটি আর দেখা যাবে না, আর গ্রাহককে আপনার নিজে জানাতে হতে পারে।",
              })}
            </Text>
          ) : null}
        </div>
      )}
      <div lang={lang} className="flex flex-wrap gap-2 px-6 py-4">
        {customer ? (
          <Button size="small" variant="secondary" disabled={busy} onClick={download}>
            {t({ en: "Export customer data (JSON)", bn: "গ্রাহকের তথ্য এক্সপোর্ট (JSON)" })}
          </Button>
        ) : null}
        <Button size="small" variant="danger" disabled={busy || blocked} onClick={erase}>
          {erased
            ? t({ en: "Erase remaining data", bn: "বাকি তথ্য মুছুন" })
            : customer
              ? t({ en: "Erase customer", bn: "গ্রাহকের তথ্য মুছুন" })
              : t({ en: "Erase this order's personal data", bn: "এই অর্ডারের ব্যক্তিগত তথ্য মুছুন" })}
        </Button>
      </div>
    </Container>
  );
}
