import { defineRouteConfig } from "@medusajs/admin-sdk";
import { History } from "@medusajs/icons";
import { Badge, Button, Container, Input, Label, Select, Table, Text } from "@medusajs/ui";
import { useQuery } from "@tanstack/react-query";
import { Fragment, useState } from "react";
import { NoAccess, PageHeader } from "../../../components/notices";
import {
  ACTION_GROUPS,
  auditQuery,
  diffRows,
  NO_FILTERS,
  type AuditFilters,
} from "../../../lib/audit";
import { shortDate } from "../../../lib/dates";
import { usePermissions } from "../../../lib/permissions";
import { apiGet, errorMessage } from "../../../lib/sdk";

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
  const set = (patch: Partial<AuditFilters>) => onChange({ ...f, ...patch });
  return (
    <div className="grid grid-cols-1 gap-3 px-6 py-4 md:grid-cols-3 xl:grid-cols-6">
      <div className="flex flex-col gap-y-1">
        <Label>What changed</Label>
        <Select value={f.action || ALL} onValueChange={(v) => set({ action: v === ALL ? "" : v })}>
          <Select.Trigger aria-label="What changed">
            <Select.Value />
          </Select.Trigger>
          <Select.Content>
            <Select.Item value={ALL}>Everything</Select.Item>
            {ACTION_GROUPS.map((g) => (
              <Select.Item key={g.value} value={g.value}>
                {g.label.en} · {g.label.bn}
              </Select.Item>
            ))}
          </Select.Content>
        </Select>
      </div>
      <div className="flex flex-col gap-y-1">
        <Label htmlFor="a-type">Record type</Label>
        <Input
          id="a-type"
          size="small"
          placeholder="e.g. order, product_variant"
          value={f.entity_type}
          onChange={(e) => set({ entity_type: e.target.value })}
        />
      </div>
      <div className="flex flex-col gap-y-1">
        <Label htmlFor="a-id">Record ID</Label>
        <Input
          id="a-id"
          size="small"
          placeholder="e.g. order_01…"
          value={f.entity_id}
          onChange={(e) => set({ entity_id: e.target.value })}
        />
      </div>
      <div className="flex flex-col gap-y-1">
        <Label>Where</Label>
        <Select
          value={f.source || ALL}
          onValueChange={(v) => set({ source: (v === ALL ? "" : v) as AuditFilters["source"] })}
        >
          <Select.Trigger aria-label="Where">
            <Select.Value />
          </Select.Trigger>
          <Select.Content>
            <Select.Item value={ALL}>Anywhere</Select.Item>
            <Select.Item value="medusa">Shop admin</Select.Item>
            <Select.Item value="payload">Content admin</Select.Item>
            <Select.Item value="system">System</Select.Item>
          </Select.Content>
        </Select>
      </div>
      <div className="flex flex-col gap-y-1">
        <Label htmlFor="a-from">From</Label>
        <Input
          id="a-from"
          size="small"
          type="date"
          value={f.from}
          onChange={(e) => set({ from: e.target.value })}
        />
      </div>
      <div className="flex flex-col gap-y-1">
        <Label htmlFor="a-to">To</Label>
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

function Detail({ entry }: { entry: Entry }) {
  const rows = diffRows(entry.before, entry.after);
  return (
    <div className="bg-ui-bg-subtle px-6 py-3">
      {rows.length === 0 ? (
        <Text size="small" className="text-ui-fg-subtle">
          No field changes recorded.
        </Text>
      ) : (
        <table className="w-full text-left">
          <thead>
            <tr>
              <th className="txt-compact-small-plus py-1">Field</th>
              <th className="txt-compact-small-plus py-1">Before</th>
              <th className="txt-compact-small-plus py-1">After</th>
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
    </div>
  );
}

/** Activity log (#295 launch part): who changed what and when. Read-only (append-only log). */
const ActivityLogPage = () => {
  const { can, isLoading } = usePermissions();
  const [filters, setFilters] = useState<AuditFilters>(NO_FILTERS);
  const [offset, setOffset] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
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
        title="Activity log"
        en="Every change staff made: prices, stock, orders, roles and settings. Entries cannot be edited or deleted."
        bn="কর্মীদের সব পরিবর্তন: দাম, স্টক, অর্ডার, ভূমিকা ও সেটিংস। এন্ট্রি বদলানো বা মোছা যায় না।"
        actions={
          <Button
            size="small"
            variant="secondary"
            onClick={() => {
              setFilters(NO_FILTERS);
              setOffset(0);
            }}
          >
            Clear filters
          </Button>
        }
      />
      <Filters
        value={filters}
        onChange={(f) => {
          setFilters(f);
          setOffset(0);
        }}
      />
      {q.isError ? (
        <Text className="text-ui-fg-error px-6 py-4">{errorMessage(q.error)}</Text>
      ) : (
        <Table>
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>When</Table.HeaderCell>
              <Table.HeaderCell>Who</Table.HeaderCell>
              <Table.HeaderCell>What</Table.HeaderCell>
              <Table.HeaderCell>Record</Table.HeaderCell>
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
                  <Table.Cell>{shortDate(e.created_at)}</Table.Cell>
                  <Table.Cell>
                    <div className="flex flex-col">
                      <Text size="small">{e.actor_email ?? e.actor_user_id ?? "System"}</Text>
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
                        Support access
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
                      {open === e.id ? "Hide" : "Details"}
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
        </Table>
      )}
      {q.data && count === 0 && (
        <Text size="small" className="text-ui-fg-subtle px-6 py-4">
          Nothing matches these filters.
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
