import { defineRouteConfig } from "@medusajs/admin-sdk";
import {
  Badge,
  Button,
  Checkbox,
  Container,
  Input,
  Label,
  Select,
  Table,
  Text,
  toast,
  usePrompt,
} from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { LateCash } from "../../components/late-cash";
import { Help, NoAccess, PageHeader } from "../../components/notices";
import { ScrollTable } from "../../components/scroll-table";
import {
  carrierKey,
  carriers,
  carrierText,
  certain,
  MAX_ORDERS,
  MAX_REASON,
  MIN_REASON,
  missingOf,
  NO_CUSTOMER_DETAILS,
  NOT_RECORDED,
  takaTyped,
  totalOf,
  type Certain,
  type CodCashResult,
  type CodCashRow,
  type PaidLessRow,
} from "../../lib/cod-cash";
import { shortDate } from "../../lib/dates";
import { useLang } from "../../lib/i18n";
import { formatTaka } from "../../lib/money";
import { usePermissions } from "../../lib/permissions";
import { apiGet, apiPost, errorText } from "../../lib/sdk";

const ALL = "all";
// 13 px links need 4.5:1 (#738), as on the order queue.
const LINK = "text-ui-fg-interactive-hover hover:underline";

const PAID_LESS = {
  en: "Customer paid less than was to be collected",
  bn: "যত টাকা নেওয়ার কথা ছিল, গ্রাহক তার চেয়ে কম দিয়েছেন",
};

/** The cash counted, against the total of the ticked orders; `difference` is not 0. */
function differenceText(difference: number) {
  const taka = formatTaka(Math.abs(difference));
  return difference > 0
    ? {
        en: `${taka} more than the ticked orders`,
        bn: `গুনে পাওয়া ক্যাশ টিক দেওয়া অর্ডারের মোটের চেয়ে ${taka} বেশি`,
      }
    : {
        en: `${taka} less than the ticked orders`,
        bn: `গুনে পাওয়া ক্যাশ টিক দেওয়া অর্ডারের মোটের চেয়ে ${taka} কম`,
      };
}

/**
 * Cash on Delivery money (#499): delivered orders whose cash is not recorded, by courier or
 * person. Staff tick the orders whose cash they hold and record them together.
 */
