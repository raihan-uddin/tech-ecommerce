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
import { Help, NoAccess, PageHeader } from "../../components/notices";
import { shortDate, shortDay } from "../../lib/dates";
import { useLang, type Text as Pair } from "../../lib/i18n";
import { invoicesUrl, MAX_INVOICES } from "../../lib/invoice";
import { formatTaka } from "../../lib/money";
import {
  COD_CALL_FILTER,
  dateBounds,
  DELIVERY,
  exportUrl,
  itemsLine,
  labelRows,
  NO_COURIER,
  NO_FILTERS,
  packable,
  pagerCount,
  partlySentText,
  PAYMENT,
  QUEUE_TABS,
  RANGE_DAYS,
  ROW_CAP,
  STATUS,
  toSendText,
  type QueueDelivery,
  type QueueFilters,
  type QueuePayment,
  type QueueResponse,
  type QueueRow,
} from "../../lib/order-queue";
import { COD_OUTCOMES, courierText } from "../../lib/orders";
import { useReachablePage } from "../../lib/paging";
import { usePermissions } from "../../lib/permissions";
import { apiGet, apiPost, errorMessage, errorText, isConflict } from "../../lib/sdk";
import { FilterTabs } from "../../components/filter-tabs";
import { PrintLabels } from "../../components/print-labels";
import { ScrollTable } from "../../components/scroll-table";
import { UnsettledPayments } from "../../components/unsettled-payments";

const PAGE = 50;
const ALL = "all";
// 13 px links need 4.5:1 (#738): this token is 5.2:1 on white.
const LINK = "text-ui-fg-interactive-hover hover:underline";

/** A server day (YYYY-MM-DD, Dhaka) as "4 Dec 2026" / "4 ডিসেম্বর 2026". */
const dayText = (day: string, lang: "en" | "bn") => shortDay(`${day}T00:00:00+06:00`, lang);

function FilterSelect({
  label,
  all,
  value,
  options,
  onChange,
}: {
  label: Pair;
  all: Pair;
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
}) {
  const { t } = useLang();
  return (
    <div className="flex flex-col gap-y-1">
      <Label>{t(label)}</Label>
      <Select size="small" value={value || ALL} onValueChange={(v) => onChange(v === ALL ? "" : v)}>
        <Select.Trigger className="w-44" aria-label={t(label)}>
          <Select.Value />
        </Select.Trigger>
        <Select.Content>
          <Select.Item value={ALL}>{t(all)}</Select.Item>
          {options.map((o) => (
            <Select.Item key={o.value} value={o.value}>
              {o.label}
            </Select.Item>
          ))}
        </Select.Content>
      </Select>
    </div>
  );
}

function Filters({
  f,
  set,
  districts,
  couriers,
  limited,
}: {
  f: QueueFilters;
  set: (patch: Partial<QueueFilters>) => void;
  districts: string[];
  couriers: string[];
  limited: boolean;
}) {
  const { lang, t } = useLang();
  const bounds = dateBounds(f, limited);
  return (
    <div lang={lang} className="flex flex-wrap items-end gap-3 px-6 py-3">
      <FilterSelect
        label={{ en: "Payment method", bn: "পেমেন্ট পদ্ধতি" }}
        all={{ en: "All payments", bn: "সব পেমেন্ট" }}
        value={f.payment}
        options={(["cod", "showroom"] as QueuePayment[]).map((p) => ({
          value: p,
          label: t(PAYMENT[p]),
        }))}
        onChange={(payment) => set({ payment })}
      />
      <FilterSelect
        label={{ en: "COD call", bn: "ক্যাশ অন ডেলিভারি কল" }}
        all={{ en: "Any result", bn: "যেকোনো ফলাফল" }}
        value={f.cod_call}
        options={COD_CALL_FILTER.map((c) => ({ value: c.value, label: t(c.label) }))}
        onChange={(cod_call) => set({ cod_call })}
      />
      <FilterSelect
        label={{ en: "Delivery", bn: "ডেলিভারি" }}
        all={{ en: "Delivery and pickup", bn: "ডেলিভারি ও পিকআপ" }}
        value={f.delivery}
        options={(["inside_dhaka", "outside_dhaka", "pickup"] as QueueDelivery[]).map((d) => ({
          value: d,
          label: t(DELIVERY[d]),
        }))}
        onChange={(delivery) => set({ delivery })}
      />
      <FilterSelect
        label={{ en: "District", bn: "জেলা" }}
        all={{ en: "All districts", bn: "সব জেলা" }}
        value={f.district}
        options={districts.map((d) => ({ value: d, label: d }))}
        onChange={(district) => set({ district })}
      />
      <FilterSelect
        label={{ en: "Courier", bn: "কুরিয়ার" }}
        all={{ en: "All couriers", bn: "সব কুরিয়ার" }}
        value={f.courier}
        options={[
          { value: NO_COURIER, label: t({ en: "No courier yet", bn: "এখনো কুরিয়ার নেই" }) },
          ...couriers.map((c) => ({ value: c, label: t(courierText(c)) })),
        ]}
        onChange={(courier) => set({ courier })}
      />
      <div className="flex flex-col gap-y-1">
        <Label htmlFor="q-from">{t({ en: "From", bn: "থেকে" })}</Label>
        <Input
          id="q-from"
          size="small"
          type="date"
          value={f.from}
          min={bounds.fromMin}
          max={bounds.fromMax}
          onChange={(e) => set({ from: e.target.value })}
        />
      </div>
      <div className="flex flex-col gap-y-1">
        <Label htmlFor="q-to">{t({ en: "To", bn: "পর্যন্ত" })}</Label>
        <Input
          id="q-to"
          size="small"
          type="date"
          value={f.to}
          min={bounds.toMin}
          max={bounds.toMax}
          onChange={(e) => set({ to: e.target.value })}
        />
      </div>
    </div>
  );
}

