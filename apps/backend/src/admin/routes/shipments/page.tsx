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
} from "@medusajs/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { BookParcels } from "../../components/book-parcels";
import { CourierPrice } from "../../components/courier-price";
import { FilterTabs } from "../../components/filter-tabs";
import { Help, NoAccess, PageHeader } from "../../components/notices";
import { PrintLabels } from "../../components/print-labels";
import { ScrollTable } from "../../components/scroll-table";
import { shortDate, shortDay } from "../../lib/dates";
import { useLang, type Text as Pair } from "../../lib/i18n";
import { formatTaka } from "../../lib/money";
import { dateBounds, NO_COURIER, pagerCount, RANGE_DAYS, ROW_CAP } from "../../lib/order-queue";
import { courierText, safeTrackingHref, type Courier } from "../../lib/orders";
import { useReachablePage } from "../../lib/paging";
import { usePermissions } from "../../lib/permissions";
import { apiGet, errorText } from "../../lib/sdk";
import {
  codText,
  labelRows,
  lookupCouriers,
  NO_SHIPMENT_FILTERS,
  parcelName,
  SHIPMENT_GROUP,
  SHIPMENT_TABS,
  statusText,
  type Shipment,
  type ShipmentFilters,
  type ShipmentsResponse,
} from "../../lib/shipments";

const PAGE = 50;
const ALL = "all";
// 13 px links need 4.5:1 (#738), as on the order queue.
const LINK = "text-ui-fg-interactive-hover hover:underline";
const dayText = (day: string, lang: "en" | "bn") => shortDay(`${day}T00:00:00+06:00`, lang);

