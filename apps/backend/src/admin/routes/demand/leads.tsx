import { Badge, Select, Table, Text, toast } from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { SearchInput } from "../../components/notices";
import { ScrollTable } from "../../components/scroll-table";
import { shortDate } from "../../lib/dates";
import { LEAD_KIND, leadPackageLines, type LeadPackage } from "../../lib/demand";
import { useLang } from "../../lib/i18n";
import { formatTaka } from "../../lib/money";
import { apiGet, apiPost, errorText } from "../../lib/sdk";
import { NoteBox } from "./tickets";

// Package Builder leads on the Demand board (issue 610): "Book site survey" and "Talk to an
// engineer", with the package the customer built. Status and the staff note are the only writes
// (`demand.edit`, audited). Name, phone, area and the customer's note need `customers.view`
// (the server leaves them out too).

const PAGE = 50;
const LINK = "text-ui-fg-interactive-hover hover:underline";

type LeadStatus = "open" | "in_progress" | "closed";
type Lead = {
  id: string;
  lead_number: string;
  kind: keyof typeof LEAD_KIND;
  name?: string | null;
  phone?: string | null;
  area?: string | null;
  note?: string | null;
  preferred_date: string | null;
  package: LeadPackage | null;
  status: LeadStatus;
  staff_note: string | null;
  created_at: string;
};

const STATUS: Record<LeadStatus, { en: string; bn: string; color: "orange" | "blue" | "green" }> = {
  open: { en: "New", bn: "নতুন", color: "orange" },
  in_progress: { en: "In progress", bn: "চলছে", color: "blue" },
  closed: { en: "Done", bn: "হয়ে গেছে", color: "green" },
};

const PACKAGE_STATUS: Record<LeadPackage["status"], { en: string; bn: string }> = {
  ok: { en: "Complete", bn: "সম্পূর্ণ" },
  blocked: { en: "Has a problem", bn: "সমস্যা আছে" },
  incomplete: { en: "Incomplete", bn: "অসম্পূর্ণ" },
};

function PackageCell({ pkg }: { pkg: LeadPackage | null }) {
  const { t } = useLang();
  const lines = leadPackageLines(pkg);
  if (!pkg || !lines) {
    return <Text size="small">{t({ en: "No package", bn: "প্যাকেজ নেই" })}</Text>;
  }
  return (
    <details>
      <summary className="cursor-pointer">
        {formatTaka(pkg.totals.total)} · {t(PACKAGE_STATUS[pkg.status])}
      </summary>
      <ul className="mt-1 flex flex-col gap-0.5">
        {lines.map((l, i) => (
          <li key={i}>
            <Text size="xsmall">{l}</Text>
          </li>
        ))}
        <li>
          <Text size="xsmall" className="text-ui-fg-subtle">
            {t({ en: "Parts", bn: "পার্টস" })}: {formatTaka(pkg.totals.items)}
            {pkg.totals.installation !== null
              ? ` · ${t({ en: "Installation", bn: "ইনস্টলেশন" })}: ${formatTaka(pkg.totals.installation)}`
              : ""}
          </Text>
        </li>
      </ul>
    </details>
  );
}

