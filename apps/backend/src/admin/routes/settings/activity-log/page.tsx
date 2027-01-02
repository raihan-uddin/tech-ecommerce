import { defineRouteConfig } from "@medusajs/admin-sdk";
import { History } from "@medusajs/icons";
import { Badge, Button, Container, Input, Label, Select, Table, Text } from "@medusajs/ui";
import { useQuery } from "@tanstack/react-query";
import { Fragment, useState } from "react";
import { Link } from "react-router-dom";
import type { OpenPoints } from "../../../components/personal-data-card";
import { NoAccess, PageHeader } from "../../../components/notices";
import { ScrollTable } from "../../../components/scroll-table";
import {
  ACTION_GROUPS,
  AUDIT_EXPORT_CAP,
  auditExportUrl,
  auditQuery,
  diffRows,
  filtersFromSearch,
  NO_FILTERS,
  type AuditFilters,
} from "../../../lib/audit";
import { shortDate } from "../../../lib/dates";
import { useLang } from "../../../lib/i18n";
import { usePermissions } from "../../../lib/permissions";
import { apiGet, errorText } from "../../../lib/sdk";
import { OWNER_ROLE } from "../../../lib/staff";

type Entry = {
  id: string;
  actor_user_id: string | null;
  actor_email?: string | null;
  actor_role: string | null;
  breakglass: boolean;
  action: string;
  entity_type: string;
  entity_id: string | null;
  before: unknown;
  after: unknown;
  source: "medusa" | "payload" | "system";
  created_at: string;
};
const PAGE = 50;
const ALL = "__all";

function Filters(props: { value: AuditFilters; onChange: (f: AuditFilters) => void }) {
  const { value: f, onChange } = props;
  const { t } = useLang();
  const set = (patch: Partial<AuditFilters>) => onChange({ ...f, ...patch });
  return (
    <div className="grid grid-cols-1 gap-3 px-6 py-4 md:grid-cols-3 xl:grid-cols-4">
      <div className="flex flex-col gap-y-1">
        <Label>{t({ en: "What changed", bn: "কী বদলেছে" })}</Label>
        <Select value={f.action || ALL} onValueChange={(v) => set({ action: v === ALL ? "" : v })}>
          <Select.Trigger aria-label={t({ en: "What changed", bn: "কী বদলেছে" })}>
            <Select.Value />
          </Select.Trigger>
          <Select.Content>
            <Select.Item value={ALL}>{t({ en: "Everything", bn: "সব" })}</Select.Item>
            {ACTION_GROUPS.map((g) => (
              <Select.Item key={g.value} value={g.value}>
                {t(g.label)}
              </Select.Item>
            ))}
          </Select.Content>
        </Select>
      </div>
      <div className="flex flex-col gap-y-1">
        <Label htmlFor="a-type">{t({ en: "Record type", bn: "রেকর্ডের ধরন" })}</Label>
        <Input
          id="a-type"
          size="small"
          placeholder={t({ en: "e.g. order, product_variant", bn: "যেমন order, product_variant" })}
          value={f.entity_type}
          onChange={(e) => set({ entity_type: e.target.value })}
        />
      </div>
      <div className="flex flex-col gap-y-1">
        <Label htmlFor="a-id">{t({ en: "Record ID", bn: "রেকর্ড ID" })}</Label>
        <Input
          id="a-id"
          size="small"
          placeholder={t({ en: "e.g. order_01…", bn: "যেমন order_01…" })}
          value={f.entity_id}
          onChange={(e) => set({ entity_id: e.target.value })}
        />
      </div>
      <div className="flex flex-col gap-y-1">
        <Label htmlFor="a-product">
          {t({
            en: "Product ID (with its variants and stock)",
            bn: "পণ্যের ID (ভ্যারিয়েন্ট ও স্টকসহ)",
          })}
        </Label>
        <Input
          id="a-product"
          size="small"
          maxLength={100}
          placeholder={t({ en: "e.g. prod_01…", bn: "যেমন prod_01…" })}
          value={f.product_id}
          onChange={(e) => set({ product_id: e.target.value })}
        />
      </div>
      <div className="flex flex-col gap-y-1">
        <Label>{t({ en: "Where", bn: "কোথায়" })}</Label>
        <Select
          value={f.source || ALL}
          onValueChange={(v) => set({ source: (v === ALL ? "" : v) as AuditFilters["source"] })}
        >
          <Select.Trigger aria-label={t({ en: "Where", bn: "কোথায়" })}>
            <Select.Value />
          </Select.Trigger>
          <Select.Content>
            <Select.Item value={ALL}>{t({ en: "Anywhere", bn: "সব জায়গায়" })}</Select.Item>
            <Select.Item value="medusa">{t({ en: "Shop admin", bn: "শপ অ্যাডমিন" })}</Select.Item>
            <Select.Item value="payload">
              {t({ en: "Content admin", bn: "কনটেন্ট অ্যাডমিন" })}
            </Select.Item>
            <Select.Item value="system">{t({ en: "System", bn: "সিস্টেম" })}</Select.Item>
          </Select.Content>
        </Select>
      </div>
      <div className="flex flex-col gap-y-1">
        <Label>{t({ en: "Support access", bn: "সাপোর্ট অ্যাক্সেস" })}</Label>
        <Select
          value={f.support || ALL}
          onValueChange={(v) => set({ support: (v === ALL ? "" : v) as AuditFilters["support"] })}
        >
          <Select.Trigger aria-label={t({ en: "Support access", bn: "সাপোর্ট অ্যাক্সেস" })}>
            <Select.Value />
          </Select.Trigger>
          <Select.Content>
            <Select.Item value={ALL}>{t({ en: "Everything", bn: "সব" })}</Select.Item>
            <Select.Item value="true">
              {t({ en: "Support access only", bn: "শুধু সাপোর্ট অ্যাক্সেস" })}
            </Select.Item>
            <Select.Item value="false">
              {t({ en: "Without support access", bn: "সাপোর্ট অ্যাক্সেস ছাড়া" })}
            </Select.Item>
          </Select.Content>
        </Select>
      </div>
      <div className="flex flex-col gap-y-1">
        <Label htmlFor="a-from">{t({ en: "From", bn: "থেকে" })}</Label>
        <Input
          id="a-from"
          size="small"
          type="date"
          value={f.from}
          onChange={(e) => set({ from: e.target.value })}
        />
      </div>
      <div className="flex flex-col gap-y-1">
        <Label htmlFor="a-to">{t({ en: "To", bn: "পর্যন্ত" })}</Label>
        <Input
          id="a-to"
          size="small"
          type="date"
          value={f.to}
          onChange={(e) => set({ to: e.target.value })}
        />
      </div>
    </div>
  );
}

