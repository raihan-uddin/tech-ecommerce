import { defineRouteConfig } from "@medusajs/admin-sdk";
import { BellAlert } from "@medusajs/icons";
import { Badge, Button, Container, Heading, Select, Table, Tabs, Text, toast } from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { NoAccess, PageHeader, SearchInput } from "../../components/notices";
import { ScrollTable } from "../../components/scroll-table";
import { shortDate } from "../../lib/dates";
import {
  ALERT_STATUS,
  canRearm,
  productHref,
  requestStatusFilter,
  showContacts,
  stageOf,
  STAGES,
  statusFor,
  type AlertStatus,
  type RequestStatus,
  type Stage,
} from "../../lib/demand";
import { useLang } from "../../lib/i18n";
import { oneClick } from "../../lib/one-click";
import { usePermissions } from "../../lib/permissions";
import { apiGet, apiPost, errorText } from "../../lib/sdk";
import { OWNER_ROLE } from "../../lib/staff";
import { DeletionRequestsTable } from "./deletion-requests";
import { LeadsTable } from "./leads";
import { QuotationsTable } from "./quotations";
import { TicketsTable } from "./tickets";

type Summary = {
  alerts_active: number;
  requests_open: number;
  requests_called: number;
  created_last_7d: number;
};
type ProductRef = { product_id: string | null; product_title: string | null; sku: string | null };
type Alert = ProductRef & {
  id: string;
  email: string | null;
  phone: string | null;
  status: AlertStatus;
  created_at: string;
  notified_at: string | null;
};
type Request = ProductRef & {
  id: string;
  product_text: string | null;
  quantity: number;
  name: string | null;
  phone: string | null;
  email: string | null;
  note: string | null;
  status: RequestStatus;
  created_at: string;
};
const PAGE = 50;
// 13 px links need 4.5:1: this token is 5.2:1 on white, `text-ui-fg-interactive` only 3.7:1 (#738).
const LINK = "text-ui-fg-interactive-hover hover:underline";

function ProductCell({ row, text }: { row: ProductRef; text?: string | null }) {
  const href = productHref(row.product_id);
  const title = row.product_title ?? text ?? "—";
  return (
    <div className="flex flex-col">
      {href ? (
        <Link to={href} className={LINK}>
          {title}
        </Link>
      ) : (
        <Text size="small">{title}</Text>
      )}
      {row.sku && (
        <Text size="xsmall" className="text-ui-fg-muted">
          {row.sku}
        </Text>
      )}
    </div>
  );
}

function Contact({
  name,
  phone,
  email,
}: {
  name?: string | null;
  phone: string | null;
  email: string | null;
}) {
  return (
    <div className="flex flex-col">
      {name && <Text size="small">{name}</Text>}
      {phone && (
        <a href={`tel:${phone}`} className={LINK}>
          {phone}
        </a>
      )}
      {email && (
        <Text size="xsmall" className="text-ui-fg-subtle">
          {email}
        </Text>
      )}
    </div>
  );
}

function Kpis() {
  const { t } = useLang();
  const q = useQuery({
    queryKey: ["demand", "summary"],
    queryFn: () => apiGet<Summary>("/admin/demand/summary"),
  });
  if (q.isError) {
    return <Text className="text-ui-fg-error px-6 py-4">{t(errorText(q.error))}</Text>;
  }
  const s = q.data;
  const tiles = [
    {
      key: "waiting",
      label: { en: "People waiting", bn: "অপেক্ষায় আছেন" },
      value: s?.alerts_active,
    },
    { key: "new", label: { en: "New requests", bn: "নতুন অনুরোধ" }, value: s?.requests_open },
    { key: "called", label: { en: "Called back", bn: "কল করা হয়েছে" }, value: s?.requests_called },
    { key: "week", label: { en: "New in 7 days", bn: "7 দিনে নতুন" }, value: s?.created_last_7d },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 px-6 py-4 md:grid-cols-4">
      {tiles.map((tile) => (
        <div key={tile.key} className="rounded-md border px-4 py-3">
          <Text size="xsmall" className="text-ui-fg-subtle">
            {t(tile.label)}
          </Text>
          <Heading level="h2">{tile.value ?? "—"}</Heading>
        </div>
      ))}
    </div>
  );
}