const CashOnDeliveryPage = () => {
  const { lang, t } = useLang();
  const prompt = usePrompt();
  const qc = useQueryClient();
  const { can, isLoading } = usePermissions();
  const [carrier, setCarrier] = useState(ALL);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [cash, setCash] = useState("");
  const [reason, setReason] = useState("");
  const [left, setLeft] = useState<CodCashResult[]>([]);
  const allowed = can("payments.mark_paid");
  const q = useQuery({
    queryKey: ["cod-cash"],
    queryFn: () => apiGet<{ orders: CodCashRow[]; paid_less: PaidLessRow[] }>("/admin/cod-cash"),
    enabled: allowed,
  });
  const receive = useMutation({
    mutationFn: ({
      rows,
      cash,
    }: {
      rows: Certain[];
      cash?: { in_hand: number; reason?: string };
    }) =>
      apiPost<{ results: CodCashResult[] }>("/admin/cod-cash", {
        orders: rows.map((r) => ({ order_id: r.order_id, amount: r.amount })),
        cash,
      }),
    onSuccess: ({ results }, { rows, cash }) => {
      const recorded = results.filter((r) => r.result === "recorded");
      setLeft(results.filter((r) => r.result !== "recorded"));
      if (!recorded.length) return;
      const total = formatTaka(totalOf(recorded));
      const off = cash ? cash.in_hand - totalOf(rows) : 0;
      const more = off ? differenceText(off) : null;
      toast.success(
        t({
          en: `Cash recorded: ${recorded.length} orders, ${total}${more ? `. The cash in hand was ${more.en}.` : ""}`,
          bn: `ক্যাশ রেকর্ড হয়েছে: ${recorded.length}টি অর্ডার, মোট ${total}${more ? `। ${more.bn}।` : ""}`,
        }),
      );
    },
    onError: (e) => toast.error(t(errorText(e))),
    // Also after an error: some orders may be recorded, and the list shows which are still open.
    onSettled: () => {
      setSelected(new Set());
      setCash("");
      setReason("");
      qc.invalidateQueries({ queryKey: ["cod-cash"] });
      qc.invalidateQueries({ queryKey: ["orders"] });
      qc.invalidateQueries({ queryKey: ["order-helper"] });
    },
  });

  if (isLoading) return null;
  if (!allowed) return <NoAccess />;

  const all = q.data?.orders ?? [];
  const less = q.data?.paid_less ?? [];
  const options = carriers(all);
  // The chosen courier's last order may just have been recorded: then show everything again.
  const active = options.some((o) => o.key === carrier) ? carrier : ALL;
  const rows = all.filter((r) => active === ALL || carrierKey(r) === active);
  const open = rows.filter(certain);
  const chosen = open.filter((r) => selected.has(r.order_id));
  const total = totalOf(chosen);
  const inHand = takaTyped(cash);
  const badCash = cash.trim() !== "" && inHand === null;
  const difference = inHand === null ? 0 : inHand - total;
  const differs = difference !== 0 && chosen.length > 0;
  const noReason = differs && reason.trim().length < MIN_REASON;
  const toggle = (id: string, on: boolean) => {
    const next = new Set(selected);
    if (on) next.add(id);
    else next.delete(id);
    setSelected(next);
  };

  async function confirm() {
    const off = difference ? differenceText(difference) : null;
    const ok = await prompt({
      variant: "confirmation",
      title: t({
        en: `Cash received: ${formatTaka(total)} for ${chosen.length} orders?`,
        bn: `${chosen.length}টি অর্ডারের ${formatTaka(total)} ক্যাশ পেয়েছেন?`,
      }),
      description: t({
        en: `${off ? `The cash in hand is ${off.en}. Each ticked order is still recorded in full, and the difference and your reason are saved in the activity log. ` : ""}Confirm only when the shop has the money. This marks the orders as paid and cannot be undone here.`,
        bn: `${off ? `${off.bn}। কনফার্ম করলেও টিক দেওয়া প্রতিটি অর্ডারের পুরো টাকাই রেকর্ড হবে। পার্থক্য ও আপনার লেখা কারণ অ্যাক্টিভিটি লগে থাকবে। ` : ""}টাকা দোকানে পৌঁছালে তবেই কনফার্ম করুন। টিক দেওয়া অর্ডারগুলো পেইড বলে মার্ক হবে, এখান থেকে আর বদলানো যাবে না।`,
      }),
      confirmText: t({ en: "Cash received", bn: "ক্যাশ পেয়েছি" }),
      cancelText: t({ en: "Cancel", bn: "বাতিল" }),
    });
    if (!ok) return;
    receive.mutate({
      rows: chosen,
      ...(inHand !== null && {
        cash: { in_hand: inHand, ...(difference && { reason: reason.trim() }) },
      }),
    });
  }

  return (
    <div lang={lang} className="flex flex-col gap-y-3">
      <Container className="divide-y p-0">
        <PageHeader
          title={{ en: "Cash on delivery", bn: "ক্যাশ অন ডেলিভারি" }}
          help={{
            en: "Delivered orders whose cash is not recorded yet, oldest first. Tick the orders whose cash the shop has received.",
            bn: "ডেলিভারি হয়েছে কিন্তু ক্যাশ এখনো রেকর্ড হয়নি এমন অর্ডার, পুরোনোগুলো আগে। যেসব অর্ডারের টাকা দোকানে পৌঁছেছে, শুধু সেগুলোতেই টিক দিন।",
          }}
        />
        <div className="flex flex-wrap items-end gap-3 px-6 py-4">
          <div className="flex flex-col gap-y-1">
            <Label size="xsmall">{t({ en: "Courier or person", bn: "কুরিয়ার বা ব্যক্তি" })}</Label>
            <Select
              size="small"
              value={active}
              onValueChange={(v) => {
                setCarrier(v);
                setSelected(new Set());
              }}
            >
              <Select.Trigger
                className="w-56"
                aria-label={t({ en: "Courier or person", bn: "কুরিয়ার বা ব্যক্তি" })}
              >
                <Select.Value />
              </Select.Trigger>
              <Select.Content>
                <Select.Item value={ALL}>{t({ en: "Everyone", bn: "সবাই" })}</Select.Item>
                {options.map((o) => (
                  <Select.Item key={o.key} value={o.key}>
                    {`${t(o.label)} (${o.count})`}
                  </Select.Item>
                ))}
              </Select.Content>
            </Select>
          </div>
          <div className="flex flex-col gap-y-1">
            <Label size="xsmall" htmlFor="cod-cash-in-hand">
              {t({ en: "Cash in hand (৳)", bn: "গুনে পাওয়া ক্যাশ (৳)" })}
            </Label>
            <Input
              id="cod-cash-in-hand"
              size="small"
              className="w-40"
              inputMode="numeric"
              autoComplete="off"
              aria-invalid={badCash}
              value={cash}
              onChange={(e) => setCash(e.target.value)}
            />
          </div>
          {differs && (
            <div className="flex w-64 flex-col gap-y-1">
              <Label size="xsmall" htmlFor="cod-cash-reason">
                {t({ en: "Why does it differ?", bn: "কেন মিলছে না?" })}
              </Label>
              <Input
                id="cod-cash-reason"
                size="small"
                autoComplete="off"
                maxLength={MAX_REASON}
                placeholder={t({
                  en: "e.g. the courier's charge",
                  bn: "যেমন: কুরিয়ারের চার্জ",
                })}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
              <Help {...NO_CUSTOMER_DETAILS} />
            </div>
          )}
          <Button
            size="small"
            disabled={!chosen.length || chosen.length > MAX_ORDERS || badCash || noReason}
            isLoading={receive.isPending}
            onClick={confirm}
          >
            {t({ en: "Cash received", bn: "ক্যাশ পেয়েছি" })}
          </Button>
          <div role="status" className="flex w-full flex-col gap-y-1">
            <Text size="small" weight="plus">
              {t({
                en: `${chosen.length} selected, total ${formatTaka(total)}`,
                bn: `${chosen.length}টি বাছাই করা হয়েছে, মোট ${formatTaka(total)}`,
              })}
            </Text>
            {badCash && (
              <Text size="small" className="text-ui-fg-error">
                {t({ en: "Write the cash in whole taka.", bn: "ক্যাশ পূর্ণ টাকায় লিখুন, যেমন 12500।" })}
              </Text>
            )}
            {inHand !== null && chosen.length > 0 && (
              <Text size="small" className={difference ? "text-ui-fg-error" : undefined}>
                {t(
                  difference
                    ? differenceText(difference)
                    : { en: "The cash matches the total.", bn: "ক্যাশ মোটের সাথে মিলেছে।" },
                )}
              </Text>
            )}
            {differs && (
              <Help
                {...(difference < 0
                  ? {
                      en: "Count again and compare the ticked orders. Confirm only if the difference is exactly the courier's charge on its statement, and write that as the reason.",
                      bn: "আবার গুনুন এবং টিক দেওয়া অর্ডারগুলো মিলিয়ে দেখুন। পার্থক্যটি কুরিয়ারের স্টেটমেন্টে লেখা চার্জের ঠিক সমান হলে তবেই কারণ হিসেবে সেটি লিখে কনফার্ম করুন।",
                    }
                  : {
                      en: "Count again and compare the ticked orders. Do not confirm until you know why it differs.",
                      bn: "আবার গুনুন এবং টিক দেওয়া অর্ডারগুলো মিলিয়ে দেখুন। কেন মিলছে না তা না জেনে কনফার্ম করবেন না।",
                    })}
              />
            )}
            {chosen.length > MAX_ORDERS && (
              <Help
                en={`At most ${MAX_ORDERS} orders at once.`}
                bn={`একবারে সর্বোচ্চ ${MAX_ORDERS}টি অর্ডার।`}
              />
            )}
          </div>
        </div>
        {q.isError ? (
          <Text className="text-ui-fg-error px-6 py-4">{t(errorText(q.error))}</Text>
        ) : (
          <ScrollTable label={{ en: "Cash to record", bn: "যে ক্যাশ রেকর্ড করা বাকি" }}>
            <Table.Header>
              <Table.Row>
                <Table.HeaderCell className="w-10">
                  <Checkbox
                    aria-label={t({ en: "Select all", bn: "সব বাছাই করুন" })}
                    disabled={!open.length}
                    checked={open.length > 0 && chosen.length === open.length}
                    onCheckedChange={(c) =>
                      setSelected(new Set(c === true ? open.map((r) => r.order_id) : []))
                    }
                  />
                </Table.HeaderCell>
                <Table.HeaderCell>{t({ en: "Order", bn: "অর্ডার" })}</Table.HeaderCell>
                <Table.HeaderCell>{t({ en: "Delivered", bn: "ডেলিভারি হয়েছে" })}</Table.HeaderCell>
                <Table.HeaderCell>
                  {t({ en: "Courier or person", bn: "কুরিয়ার বা ব্যক্তি" })}
                </Table.HeaderCell>
                <Table.HeaderCell>
                  {t({ en: "Tracking number", bn: "ট্র্যাকিং নম্বর" })}
                </Table.HeaderCell>
                <Table.HeaderCell>{t({ en: "Cash", bn: "ক্যাশ" })}</Table.HeaderCell>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {rows.map((r) => (
                <Table.Row key={r.order_id}>
                  <Table.Cell>
                    <Checkbox
                      aria-label={t({
                        en: `Select order ${r.display_id}`,
                        bn: `অর্ডার ${r.display_id} বাছাই করুন`,
                      })}
                      disabled={!certain(r)}
                      checked={certain(r) && selected.has(r.order_id)}
                      onCheckedChange={(c) => toggle(r.order_id, c === true)}
                    />
                  </Table.Cell>
                  <Table.Cell>
                    <Link to={`/orders/${r.order_id}`} className={LINK}>
                      #{r.display_id}
                    </Link>
                    {r.parcels > 1 && (
                      <Text size="xsmall" className="text-ui-fg-subtle">
                        {t({ en: `${r.parcels} parcels`, bn: `${r.parcels}টি পার্সেল` })}
                      </Text>
                    )}
                  </Table.Cell>
                  <Table.Cell>{shortDate(r.delivered_at, lang)}</Table.Cell>
                  <Table.Cell>{t(carrierText(r))}</Table.Cell>
                  <Table.Cell>{r.tracking_number ?? "—"}</Table.Cell>
                  <Table.Cell>
                    {certain(r) ? (
                      formatTaka(r.amount)
                    ) : (
                      <Badge size="2xsmall" color="orange">
                        {t({ en: "Check", bn: "নিশ্চিত নয়" })}
                      </Badge>
                    )}
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </ScrollTable>
        )}
        {q.data && rows.length === 0 && (
          <div className="px-6 py-4">
            <Help
              en="No delivered order is waiting for its cash."
              bn="ক্যাশ রেকর্ড করা বাকি এমন কোনো ডেলিভারি হওয়া অর্ডার নেই।"
            />
          </div>
        )}
        {rows.length > open.length && (
          <div className="px-6 py-4">
            <Help
              en="Check: our records do not say how much cash was collected, for example after the order was edited, so the order cannot be ticked here. Ask the courier or the person who delivered it how much was collected, then record the payment on the order's page. Does the order's page say that the money comes with a parcel still to come? Then do not record the first parcel's cash again."
              bn="নিশ্চিত নয়: কত ক্যাশ নেওয়া হয়েছে তা আমাদের রেকর্ড থেকে বোঝা যাচ্ছে না, যেমন অর্ডার এডিট করার পরে। তাই এখানে টিক দেওয়া যায় না। কত টাকা নেওয়া হয়েছে তা কুরিয়ার বা যিনি ডেলিভারি দিয়েছেন তাঁর কাছ থেকে জেনে নিন, তারপর অর্ডারের পেজে পেমেন্ট রেকর্ড করুন। অর্ডারের পেজে লেখা আছে যে টাকাটি পরের একটি পার্সেলের সাথে নেওয়ার কথা? তাহলে আগের পার্সেলের ক্যাশ আবার রেকর্ড করবেন না।"
            />
          </div>
        )}
      </Container>

      {left.length > 0 && (
        <Container className="flex flex-col gap-y-2 px-6 py-4" role="alert">
          <Text weight="plus">
            {t({
              en: `${left.length} orders were not recorded:`,
              bn: `${left.length}টি অর্ডারের ক্যাশ রেকর্ড হয়নি:`,
            })}
          </Text>
          {left.map((r) => (
            <Text size="small" key={r.order_id}>
              <Link to={`/orders/${r.order_id}`} className={LINK}>
                {r.display_id === null ? t({ en: "Order", bn: "অর্ডার" }) : `#${r.display_id}`}
              </Link>{" "}
              {r.result !== "recorded" && t(NOT_RECORDED[r.result])}
            </Text>
          ))}
        </Container>
      )}

      {less.length > 0 && (
        <Container className="divide-y p-0">
          <div className="flex flex-col gap-y-1 px-6 py-4">
            <Text weight="plus">{t(PAID_LESS)}</Text>
            <Help
              en="Compare these orders with the courier's statement. Staff recorded that the customer paid nothing or only a part; the latest are first. If the statement shows more money for one of them than this list, tell the Owner. Did the shop get more of the money only after this was recorded? Then press “Record later money”."
              bn="এই অর্ডারগুলো কুরিয়ারের স্টেটমেন্টের সাথে মিলিয়ে দেখুন। স্টাফ রেকর্ড করেছেন যে এগুলোতে গ্রাহক কোনো টাকা দেননি বা কম দিয়েছেন; সবশেষে রেকর্ড করা অর্ডার আগে। কোনো অর্ডারে স্টেটমেন্টের টাকা এই তালিকার চেয়ে বেশি হলে মালিককে বলুন। এটি রেকর্ড করার পরে দোকানে আরও টাকা এসেছে? তাহলে “পরে আসা টাকা রেকর্ড করুন” চাপুন।"
            />
          </div>
          <ScrollTable label={PAID_LESS}>
            <Table.Header>
              <Table.Row>
                <Table.HeaderCell>{t({ en: "Order", bn: "অর্ডার" })}</Table.HeaderCell>
                <Table.HeaderCell>{t({ en: "Delivered", bn: "ডেলিভারি হয়েছে" })}</Table.HeaderCell>
                <Table.HeaderCell>
                  {t({ en: "Courier or person", bn: "কুরিয়ার বা ব্যক্তি" })}
                </Table.HeaderCell>
                <Table.HeaderCell>
                  {t({ en: "Tracking number", bn: "ট্র্যাকিং নম্বর" })}
                </Table.HeaderCell>
                <Table.HeaderCell>
                  {t({ en: "Was to be collected", bn: "নেওয়ার কথা ছিল" })}
                </Table.HeaderCell>
                <Table.HeaderCell>
                  {t({ en: "Customer paid", bn: "গ্রাহক দিয়েছেন" })}
                </Table.HeaderCell>
                <Table.HeaderCell>{t({ en: "Came in later", bn: "পরে এসেছে" })}</Table.HeaderCell>
                <Table.HeaderCell>{t({ en: "Recorded by", bn: "রেকর্ড করেছেন" })}</Table.HeaderCell>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {less.map((r) => (
                <Table.Row key={`${r.order_id} ${r.recorded_at}`}>
                  <Table.Cell>
                    <Link to={`/orders/${r.order_id}`} className={LINK}>
                      #{r.display_id}
                    </Link>
                  </Table.Cell>
                  <Table.Cell>{shortDate(r.delivered_at, lang)}</Table.Cell>
                  <Table.Cell>{t(carrierText(r))}</Table.Cell>
                  <Table.Cell>{r.tracking_number ?? "—"}</Table.Cell>
                  <Table.Cell>{formatTaka(r.to_collect)}</Table.Cell>
                  <Table.Cell>
                    {formatTaka(r.paid)}
                    {r.given_up && (
                      <div className="max-w-64 whitespace-normal break-words pb-2">
                        {t({
                          en: `Given up: ${formatTaka(r.given_up.amount)}.`,
                          bn: `ছেড়ে দেওয়া হয়েছে: ${formatTaka(r.given_up.amount)}।`,
                        })}
                        {r.given_up.note && (
                          <>
                            {t({ en: " Note: ", bn: " নোট: " })}
                            {r.given_up.note}
                          </>
                        )}
                      </div>
                    )}
                  </Table.Cell>
                  <Table.Cell>
                    <div className="flex items-center gap-2 py-1">
                      {r.late > 0 && formatTaka(r.late)}
                      {missingOf(r) > 0 && <LateCash row={r} />}
                    </div>
                    {r.overpaid && (
                      <div className="min-w-48 max-w-64 whitespace-normal break-words pb-2">
                        {t({
                          en: "The customer has now paid more than the order costs. The Owner decides what to do with the extra money.",
                          bn: "গ্রাহক এখন অর্ডারের দামের চেয়ে বেশি টাকা দিয়েছেন। বাড়তি টাকার কী হবে, তা মালিক ঠিক করবেন।",
                        })}
                      </div>
                    )}
                  </Table.Cell>
                  <Table.Cell>
                    {`${r.recorded_by ?? "—"} · ${shortDate(r.recorded_at, lang)}`}
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </ScrollTable>
        </Container>
      )}
    </div>
  );
};

export const config = defineRouteConfig({ label: "Cash on delivery", nested: "/orders" });

export default CashOnDeliveryPage;