function Filters({
  f,
  set,
  couriers,
  limited,
}: {
  f: ShipmentFilters;
  set: (patch: Partial<ShipmentFilters>) => void;
  couriers: string[];
  limited: boolean;
}) {
  const { lang, t } = useLang();
  const bounds = dateBounds(f, limited);
  const courier = t({ en: "Courier", bn: "কুরিয়ার" });
  return (
    <div lang={lang} className="flex flex-wrap items-end gap-3 px-6 py-3">
      <div className="flex flex-col gap-y-1">
        <Label>{courier}</Label>
        <Select
          size="small"
          value={f.courier || ALL}
          onValueChange={(v) => set({ courier: v === ALL ? "" : v })}
        >
          <Select.Trigger className="w-44" aria-label={courier}>
            <Select.Value />
          </Select.Trigger>
          <Select.Content>
            <Select.Item value={ALL}>{t({ en: "All couriers", bn: "সব কুরিয়ার" })}</Select.Item>
            <Select.Item value={NO_COURIER}>
              {t({ en: "No courier yet", bn: "এখনো কুরিয়ার নেই" })}
            </Select.Item>
            {couriers.map((c) => (
              <Select.Item key={c} value={c}>
                {t(courierText(c))}
              </Select.Item>
            ))}
          </Select.Content>
        </Select>
      </div>
      <div className="flex flex-col gap-y-1">
        <Label htmlFor="s-from">{t({ en: "Packed from", bn: "প্যাকের তারিখ থেকে" })}</Label>
        <Input
          id="s-from"
          size="small"
          type="date"
          value={f.from}
          min={bounds.fromMin}
          max={bounds.fromMax}
          onChange={(e) => set({ from: e.target.value })}
        />
      </div>
      <div className="flex flex-col gap-y-1">
        <Label htmlFor="s-to">{t({ en: "To", bn: "পর্যন্ত" })}</Label>
        <Input
          id="s-to"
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

/** After an amount of cash: how many parcels are not in it. */
const unsureText = (parcels: number): Pair =>
  parcels > 0
    ? {
        en: ` (without ${parcels} parcels whose amount is not certain)`,
        bn: ` (${parcels}টি পার্সেল বাদে, যেগুলোর টাকার অঙ্ক নিশ্চিত নয়)`,
      }
    : { en: "", bn: "" };

function CourierCell({ s }: { s: Shipment }) {
  const { t } = useLang();
  const href = s.sandbox ? null : safeTrackingHref(s.tracking_url);
  return (
    <div className="flex flex-col items-start">
      <Text size="small">{s.courier ? t(courierText(s.courier)) : "—"}</Text>
      {s.tracking_number &&
        (href ? (
          <a href={href} target="_blank" rel="noreferrer" className={`${LINK} text-xs`}>
            {s.tracking_number}
          </a>
        ) : (
          <Text size="xsmall" className="text-ui-fg-subtle">
            {s.tracking_number}
          </Text>
        ))}
      {s.carried_by && (
        <Text size="xsmall" className="text-ui-fg-subtle">
          {s.carried_by}
        </Text>
      )}
      {s.by_hand && !s.own_delivery && (
        <Text size="xsmall" className="text-ui-fg-subtle">
          {t({ en: "Sent by hand", bn: "হাতে বুক করা" })}
        </Text>
      )}
    </div>
  );
}

function StatusCell({ s }: { s: Shipment }) {
  const { t } = useLang();
  return (
    <div className="flex flex-col items-start gap-y-1">
      <Badge size="2xsmall" className="whitespace-nowrap" color={SHIPMENT_GROUP[s.group].color}>
        {t(statusText(s))}
      </Badge>
      {s.sandbox && (
        <Badge size="2xsmall" className="whitespace-nowrap" color="orange">
          {t({ en: "Test booking", bn: "টেস্ট বুকিং" })}
        </Badge>
      )}
      {s.booking_unclear && (
        <Badge size="2xsmall" className="whitespace-nowrap" color="red">
          {t({ en: "Booking not certain: open the order", bn: "বুকিং নিশ্চিত নয়: অর্ডারটি খুলুন" })}
        </Badge>
      )}
      {s.raw_status && (
        <Text size="xsmall" className="text-ui-fg-subtle">
          {s.raw_status}
        </Text>
      )}
    </div>
  );
}

/**
 * Shipments (#492, #856): every packed parcel and where it is, sent by hand or booked by API, with
 * bulk booking and the courier's price and area lookups while a courier is connected.
 */
const ShipmentsPage = () => {
  const { lang, t } = useLang();
  const { can, isLoading } = usePermissions();
  const [f, setF] = useState<ShipmentFilters>(NO_SHIPMENT_FILTERS);
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  /** The parcels in the booking drawer: as they were when it opened. */
  const [booking, setBooking] = useState<Shipment[] | null>(null);
  const [asking, setAsking] = useState(false);
  const turn = (to: number) => {
    setOffset(to);
    setSelected(new Set());
  };
  const set = (patch: Partial<ShipmentFilters>) => {
    setF({ ...f, ...patch });
    turn(0);
  };
  const allowed = can("orders.view");
  const books = can("orders.fulfil");
  // Without the export key the server gives 31 days and 200 rows at a time, as on the order queue.
  const limited = !can("customers.export");
  const q = useQuery({
    queryKey: ["shipments", f, offset],
    queryFn: () => apiGet<ShipmentsResponse>("/admin/shipments", { ...f, limit: PAGE, offset }),
    enabled: allowed,
    placeholderData: (previous) => previous,
  });
  const count = q.data?.count ?? 0;
  const reachable = pagerCount(count, limited);
  useReachablePage(offset, q.data && reachable, PAGE, turn);
  const couriers = useQuery({
    queryKey: ["couriers"],
    queryFn: () => apiGet<{ couriers: Courier[] }>("/admin/couriers"),
    enabled: allowed && books,
  });

  if (isLoading) return null;
  if (!allowed) return <NoAccess />;

  const active = (couriers.data?.couriers ?? []).filter((c) => c.api);
  const priced = lookupCouriers(active);
  const rows = q.data?.shipments ?? [];
  const cod = q.data?.cod;
  const chosen = rows.filter((r) => selected.has(r.id));
  const toBook = chosen.filter((r) => r.bookable);
  const toggle = (id: string, on: boolean) => {
    const next = new Set(selected);
    if (on) next.add(id);
    else next.delete(id);
    setSelected(next);
  };

  return (
    <Container className="divide-y p-0">
      <PageHeader
        title={{ en: "Shipments", bn: "পার্সেল" }}
        help={{
          en: "Every packed parcel and where it is, last packed first. Parcels sent by hand are here too. Store pickups are not.",
          bn: "প্যাক করা প্রতিটি পার্সেল এখন কোথায়, নতুন প্যাক করাগুলো আগে। হাতে বুক করা পার্সেলও এখানে থাকে, শোরুম থেকে পিকআপের অর্ডার থাকে না।",
        }}
        actions={
          books &&
          priced.length > 0 && (
            <Button size="small" variant="secondary" lang={lang} onClick={() => setAsking(true)}>
              {t({ en: "Courier price and areas", bn: "কুরিয়ারের খরচ ও এলাকা" })}
            </Button>
          )
        }
      />
      <FilterTabs
        value={f.status}
        onValueChange={(status) => set({ status })}
        tabs={SHIPMENT_TABS.map(({ tab, label }) => ({
          value: tab,
          label: (
            <>
              {t(label)} ({q.data?.counts[tab] ?? "…"})
            </>
          ),
        }))}
        lang={lang}
      >
        <Filters f={f} set={set} couriers={q.data?.couriers ?? []} limited={limited} />
        {cod && (
          <div lang={lang} className="px-6 py-3">
            <Text size="small">
              {t({
                en: "Cash the couriers still have to collect",
                bn: "গ্রাহকদের কাছ থেকে কুরিয়ারের এখনো যত ক্যাশ নেওয়া বাকি",
              })}
              {": "}
              <span className="font-medium">{formatTaka(cod.total)}</span>
              {t(unsureText(cod.unsure))}
              {cod.tests > 0 &&
                t({
                  en: ` (without ${cod.tests} test bookings)`,
                  bn: ` (${cod.tests}টি টেস্ট বুকিং বাদে)`,
                })}
            </Text>
            {(cod.own.total > 0 || cod.own.unsure > 0) && (
              <Text size="small">
                {t({
                  en: "Cash your own team still has to collect",
                  bn: "গ্রাহকদের কাছ থেকে নিজস্ব টিমের এখনো যত ক্যাশ নেওয়া বাকি",
                })}
                {": "}
                <span className="font-medium">{formatTaka(cod.own.total)}</span>
                {t(unsureText(cod.own.unsure))}
              </Text>
            )}
          </div>
        )}
        {q.data?.own_location && (
          <div className="px-6 py-3">
            <Help
              en="Your role sees the parcels packed at your own location."
              bn="আপনার রোলে শুধু নিজের লোকেশনে প্যাক করা পার্সেল দেখা যায়।"
            />
          </div>
        )}
        {limited && q.data?.from && q.data.to && (
          <div className="px-6 py-3">
            <Help
              en={`Showing parcels packed ${dayText(q.data.from, "en")} – ${dayText(q.data.to, "en")} (limited to ${RANGE_DAYS} days for your role).`}
              bn={`${dayText(q.data.from, "bn")} – ${dayText(q.data.to, "bn")} তারিখে প্যাক করা পার্সেল দেখানো হচ্ছে (আপনার রোলে সর্বোচ্চ ${RANGE_DAYS} দিন)।`}
            />
          </div>
        )}
        {q.data?.capped && (
          <div className="px-6 py-3">
            <Help
              en="There are more parcels than the list reads at once, so the counters are not complete. Choose a shorter range of dates."
              bn="তালিকায় একবারে যত আনা যায় তার চেয়ে বেশি পার্সেল আছে, তাই সংখ্যাগুলো সম্পূর্ণ নয়। তারিখের সীমা ছোট করুন।"
            />
          </div>
        )}
        <div lang={lang} className="flex flex-wrap items-center gap-2 px-6 py-3">
          <Text size="small" className="text-ui-fg-subtle">
            {t({ en: `${chosen.length} selected`, bn: `${chosen.length}টি বাছাই করা হয়েছে` })}
          </Text>
          {books && active.length > 0 && (
            <Button
              size="small"
              variant="secondary"
              disabled={!toBook.length}
              onClick={() => setBooking(toBook)}
            >
              {t({
                en: `Book selected (${toBook.length})`,
                bn: `বাছাই করাগুলো বুক করুন (${toBook.length})`,
              })}
            </Button>
          )}
          <PrintLabels rows={labelRows(chosen)} />
          {books && couriers.isSuccess && !active.length && (
            <Help
              en="No courier is connected. Book on the courier's own website, then enter the tracking number on the order page."
              bn="কোনো কুরিয়ার যুক্ত করা নেই। কুরিয়ারের নিজের ওয়েবসাইটে বুক করুন, তারপর অর্ডারের পেজে ট্র্যাকিং নম্বর দিন।"
            />
          )}
        </div>
        {couriers.isError && (
          <Text size="small" className="text-ui-fg-error px-6 py-3">
            {t(errorText(couriers.error))}
          </Text>
        )}
        {q.isError ? (
          <Text className="text-ui-fg-error px-6 py-4">{t(errorText(q.error))}</Text>
        ) : (
          <ScrollTable label={{ en: "Shipments", bn: "পার্সেল" }}>
            <Table.Header>
              <Table.Row>
                <Table.HeaderCell className="w-10">
                  <Checkbox
                    aria-label={t({ en: "Select all on this page", bn: "এই পেজের সব বাছাই করুন" })}
                    checked={rows.length > 0 && chosen.length === rows.length}
                    onCheckedChange={(c) =>
                      setSelected(new Set(c === true ? rows.map((r) => r.id) : []))
                    }
                  />
                </Table.HeaderCell>
                <Table.HeaderCell>{t({ en: "Order", bn: "অর্ডার" })}</Table.HeaderCell>
                <Table.HeaderCell>
                  {t({ en: "Courier · tracking number", bn: "কুরিয়ার · ট্র্যাকিং নম্বর" })}
                </Table.HeaderCell>
                <Table.HeaderCell>
                  {t({ en: "Customer · area", bn: "গ্রাহক · এলাকা" })}
                </Table.HeaderCell>
                <Table.HeaderCell>
                  {t({ en: "Cash to collect", bn: "যত ক্যাশ নিতে হবে" })}
                </Table.HeaderCell>
                <Table.HeaderCell>{t({ en: "Status", bn: "স্ট্যাটাস" })}</Table.HeaderCell>
                <Table.HeaderCell>{t({ en: "Updated", bn: "সর্বশেষ আপডেট" })}</Table.HeaderCell>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {rows.map((s) => (
                <Table.Row key={s.id}>
                  <Table.Cell>
                    <Checkbox
                      aria-label={t({
                        en: `Select parcel ${parcelName(s)}`,
                        bn: `পার্সেল ${parcelName(s)} বাছাই করুন`,
                      })}
                      checked={selected.has(s.id)}
                      onCheckedChange={(c) => toggle(s.id, c === true)}
                    />
                  </Table.Cell>
                  <Table.Cell>
                    <Link to={`/orders/${s.order_id}`} className={LINK}>
                      {parcelName(s)}
                    </Link>
                  </Table.Cell>
                  <Table.Cell className="py-2">
                    <CourierCell s={s} />
                  </Table.Cell>
                  <Table.Cell className="py-2">
                    <div className="flex flex-col">
                      <Text size="small">{s.customer ?? "—"}</Text>
                      <Text size="xsmall" className="text-ui-fg-subtle">
                        {[s.phone, s.area].filter(Boolean).join(" · ")}
                      </Text>
                    </div>
                  </Table.Cell>
                  <Table.Cell className="whitespace-nowrap">{t(codText(s))}</Table.Cell>
                  <Table.Cell className="py-2">
                    <StatusCell s={s} />
                  </Table.Cell>
                  <Table.Cell className="whitespace-nowrap">
                    {shortDate(s.updated_at, lang)}
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </ScrollTable>
        )}
        {q.data && reachable === 0 && (
          <div className="px-6 py-4">
            <Help en="No parcels match these filters." bn="এই ফিল্টারে কোনো পার্সেল নেই।" />
          </div>
        )}
        {limited && count > ROW_CAP && (
          <div className="px-6 py-3">
            <Help
              en={`Your role sees the first ${ROW_CAP} parcels of a list. Narrow the filters to see older ones.`}
              bn={`আপনার রোলে তালিকার প্রথম ${ROW_CAP}টি পার্সেল দেখা যায়। পুরোনোগুলো দেখতে ফিল্টার ছোট করুন।`}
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
            previousPage={() => turn(offset - PAGE)}
            nextPage={() => turn(offset + PAGE)}
          />
        )}
      </FilterTabs>
      {booking && (
        <BookParcels
          parcels={booking}
          couriers={active}
          onClose={() => {
            setBooking(null);
            setSelected(new Set());
          }}
        />
      )}
      {asking && <CourierPrice couriers={priced} onClose={() => setAsking(false)} />}
    </Container>
  );
};

export const config = defineRouteConfig({ label: "Shipments", nested: "/orders" });

export default ShipmentsPage;