/**
 * To the page with the card "Personal data" (issue 2010): an erased customer has no name to search
 * for. A customer whose record was deleted has no page, so the link goes to one of their orders.
 */
function ErasedCustomerLink({ id }: { id: string }) {
  const { t } = useLang();
  const { me } = usePermissions();
  const q = useQuery({
    queryKey: ["customer-open-points", id],
    queryFn: () => apiGet<{ open_points: OpenPoints }>(`/admin/customers/${id}/open-points`),
    enabled: me?.role === OWNER_ROLE,
  });
  const points = q.data?.open_points;
  if (!points || (points.deleted && !points.last_order_id)) return null;
  return (
    <Link
      className="txt-compact-small text-ui-fg-interactive"
      to={points.deleted ? `/orders/${points.last_order_id}` : `/customers/${id}`}
    >
      {points.deleted
        ? t({ en: "Open an order of this customer", bn: "এই গ্রাহকের একটি অর্ডার খুলুন" })
        : t({ en: "Open customer", bn: "গ্রাহকের পেজ খুলুন" })}
    </Link>
  );
}

function Detail({ entry }: { entry: Entry }) {
  const { lang, t } = useLang();
  const rows = diffRows(entry.before, entry.after, lang);
  return (
    <div className="bg-ui-bg-subtle px-6 py-3">
      {rows.length === 0 ? (
        <Text size="small" className="text-ui-fg-subtle">
          {t({ en: "No field changes recorded.", bn: "কোনো ঘরের পরিবর্তন লেখা নেই।" })}
        </Text>
      ) : (
        <table className="w-full text-left">
          <thead>
            <tr>
              <th className="txt-compact-small-plus py-1">{t({ en: "Field", bn: "ঘর" })}</th>
              <th className="txt-compact-small-plus py-1">{t({ en: "Before", bn: "আগে" })}</th>
              <th className="txt-compact-small-plus py-1">{t({ en: "After", bn: "পরে" })}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <td className="txt-compact-small py-1 pr-4 font-mono">{r.key}</td>
                <td className="txt-compact-small text-ui-fg-subtle break-all py-1 pr-4">
                  {r.before}
                </td>
                <td className="txt-compact-small break-all py-1">{r.after}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {entry.entity_id && (
        <Text size="xsmall" className="text-ui-fg-muted mt-2">
          {entry.entity_type} · {entry.entity_id}
        </Text>
      )}
      {entry.action === "customer.erase" && entry.entity_id && (
        <ErasedCustomerLink id={entry.entity_id} />
      )}
    </div>
  );
}

/** Activity log (#295 launch part): who changed what and when. Read-only (append-only log). */
const ActivityLogPage = () => {
  const { lang, t } = useLang();
  const { can, isLoading } = usePermissions();
  const initial = filtersFromSearch(typeof window !== "undefined" ? window.location.search : "");
  const [filters, setFilters] = useState<AuditFilters>(initial.filters);
  const [offset, setOffset] = useState(0);
  const [open, setOpen] = useState<string | null>(initial.entry);
  const q = useQuery({
    queryKey: ["audit", filters, offset],
    queryFn: () =>
      apiGet<{ entries: Entry[]; count: number }>(
        "/admin/audit",
        auditQuery(filters, PAGE, offset),
      ),
    enabled: can("audit.view"),
  });
  if (isLoading) return null;
  if (!can("audit.view")) return <NoAccess />;
  const count = q.data?.count ?? 0;

  return (
    <Container className="divide-y p-0">
      <PageHeader
        title={{ en: "Activity log", bn: "অ্যাক্টিভিটি লগ" }}
        help={{
          en: "Every change staff made: prices, stock, orders, roles and settings. Entries cannot be edited or deleted.",
          bn: "স্টাফদের সব পরিবর্তন: দাম, স্টক, অর্ডার, রোল ও সেটিংস। এন্ট্রি বদলানো বা মোছা যায় না।",
        }}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {can("audit.export") && (
              <Button size="small" variant="secondary" asChild>
                <a href={auditExportUrl(filters)} download="activity-log.csv" lang={lang}>
                  {t({ en: "Export CSV", bn: "CSV ডাউনলোড করুন" })}
                </a>
              </Button>
            )}
            <Button
              size="small"
              variant="secondary"
              onClick={() => {
                setFilters(NO_FILTERS);
                setOffset(0);
                setOpen(null);
              }}
            >
              {t({ en: "Clear filters", bn: "ফিল্টার মুছুন" })}
            </Button>
          </div>
        }
      />
      <Filters
        value={filters}
        onChange={(f) => {
          setFilters(f);
          setOffset(0);
        }}
      />
      {can("audit.export") && (
        <div className="px-6 py-2">
          <Text size="xsmall" className="text-ui-fg-subtle" lang={lang}>
            {count > AUDIT_EXPORT_CAP
              ? t({
                  en: "CSV export includes the newest 50,000 matching rows. Narrow the date range to export all.",
                  bn: "CSV এক্সপোর্টে মিলে যাওয়া সর্বশেষ 50,000টি সারি থাকে। সব পেতে তারিখের সীমা ছোট করুন।",
                })
              : t({
                  en: "Export CSV downloads the currently filtered view (max 50,000 rows).",
                  bn: "CSV ডাউনলোড বর্তমান ফিল্টার অনুযায়ী ফাইল নামাবে (সর্বোচ্চ 50,000 সারি)।",
                })}
          </Text>
        </div>
      )}
      {q.isError ? (
        <Text className="text-ui-fg-error px-6 py-4">{t(errorText(q.error))}</Text>
      ) : (
        <ScrollTable label={{ en: "Activity log", bn: "অ্যাক্টিভিটি লগ" }}>
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>{t({ en: "When", bn: "কখন" })}</Table.HeaderCell>
              <Table.HeaderCell>{t({ en: "Who", bn: "কে" })}</Table.HeaderCell>
              <Table.HeaderCell>{t({ en: "What", bn: "কী" })}</Table.HeaderCell>
              <Table.HeaderCell>{t({ en: "Record", bn: "রেকর্ড" })}</Table.HeaderCell>
              <Table.HeaderCell />
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {q.data?.entries.map((e) => (
              <Fragment key={e.id}>
                <Table.Row
                  className="cursor-pointer"
                  onClick={() => setOpen(open === e.id ? null : e.id)}
                >
                  <Table.Cell>{shortDate(e.created_at, lang)}</Table.Cell>
                  <Table.Cell>
                    <div className="flex flex-col">
                      <Text size="small">
                        {e.actor_email ?? e.actor_user_id ?? t({ en: "System", bn: "সিস্টেম" })}
                      </Text>
                      {e.actor_role && (
                        <Text size="xsmall" className="text-ui-fg-muted">
                          {e.actor_role}
                        </Text>
                      )}
                    </div>
                  </Table.Cell>
                  <Table.Cell>
                    <span className="font-mono">{e.action}</span>
                    {e.breakglass && (
                      <Badge size="2xsmall" color="red" className="ml-2">
                        {t({ en: "Support access", bn: "সাপোর্ট অ্যাক্সেস" })}
                      </Badge>
                    )}
                  </Table.Cell>
                  <Table.Cell>{e.entity_type}</Table.Cell>
                  <Table.Cell className="text-right">
                    <Button
                      size="small"
                      variant="transparent"
                      aria-expanded={open === e.id}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        setOpen(open === e.id ? null : e.id);
                      }}
                    >
                      {open === e.id
                        ? t({ en: "Hide", bn: "লুকান" })
                        : t({ en: "Details", bn: "বিস্তারিত" })}
                    </Button>
                  </Table.Cell>
                </Table.Row>
                {open === e.id && (
                  <tr>
                    <td colSpan={5}>
                      <Detail entry={e} />
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </Table.Body>
        </ScrollTable>
      )}
      {q.data && count === 0 && (
        <Text size="small" className="text-ui-fg-subtle px-6 py-4">
          {t({ en: "Nothing matches these filters.", bn: "এই ফিল্টারে কিছু পাওয়া যায়নি।" })}
        </Text>
      )}
      {count > PAGE && (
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
      )}
    </Container>
  );
};

export const config = defineRouteConfig({ label: "Activity log", icon: History });

export default ActivityLogPage;