function PaymentCell({ row }: { row: QueueRow }) {
  const { t } = useLang();
  return (
    <div className="flex flex-col items-start gap-y-1">
      <Text size="small">
        {t(PAYMENT[row.payment])}
        {row.paid && !row.paid_too_much && (
          <span className="text-ui-tag-green-text">
            {" ✓ "}
            {t({ en: "paid", bn: "পেইড" })}
          </span>
        )}
      </Text>
      {row.paid_too_much > 0 && (
        <Badge size="2xsmall" color="orange">
          {t({
            en: `Paid ${formatTaka(row.paid_too_much)} too much`,
            bn: `গ্রাহক ${formatTaka(row.paid_too_much)} বেশি দিয়েছেন`,
          })}
        </Badge>
      )}
      {row.payment === "cod" && (row.status === "new" || row.status === "paid") && (
        <Badge size="2xsmall" color={row.cod_call ? COD_OUTCOMES[row.cod_call].color : "orange"}>
          {t(
            row.cod_call
              ? COD_OUTCOMES[row.cod_call].label
              : { en: "Not called yet", bn: "এখনো কল করা হয়নি" },
          )}
        </Badge>
      )}
    </div>
  );
}

/**
 * Order queue (#342): the day's orders by status, with the filters a Bangladeshi shop works by
 * and bulk actions. Filtering, counting and the CSV are the server's; "Mark packed" calls the
 * core fulfilment route per order, so each is checked and audited like a single one.
 */