export function LeadsTable({ contacts, canEdit }: { contacts: boolean; canEdit: boolean }) {
  const { lang, t } = useLang();
  const qc = useQueryClient();
  const [status, setStatus] = useState<LeadStatus | "all">("open");
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const q = useQuery({
    queryKey: ["demand", "leads", status, search, offset],
    queryFn: () =>
      apiGet<{ leads: Lead[]; count: number }>("/admin/demand/leads", {
        status: status === "all" ? undefined : status,
        q: search,
        limit: PAGE,
        offset,
      }),
  });
  const update = useMutation({
    mutationFn: (v: { id: string; status: LeadStatus }) =>
      apiPost(`/admin/demand/leads/${v.id}`, { status: v.status }),
    onSuccess: () => {
      toast.success(t({ en: "Status saved", bn: "স্ট্যাটাস সেভ হয়েছে" }));
      qc.invalidateQueries({ queryKey: ["demand"] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
  const count = q.data?.count ?? 0;

  return (
    <>
      <div className="flex flex-wrap gap-2 px-6 py-3">
        <Select
          value={status}
          onValueChange={(v) => {
            setStatus(v as LeadStatus | "all");
            setOffset(0);
          }}
        >
          <Select.Trigger className="w-48" aria-label={t({ en: "Status", bn: "স্ট্যাটাস" })}>
            <Select.Value />
          </Select.Trigger>
          <Select.Content>
            <Select.Item value="all">{t({ en: "All statuses", bn: "সব স্ট্যাটাস" })}</Select.Item>
            {(Object.keys(STATUS) as LeadStatus[]).map((s) => (
              <Select.Item key={s} value={s}>
                {t(STATUS[s])}
              </Select.Item>
            ))}
          </Select.Content>
        </Select>
        <SearchInput
          size="small"
          className="w-64"
          placeholder={
            contacts
              ? t({ en: "Search request, name or phone", bn: "অনুরোধ, নাম বা ফোন খুঁজুন" })
              : t({ en: "Search request number", bn: "অনুরোধ নম্বর খুঁজুন" })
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
        <ScrollTable label={{ en: "Builder requests", bn: "বিল্ডার অনুরোধ" }}>
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>{t({ en: "Request", bn: "অনুরোধ" })}</Table.HeaderCell>
              {contacts && (
                <Table.HeaderCell>{t({ en: "Contact", bn: "যোগাযোগ" })}</Table.HeaderCell>
              )}
              <Table.HeaderCell>{t({ en: "Preferred date", bn: "পছন্দের তারিখ" })}</Table.HeaderCell>
              <Table.HeaderCell>{t({ en: "Package", bn: "প্যাকেজ" })}</Table.HeaderCell>
              {contacts && (
                <Table.HeaderCell>{t({ en: "Customer note", bn: "গ্রাহকের নোট" })}</Table.HeaderCell>
              )}
              <Table.HeaderCell>{t({ en: "Staff note", bn: "স্টাফ নোট" })}</Table.HeaderCell>
              <Table.HeaderCell>{t({ en: "Received", bn: "পাওয়ার তারিখ" })}</Table.HeaderCell>
              <Table.HeaderCell>{t({ en: "Status", bn: "স্ট্যাটাস" })}</Table.HeaderCell>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {q.data?.leads.map((row) => (
              <Table.Row key={row.id} data-testid="lead-row">
                <Table.Cell>
                  <div className="flex flex-col">
                    <Text size="small">{row.lead_number}</Text>
                    <Text size="xsmall" className="text-ui-fg-subtle">
                      {t(LEAD_KIND[row.kind])}
                    </Text>
                  </div>
                </Table.Cell>
                {contacts && (
                  <Table.Cell>
                    <div className="flex flex-col">
                      {row.name && <Text size="small">{row.name}</Text>}
                      {row.phone && (
                        <a href={`tel:${row.phone}`} className={LINK}>
                          {row.phone}
                        </a>
                      )}
                      {row.area && (
                        <Text size="xsmall" className="text-ui-fg-subtle">
                          {row.area}
                        </Text>
                      )}
                    </div>
                  </Table.Cell>
                )}
                <Table.Cell>{row.preferred_date ?? "—"}</Table.Cell>
                <Table.Cell className="max-w-72 whitespace-normal">
                  <PackageCell pkg={row.package} />
                </Table.Cell>
                {contacts && (
                  <Table.Cell className="max-w-64 whitespace-normal">{row.note ?? ""}</Table.Cell>
                )}
                <Table.Cell>
                  <NoteBox
                    key={`${row.id}:${row.staff_note ?? ""}`}
                    path={`/admin/demand/leads/${row.id}`}
                    note={row.staff_note}
                    canEdit={canEdit}
                  />
                </Table.Cell>
                <Table.Cell>{shortDate(row.created_at, lang)}</Table.Cell>
                <Table.Cell>
                  {canEdit ? (
                    <Select
                      size="small"
                      value={row.status}
                      onValueChange={(v) => update.mutate({ id: row.id, status: v as LeadStatus })}
                    >
                      <Select.Trigger
                        className="w-40"
                        aria-label={t({ en: "Change status", bn: "স্ট্যাটাস বদলান" })}
                      >
                        <Select.Value />
                      </Select.Trigger>
                      <Select.Content>
                        {(Object.keys(STATUS) as LeadStatus[]).map((s) => (
                          <Select.Item key={s} value={s}>
                            {t(STATUS[s])}
                          </Select.Item>
                        ))}
                      </Select.Content>
                    </Select>
                  ) : (
                    <Badge size="2xsmall" color={STATUS[row.status].color}>
                      {t(STATUS[row.status])}
                    </Badge>
                  )}
                </Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </ScrollTable>
      )}
      {count > PAGE ? (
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
      ) : null}
    </>
  );
}
