import { defineRouteConfig } from "@medusajs/admin-sdk";
import { BellAlert } from "@medusajs/icons";
import { Badge, Container, Heading, Input, Select, Table, Tabs, Text, toast } from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { ApiPending, NoAccess, PageHeader } from "../../components/notices";
import {
  ALERT_STATUS,
  productHref,
  requestStatusFilter,
  shortDate,
  showContacts,
  stageOf,
  STAGES,
  statusFor,
  type AlertStatus,
  type RequestStatus,
  type Stage,
} from "../../lib/demand";
import { usePermissions } from "../../lib/permissions";
import { apiGet, apiPost, errorMessage, isApiMissing } from "../../lib/sdk";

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
const noRetryOn404 = (n: number, e: unknown) => !isApiMissing(e) && n < 2;

function ProductCell({ row, text }: { row: ProductRef; text?: string | null }) {
  const href = productHref(row.product_id);
  const title = row.product_title ?? text ?? "—";
  return (
    <div className="flex flex-col">
      {href ? (
        <Link to={href} className="text-ui-fg-interactive hover:underline">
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
        <a href={`tel:${phone}`} className="text-ui-fg-interactive">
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
  const q = useQuery({
    queryKey: ["demand", "summary"],
    queryFn: () => apiGet<Summary>("/admin/demand/summary"),
    retry: noRetryOn404,
  });
  if (q.isError) return isApiMissing(q.error) ? <ApiPending api="/admin/demand" /> : null;
  const s = q.data;
  const tiles = [
    { label: "People waiting · অপেক্ষায়", value: s?.alerts_active },
    { label: "New requests · নতুন অনুরোধ", value: s?.requests_open },
    { label: "Called back · কল করা হয়েছে", value: s?.requests_called },
    { label: "New in 7 days · ৭ দিনে নতুন", value: s?.created_last_7d },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 px-6 py-4 md:grid-cols-4">
      {tiles.map((t) => (
        <div key={t.label} className="rounded-md border px-4 py-3">
          <Text size="xsmall" className="text-ui-fg-subtle">
            {t.label}
          </Text>
          <Heading level="h2">{t.value ?? "—"}</Heading>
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
    retry: noRetryOn404,
  });
  const update = useMutation({
    mutationFn: (v: { id: string; stage: Stage }) =>
      apiPost(`/admin/demand/requests/${v.id}`, { status: statusFor(v.stage) }),
    onSuccess: () => {
      toast.success("Status saved");
      qc.invalidateQueries({ queryKey: ["demand"] });
    },
    onError: (e) => toast.error(errorMessage(e)),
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
          <Select.Trigger className="w-48" aria-label="Status">
            <Select.Value />
          </Select.Trigger>
          <Select.Content>
            <Select.Item value="all">All statuses</Select.Item>
            {STAGES.map((s) => (
              <Select.Item key={s.stage} value={s.stage}>
                {s.label.en} · {s.label.bn}
              </Select.Item>
            ))}
          </Select.Content>
        </Select>
        <Input
          type="search"
          size="small"
          className="w-64"
          placeholder={contacts ? "Search product, name or phone" : "Search product"}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setOffset(0);
          }}
        />
      </div>
      {q.isError ? (
        isApiMissing(q.error) ? (
          <ApiPending api="GET /admin/demand/requests" />
        ) : (
          <Text className="text-ui-fg-error px-6 py-4">{errorMessage(q.error)}</Text>
        )
      ) : (
        <Table>
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>Product</Table.HeaderCell>
              <Table.HeaderCell>Qty</Table.HeaderCell>
              {contacts && <Table.HeaderCell>Contact</Table.HeaderCell>}
              <Table.HeaderCell>Note</Table.HeaderCell>
              <Table.HeaderCell>Asked on</Table.HeaderCell>
              <Table.HeaderCell>Status</Table.HeaderCell>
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
                  <Table.Cell>{shortDate(r.created_at)}</Table.Cell>
                  <Table.Cell>
                    {canEdit ? (
                      <Select
                        size="small"
                        value={current.stage}
                        onValueChange={(v) => update.mutate({ id: r.id, stage: v as Stage })}
                      >
                        <Select.Trigger className="w-40" aria-label="Change status">
                          <Select.Value />
                        </Select.Trigger>
                        <Select.Content>
                          {STAGES.map((s) => (
                            <Select.Item key={s.stage} value={s.stage}>
                              {s.label.en} · {s.label.bn}
                            </Select.Item>
                          ))}
                        </Select.Content>
                      </Select>
                    ) : (
                      <Badge size="2xsmall" color={current.color}>
                        {current.label.en}
                      </Badge>
                    )}
                  </Table.Cell>
                </Table.Row>
              );
            })}
          </Table.Body>
        </Table>
      )}
      <Pager count={q.data?.count ?? 0} offset={offset} setOffset={setOffset} />
    </>
  );
}