function Pager(props: { count: number; offset: number; setOffset: (n: number) => void }) {
  const { count, offset, setOffset } = props;
  if (count <= PAGE) return null;
  return (
    <Table.Pagination
      count={count}
      pageSize={PAGE}
      pageIndex={offset / PAGE}
      pageCount={Math.ceil(count / PAGE)}
      canPreviousPage={offset > 0}
      canNextPage={offset + PAGE < count}
      previousPage={() => setOffset(offset - PAGE)}
      nextPage={() => setOffset(offset + PAGE)}
    />
  );
}

function RequestsTable({ contacts, canEdit }: { contacts: boolean; canEdit: boolean }) {
  const { lang, t } = useLang();
  const qc = useQueryClient();
  const [stage, setStage] = useState<Stage | "all">("new");
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const q = useQuery({
    queryKey: ["demand", "requests", stage, search, offset],
    queryFn: () =>
      apiGet<{ requests: Request[]; count: number }>("/admin/demand/requests", {
        status: requestStatusFilter(stage),
        q: search,
        limit: PAGE,
        offset,
      }),
  });
  const update = useMutation({
    mutationFn: (v: { id: string; stage: Stage }) =>
      apiPost(`/admin/demand/requests/${v.id}`, { status: statusFor(v.stage) }),
    onSuccess: () => {
      toast.success(t({ en: "Status saved", bn: "স্ট্যাটাস সেভ হয়েছে" }));
      qc.invalidateQueries({ queryKey: ["demand"] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });

  return (
    <>
      <div className="flex flex-wrap gap-2 px-6 py-3">
        <Select
          value={stage}
          onValueChange={(v) => {
            setStage(v as Stage | "all");
            setOffset(0);
          }}
        >
          <Select.Trigger className="w-48" aria-label={t({ en: "Status", bn: "স্ট্যাটাস" })}>
            <Select.Value />
          </Select.Trigger>
          <Select.Content>
            <Select.Item value="all">{t({ en: "All statuses", bn: "সব স্ট্যাটাস" })}</Select.Item>
            {STAGES.map((s) => (
              <Select.Item key={s.stage} value={s.stage}>
                {t(s.label)}
              </Select.Item>
            ))}
          </Select.Content>
        </Select>
        <SearchInput
          size="small"
          className="w-64"
          placeholder={
            contacts
              ? t({ en: "Search product, name or phone", bn: "পণ্য, নাম বা ফোন নম্বর খুঁজুন" })
              : t({ en: "Search product", bn: "পণ্য খুঁজুন" })
          }
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setOffset(0);
          }}
        />
      </div>
      {q.isError ? (
        <Text className="text-ui-fg-error px-6 py-4">{t(errorText(q.error))}</Text>
      ) : (
        <ScrollTable label={{ en: "Product requests", bn: "পণ্যের অনুরোধ" }}>
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>{t({ en: "Product", bn: "পণ্য" })}</Table.HeaderCell>
              <Table.HeaderCell>{t({ en: "Qty", bn: "পরিমাণ" })}</Table.HeaderCell>
              {contacts && (
                <Table.HeaderCell>{t({ en: "Contact", bn: "যোগাযোগ" })}</Table.HeaderCell>
              )}
              <Table.HeaderCell>{t({ en: "Note", bn: "নোট" })}</Table.HeaderCell>
              <Table.HeaderCell>{t({ en: "Asked on", bn: "অনুরোধের তারিখ" })}</Table.HeaderCell>
              <Table.HeaderCell>{t({ en: "Status", bn: "স্ট্যাটাস" })}</Table.HeaderCell>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {q.data?.requests.map((r) => {
              const current = STAGES.find((s) => s.stage === stageOf(r.status))!;
              return (
                <Table.Row key={r.id}>
                  <Table.Cell>
                    <ProductCell row={r} text={r.product_text} />
                  </Table.Cell>
                  <Table.Cell>{r.quantity}</Table.Cell>
                  {contacts && (
                    <Table.Cell>
                      <Contact name={r.name} phone={r.phone} email={r.email} />
                    </Table.Cell>
                  )}
                  <Table.Cell className="max-w-64 whitespace-normal">{r.note ?? ""}</Table.Cell>
                  <Table.Cell>{shortDate(r.created_at, lang)}</Table.Cell>
                  <Table.Cell>
                    {canEdit ? (
                      <Select
                        size="small"
                        value={current.stage}
                        onValueChange={(v) => update.mutate({ id: r.id, stage: v as Stage })}
                      >
                        <Select.Trigger
                          className="w-40"
                          aria-label={t({ en: "Change status", bn: "স্ট্যাটাস বদলান" })}
                        >
                          <Select.Value />
                        </Select.Trigger>
                        <Select.Content>
                          {STAGES.map((s) => (
                            <Select.Item key={s.stage} value={s.stage}>
                              {t(s.label)}
                            </Select.Item>
                          ))}
                        </Select.Content>
                      </Select>
                    ) : (
                      <Badge size="2xsmall" color={current.color}>
                        {t(current.label)}
                      </Badge>
                    )}
                  </Table.Cell>
                </Table.Row>
              );
            })}
          </Table.Body>
        </ScrollTable>
      )}
      <Pager count={q.data?.count ?? 0} offset={offset} setOffset={setOffset} />
    </>
  );
}

function AlertsTable({ contacts, canEdit }: { contacts: boolean; canEdit: boolean }) {
  const { lang, t } = useLang();
  const qc = useQueryClient();
  const [status, setStatus] = useState<AlertStatus | "all">("active");
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const q = useQuery({
    queryKey: ["demand", "alerts", status, search, offset],
    queryFn: () =>
      apiGet<{ alerts: Alert[]; count: number }>("/admin/demand/alerts", {
        status: status === "all" ? undefined : status,
        q: search,
        limit: PAGE,
        offset,
      }),
  });
  // Re-arm (issue 857): the alert waits again and gets a new email when the product is in stock.
  const rearm = useMutation({
    mutationFn: (id: string) => apiPost(`/admin/demand/alerts/${id}`, { status: "active" }),
    onSuccess: () => {
      toast.success(
        t({
          en: "Alert re-armed: we email the customer when it is in stock",
          bn: "অ্যালার্ট আবার চালু হয়েছে: স্টকে এলে গ্রাহককে ইমেইল করা হবে",
        }),
      );
      qc.invalidateQueries({ queryKey: ["demand"] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
  return (
    <>
      <div className="flex flex-wrap gap-2 px-6 py-3">
        <Select
          value={status}
          onValueChange={(v) => {
            setStatus(v as AlertStatus | "all");
            setOffset(0);
          }}
        >
          <Select.Trigger className="w-48" aria-label={t({ en: "Status", bn: "স্ট্যাটাস" })}>
            <Select.Value />
          </Select.Trigger>
          <Select.Content>
            <Select.Item value="all">{t({ en: "All statuses", bn: "সব স্ট্যাটাস" })}</Select.Item>
            {(Object.keys(ALERT_STATUS) as AlertStatus[]).map((s) => (
              <Select.Item key={s} value={s}>
                {t(ALERT_STATUS[s].label)}
              </Select.Item>
            ))}
          </Select.Content>
        </Select>
        <SearchInput
          size="small"
          className="w-64"
          placeholder={
            contacts
              ? t({ en: "Search product, phone or email", bn: "পণ্য, ফোন নম্বর বা ইমেইল খুঁজুন" })
              : t({ en: "Search product", bn: "পণ্য খুঁজুন" })
          }
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setOffset(0);
          }}
        />
      </div>
      {q.isError ? (
        <Text className="text-ui-fg-error px-6 py-4">{t(errorText(q.error))}</Text>
      ) : (
        <ScrollTable label={{ en: "Notify me", bn: "স্টকে এলে জানান" }}>
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>{t({ en: "Product", bn: "পণ্য" })}</Table.HeaderCell>
              {contacts && (
                <Table.HeaderCell>{t({ en: "Contact", bn: "যোগাযোগ" })}</Table.HeaderCell>
              )}
              <Table.HeaderCell>{t({ en: "Asked on", bn: "অনুরোধের তারিখ" })}</Table.HeaderCell>
              <Table.HeaderCell>{t({ en: "Status", bn: "স্ট্যাটাস" })}</Table.HeaderCell>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {q.data?.alerts.map((a) => (
              <Table.Row key={a.id}>
                <Table.Cell>
                  <ProductCell row={a} />
                </Table.Cell>
                {contacts && (
                  <Table.Cell>
                    <Contact phone={a.phone} email={a.email} />
                  </Table.Cell>
                )}
                <Table.Cell>{shortDate(a.created_at, lang)}</Table.Cell>
                <Table.Cell>
                  <Badge size="2xsmall" color={ALERT_STATUS[a.status].color}>
                    {t(ALERT_STATUS[a.status].label)}
                  </Badge>
                  {a.notified_at && (
                    <Text size="xsmall" className="text-ui-fg-muted">
                      {shortDate(a.notified_at, lang)}
                    </Text>
                  )}
                  {canEdit && canRearm(a.status) && (
                    <Button
                      size="small"
                      variant="secondary"
                      className="mt-1"
                      disabled={rearm.isPending}
                      onClick={oneClick(() => rearm.mutate(a.id))}
                    >
                      {t({ en: "Re-arm", bn: "আবার চালু করুন" })}
                    </Button>
                  )}
                </Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </ScrollTable>
      )}
      <Pager count={q.data?.count ?? 0} offset={offset} setOffset={setOffset} />
    </>
  );
}

/** Demand board (#322 launch part): who asked for out-of-stock products, and call-back status. */
const DemandPage = () => {
  const { t } = useLang();
  const { me, can, isLoading } = usePermissions();
  if (isLoading) return null;
  if (!can("demand.view")) return <NoAccess />;
  const contacts = showContacts(me?.permissions);
  return (
    <Container className="divide-y p-0">
      <PageHeader
        title={{ en: "Demand", bn: "চাহিদা" }}
        help={{
          en: "Customers asking for products that are out of stock. Call them back and mark the status.",
          bn: "স্টকে নেই এমন পণ্যের জন্য গ্রাহকদের অনুরোধ। গ্রাহককে কল করে স্ট্যাটাস আপডেট করুন।",
        }}
      />
      <Kpis />
      <Tabs defaultValue="requests">
        <Tabs.List className="flex-wrap px-6 pt-3">
          <Tabs.Trigger value="requests">
            {t({ en: "Product requests", bn: "পণ্যের অনুরোধ" })}
          </Tabs.Trigger>
          <Tabs.Trigger value="alerts">{t({ en: "Notify me", bn: "স্টকে এলে জানান" })}</Tabs.Trigger>
          <Tabs.Trigger value="tickets">{t({ en: "Tickets", bn: "টিকিট" })}</Tabs.Trigger>
          <Tabs.Trigger value="leads">
            {t({ en: "Builder requests", bn: "বিল্ডার অনুরোধ" })}
          </Tabs.Trigger>
          <Tabs.Trigger value="quotations">{t({ en: "Quotations", bn: "কোটেশন" })}</Tabs.Trigger>
          {contacts && (
            <Tabs.Trigger value="deletion">
              {t({ en: "Account deletion", bn: "অ্যাকাউন্ট মোছার অনুরোধ" })}
            </Tabs.Trigger>
          )}
        </Tabs.List>
        <Tabs.Content value="requests">
          <RequestsTable contacts={contacts} canEdit={can("demand.edit")} />
        </Tabs.Content>
        <Tabs.Content value="alerts">
          <AlertsTable contacts={contacts} canEdit={can("demand.edit")} />
        </Tabs.Content>
        <Tabs.Content value="tickets">
          <TicketsTable contacts={contacts} canEdit={can("demand.edit")} />
        </Tabs.Content>
        <Tabs.Content value="leads">
          <LeadsTable contacts={contacts} canEdit={can("demand.edit")} />
        </Tabs.Content>
        <Tabs.Content value="quotations">
          <QuotationsTable contacts={contacts} canEdit={can("demand.edit")} />
        </Tabs.Content>
        {contacts && (
          <Tabs.Content value="deletion">
            <DeletionRequestsTable owner={me?.role === OWNER_ROLE} />
          </Tabs.Content>
        )}
      </Tabs>
    </Container>
  );
};

export const config = defineRouteConfig({ label: "Demand", icon: BellAlert });

export default DemandPage;