const OrderQueuePage = () => {
  const { lang, t } = useLang();
  const { can, isLoading } = usePermissions();
  const prompt = usePrompt();
  const qc = useQueryClient();
  const [f, setF] = useState<QueueFilters>(NO_FILTERS);
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const set = (patch: Partial<QueueFilters>) => {
    setF({ ...f, ...patch });
    setOffset(0);
    setSelected(new Set());
  };
  const allowed = can("orders.view");
  // Without the export key the server gives 31 days and 200 rows at a time (query.ts).
  const limited = !can("customers.export");
  const q = useQuery({
    queryKey: ["order-queue", f, offset],
    queryFn: () => apiGet<QueueResponse>("/admin/order-queue", { ...f, limit: PAGE, offset }),
    enabled: allowed,
    placeholderData: (previous) => previous,
  });
  const count = q.data?.count ?? 0;
  const reachable = pagerCount(count, limited);
  useReachablePage(offset, q.data && reachable, PAGE, setOffset);
  const pack = useMutation({
    // One core call per order (orders.fulfil); a failure does not stop the rest.
    mutationFn: async (rows: QueueRow[]) => {
      let failed = 0;
      // The server's own refusals (409) say what to do first; the others only read well there.
      const reasons = new Map<string, string[]>();
      for (const row of rows) {
        // The header names the queue: the server refuses an order refunded since the list loaded.
        await apiPost(
          `/admin/orders/${row.id}/fulfillments`,
          { items: row.to_pack },
          { "x-order-queue": "pack" },
        ).catch((err: unknown) => {
          failed++;
          if (!isConflict(err)) return;
          const why = errorMessage(err);
          reasons.set(why, [...(reasons.get(why) ?? []), `#${row.display_id}`]);
        });
      }
      return { packed: rows.length - failed, failed, reasons };
    },
    onSuccess: ({ packed, failed, reasons }) => {
      if (packed) {
        toast.success(
          t({
            en: `${packed} marked as packed`,
            bn: `${packed}টি অর্ডার প্যাক হয়েছে বলে মার্ক হয়েছে`,
          }),
        );
      }
      if (failed) {
        toast.error(
          t({
            en: `${failed} could not be packed. Open those orders to see why.`,
            bn: `${failed}টি অর্ডার প্যাক করা যায়নি। কারণ দেখতে অর্ডারগুলো খুলুন।`,
          }),
          {
            description: [...reasons]
              .map(([why, orders]) => `${orders.join(", ")}: ${why}`)
              .join("\n"),
          },
        );
      }
      setSelected(new Set());
      qc.invalidateQueries({ queryKey: ["order-queue"] });
      qc.invalidateQueries({ queryKey: ["orders"] });
    },
  });

  if (isLoading) return null;
  if (!allowed) return <NoAccess />;

  const rows = q.data?.orders ?? [];
  const chosen = rows.filter((r) => selected.has(r.id));
  const { toPack, short } = packable(rows, selected);
  const allChecked = rows.length > 0 && chosen.length === rows.length;
  const toggle = (id: string, on: boolean) => {
    const next = new Set(selected);
    if (on) next.add(id);
    else next.delete(id);
    setSelected(next);
  };
  const invoices = invoicesUrl(
    chosen.map((r) => r.id),
    lang,
  );

  const numbers = short.map((r) => `#${r.display_id}`).join(", ");
  const leftOut = {
    en: `Left out, because products are missing: ${numbers}. When the products are here, open each order to pack it.`,
    bn: `পণ্য কম থাকায় বাদ রাখা হয়েছে: ${numbers}। পণ্য হাতে এলে প্রতিটি অর্ডার খুলে প্যাক করুন।`,
  };
  async function confirmPack() {
    const partly = partlySentText(toPack);
    const ok = await prompt({
      variant: "confirmation",
      title: t({
        en: `Mark ${toPack.length} orders as packed?`,
        bn: `${toPack.length}টি অর্ডার প্যাক হয়েছে বলে মার্ক করবেন?`,
      }),
      description: [
        t({
          en: "Do this only when the products are packed. Each order then waits for its courier booking or pickup.",
          bn: "পণ্য প্যাক করা হলে তবেই করুন। এরপর প্রতিটি অর্ডার কুরিয়ার বুকিং বা পিকআপের অপেক্ষায় থাকবে।",
        }),
        partly && t(partly),
        short.length ? t(leftOut) : "",
      ]
        .filter(Boolean)
        .join(" "),
      confirmText: t({ en: "Mark packed", bn: "প্যাক হয়েছে" }),
      cancelText: t({ en: "Cancel", bn: "বাতিল" }),
    });
    if (ok) pack.mutate(toPack);
  }

  return (
    <Container className="divide-y p-0">
      <PageHeader
        title={{ en: "Order queue", bn: "অর্ডারের তালিকা" }}
        help={{
          en: "Orders by status, newest first. Tick orders to pack them or print their invoices together.",
          bn: "স্ট্যাটাস অনুযায়ী অর্ডার, নতুনগুলো আগে। একসাথে প্যাক বা ইনভয়েস প্রিন্ট করতে অর্ডারে টিক দিন।",
        }}
        actions={
          can("customers.export") && (
            <Button size="small" variant="secondary" asChild>
              <a href={exportUrl(f)} lang={lang}>
                {t({ en: "Export CSV", bn: "CSV ডাউনলোড করুন" })}
              </a>
            </Button>
          )
        }
      />
      <FilterTabs
        value={f.tab}
        onValueChange={(tab) => set({ tab })}
        tabs={QUEUE_TABS.map(({ tab, label }) => ({
          value: tab,
          label: (
            <>
              {t(label)} ({q.data?.counts[tab] ?? "…"})
            </>
          ),
        }))}
        lang={lang}
      >
        <Filters
          f={f}
          set={set}
          districts={q.data?.districts ?? []}
          couriers={q.data?.couriers ?? []}
          limited={limited}
        />
        {limited && q.data?.from && q.data.to && (
          <div className="px-6 py-3">
            <Help
              en={`Showing ${dayText(q.data.from, "en")} – ${dayText(q.data.to, "en")} (limited to ${RANGE_DAYS} days for your role).`}
              bn={`${dayText(q.data.from, "bn")} – ${dayText(q.data.to, "bn")} তারিখের অর্ডার দেখানো হচ্ছে (আপনার রোলে সর্বোচ্চ ${RANGE_DAYS} দিন)।`}
            />
          </div>
        )}
        {q.data?.capped && (
          <div className="px-6 py-3">
            <Help
              en="This date range has more orders than the list reads at once. Choose a shorter range to see them all."
              bn="এই তারিখের মধ্যে তালিকায় একবারে যত আনা যায় তার চেয়ে বেশি অর্ডার আছে। সব দেখতে তারিখের সীমা ছোট করুন।"
            />
          </div>
        )}
        <div lang={lang} className="flex flex-wrap items-center gap-2 px-6 py-3">
          <Text size="small" className="text-ui-fg-subtle">
            {t({ en: `${chosen.length} selected`, bn: `${chosen.length}টি বাছাই করা হয়েছে` })}
          </Text>
          {can("orders.fulfil") && (
            <Button
              size="small"
              variant="secondary"
              disabled={!toPack.length}
              isLoading={pack.isPending}
              onClick={confirmPack}
            >
              {t({ en: "Mark packed", bn: "প্যাক হয়েছে বলে মার্ক করুন" })}
            </Button>
          )}
          {can("orders.fulfil") && short.length > 0 && !toPack.length && <Help {...leftOut} />}
          {invoices ? (
            <Button size="small" variant="secondary" asChild>
              <a href={invoices} target="_blank" rel="noreferrer">
                {t({ en: "Print invoices", bn: "ইনভয়েস প্রিন্ট করুন" })}
              </a>
            </Button>
          ) : (
            <Button size="small" variant="secondary" disabled>
              {t({ en: "Print invoices", bn: "ইনভয়েস প্রিন্ট করুন" })}
            </Button>
          )}
          {chosen.length > MAX_INVOICES && (
            <Help
              en={`Up to ${MAX_INVOICES} invoices print at once.`}
              bn={`একবারে সর্বোচ্চ ${MAX_INVOICES}টি ইনভয়েস প্রিন্ট করা যায়।`}
            />
          )}
          <PrintLabels rows={labelRows(chosen)} />
        </div>
        {q.isError ? (
          <Text className="text-ui-fg-error px-6 py-4">{t(errorText(q.error))}</Text>
        ) : (
          <ScrollTable label={{ en: "Order queue", bn: "অর্ডারের তালিকা" }}>
            <Table.Header>
              <Table.Row>
                <Table.HeaderCell className="w-10">
                  <Checkbox
                    aria-label={t({ en: "Select all on this page", bn: "এই পেজের সব বাছাই করুন" })}
                    checked={allChecked}
                    onCheckedChange={(c) =>
                      setSelected(new Set(c === true ? rows.map((r) => r.id) : []))
                    }
                  />
                </Table.HeaderCell>
                <Table.HeaderCell>{t({ en: "Order", bn: "অর্ডার" })}</Table.HeaderCell>
                <Table.HeaderCell>{t({ en: "Date", bn: "তারিখ" })}</Table.HeaderCell>
                <Table.HeaderCell>
                  {t({ en: "Customer · area", bn: "গ্রাহক · এলাকা" })}
                </Table.HeaderCell>
                <Table.HeaderCell>{t({ en: "Items", bn: "পণ্য" })}</Table.HeaderCell>
                <Table.HeaderCell>{t({ en: "Total", bn: "মোট" })}</Table.HeaderCell>
                <Table.HeaderCell>{t({ en: "Payment", bn: "পেমেন্ট" })}</Table.HeaderCell>
                <Table.HeaderCell>{t({ en: "Courier", bn: "কুরিয়ার" })}</Table.HeaderCell>
                <Table.HeaderCell>{t({ en: "Status", bn: "স্ট্যাটাস" })}</Table.HeaderCell>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {rows.map((r) => (
                <Table.Row key={r.id}>
                  <Table.Cell>
                    <Checkbox
                      aria-label={t({
                        en: `Select order ${r.display_id}`,
                        bn: `অর্ডার ${r.display_id} বাছাই করুন`,
                      })}
                      checked={selected.has(r.id)}
                      onCheckedChange={(c) => toggle(r.id, c === true)}
                    />
                  </Table.Cell>
                  <Table.Cell>
                    <Link to={`/orders/${r.id}`} className={LINK}>
                      #{r.display_id}
                    </Link>
                  </Table.Cell>
                  <Table.Cell>{shortDate(r.created_at, lang)}</Table.Cell>
                  <Table.Cell>
                    <div className="flex flex-col">
                      <Text size="small">{r.customer ?? "—"}</Text>
                      <Text size="xsmall" className="text-ui-fg-subtle">
                        {[r.phone, r.delivery === "pickup" ? t(DELIVERY.pickup) : r.district]
                          .filter(Boolean)
                          .join(" · ")}
                      </Text>
                    </div>
                  </Table.Cell>
                  <Table.Cell className="max-w-64 whitespace-normal">
                    {itemsLine(r.items)}
                  </Table.Cell>
                  <Table.Cell>{formatTaka(r.total)}</Table.Cell>
                  <Table.Cell>
                    <PaymentCell row={r} />
                  </Table.Cell>
                  <Table.Cell>
                    <div className="flex flex-col">
                      <Text size="small">{r.courier ? t(courierText(r.courier)) : "—"}</Text>
                      {r.tracking_number && (
                        <Text size="xsmall" className="text-ui-fg-subtle">
                          {r.tracking_number}
                        </Text>
                      )}
                    </div>
                  </Table.Cell>
                  <Table.Cell>
                    <div className="flex flex-col items-start gap-y-1">
                      <Badge size="2xsmall" color={STATUS[r.status].color}>
                        {t(STATUS[r.status].label)}
                      </Badge>
                      {r.to_send && (
                        <>
                          <Badge size="2xsmall" color="orange" data-to-send>
                            {t(toSendText(r).label)}
                          </Badge>
                          <Text size="xsmall" className="text-ui-fg-subtle">
                            {t(toSendText(r).note)}
                          </Text>
                        </>
                      )}
                      {r.stock_short && (
                        <Badge size="2xsmall" color="red">
                          {t({ en: "Products missing", bn: "পণ্য কম আছে" })}
                        </Badge>
                      )}
                    </div>
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </ScrollTable>
        )}
        {q.data && reachable === 0 && (
          <div className="px-6 py-4">
            <Help en="No orders match these filters." bn="এই ফিল্টারে কোনো অর্ডার নেই।" />
          </div>
        )}
        {limited && count > ROW_CAP && (
          <div className="px-6 py-3">
            <Help
              en={`Your role sees the first ${ROW_CAP} orders of a list. Narrow the filters to see older orders.`}
              bn={`আপনার রোলে তালিকার প্রথম ${ROW_CAP}টি অর্ডার দেখা যায়। পুরোনো অর্ডার দেখতে ফিল্টার ছোট করুন।`}
            />
          </div>
        )}
        {reachable > PAGE && (
          <Table.Pagination
            count={reachable}
            pageSize={PAGE}
            pageIndex={offset / PAGE}
            pageCount={Math.ceil(reachable / PAGE)}
            canPreviousPage={offset > 0}
            canNextPage={offset + PAGE < reachable}
            previousPage={() => {
              setOffset(offset - PAGE);
              setSelected(new Set());
            }}
            nextPage={() => {
              setOffset(offset + PAGE);
              setSelected(new Set());
            }}
          />
        )}
      </FilterTabs>
    </Container>
  );
};

export const config = defineRouteConfig({ label: "Order queue", nested: "/orders" });

/** Online money that no order counts comes first: a parcel must not leave before it is settled. */
const Page = () => (
  <>
    <UnsettledPayments />
    <OrderQueuePage />
  </>
);

export default Page;