function AlertsTable({ contacts }: { contacts: boolean }) {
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
    retry: noRetryOn404,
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
          <Select.Trigger className="w-48" aria-label="Status">
            <Select.Value />
          </Select.Trigger>
          <Select.Content>
            <Select.Item value="all">All statuses</Select.Item>
            {(Object.keys(ALERT_STATUS) as AlertStatus[]).map((s) => (
              <Select.Item key={s} value={s}>
                {ALERT_STATUS[s].label.en} · {ALERT_STATUS[s].label.bn}
              </Select.Item>
            ))}
          </Select.Content>
        </Select>
        <Input
          type="search"
          size="small"
          className="w-64"
          placeholder={contacts ? "Search product, phone or email" : "Search product"}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setOffset(0);
          }}
        />
      </div>
      {q.isError ? (
        isApiMissing(q.error) ? (
          <ApiPending api="GET /admin/demand/alerts" />
        ) : (
          <Text className="text-ui-fg-error px-6 py-4">{errorMessage(q.error)}</Text>
        )
      ) : (
        <Table>
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>Product</Table.HeaderCell>
              {contacts && <Table.HeaderCell>Contact</Table.HeaderCell>}
              <Table.HeaderCell>Asked on</Table.HeaderCell>
              <Table.HeaderCell>Status</Table.HeaderCell>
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
                <Table.Cell>{shortDate(a.created_at)}</Table.Cell>
                <Table.Cell>
                  <Badge size="2xsmall" color={ALERT_STATUS[a.status].color}>
                    {ALERT_STATUS[a.status].label.en}
                  </Badge>
                  {a.notified_at && (
                    <Text size="xsmall" className="text-ui-fg-muted">
                      {shortDate(a.notified_at)}
                    </Text>
                  )}
                </Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table>
      )}
      <Pager count={q.data?.count ?? 0} offset={offset} setOffset={setOffset} />
    </>
  );
}

/** Demand board (#322 launch part): who asked for out-of-stock products, and call-back status. */
const DemandPage = () => {
  const { me, can, isLoading } = usePermissions();
  if (isLoading) return null;
  if (!can("demand.view")) return <NoAccess />;
  const contacts = showContacts(me?.permissions);
  return (
    <Container className="divide-y p-0">
      <PageHeader
        title="Demand"
        en="Customers asking for products that are out of stock. Call them back and mark the status."
        bn="স্টকে নেই এমন পণ্যের জন্য গ্রাহকদের অনুরোধ। কল করে অবস্থা হালনাগাদ করুন।"
      />
      <Kpis />
      <Tabs defaultValue="requests">
        <Tabs.List className="px-6 pt-3">
          <Tabs.Trigger value="requests">Product requests · পণ্যের অনুরোধ</Tabs.Trigger>
          <Tabs.Trigger value="alerts">Notify me · স্টকে এলে জানান</Tabs.Trigger>
        </Tabs.List>
        <Tabs.Content value="requests">
          <RequestsTable contacts={contacts} canEdit={can("demand.edit")} />
        </Tabs.Content>
        <Tabs.Content value="alerts">
          <AlertsTable contacts={contacts} />
        </Tabs.Content>
      </Tabs>
    </Container>
  );
};

export const config = defineRouteConfig({ label: "Demand", icon: BellAlert });

export default DemandPage;
