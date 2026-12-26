import { Badge, Button, Select, Table, Text, Textarea, toast } from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { SearchInput } from "../../components/notices";
import { ScrollTable } from "../../components/scroll-table";
import { shortDate } from "../../lib/dates";
import { useLang } from "../../lib/i18n";
import { apiGet, apiPost, errorText } from "../../lib/sdk";

// Contact tickets on the Demand board (#851). Status and the staff note are the only writes.
// The file link is shown only when this role can see customer details (the server also checks).

const PAGE = 50;
const LINK = "text-ui-fg-interactive-hover hover:underline";

type TicketStatus = "open" | "in_progress" | "closed";
type Ticket = {
  id: string;
  ticket_number: string;
  topic: string | null;
  name?: string | null;
  phone?: string | null;
  email?: string | null;
  message?: string | null;
  order_number?: string | null;
  status: TicketStatus;
  staff_note: string | null;
  has_attachment: boolean;
  attachment_name?: string | null;
  created_at: string;
};

const STATUS: Record<TicketStatus, { en: string; bn: string; color: "orange" | "blue" | "green" }> =
  {
    open: { en: "Open", bn: "খোলা", color: "orange" },
    in_progress: { en: "In progress", bn: "চলছে", color: "blue" },
    closed: { en: "Closed", bn: "বন্ধ", color: "green" },
  };

const TOPIC: Record<string, { en: string; bn: string }> = {
  order: { en: "Order", bn: "অর্ডার" },
  product: { en: "Product", bn: "পণ্য" },
  warranty: { en: "Warranty", bn: "ওয়ারেন্টি" },
  other: { en: "Something else", bn: "অন্য কিছু" },
};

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

/** The staff note of one row; `path` is the row's update route (tickets, issue 610 leads). */
export function NoteBox({
  path,
  note,
  canEdit,
}: {
  path: string;
  note: string | null;
  canEdit: boolean;
}) {
  const { t } = useLang();
  const qc = useQueryClient();
  const [value, setValue] = useState(note ?? "");
  const save = useMutation({
    mutationFn: () => apiPost(path, { note: value }),
    onSuccess: () => {
      toast.success(t({ en: "Note saved", bn: "নোট সেভ হয়েছে" }));
      qc.invalidateQueries({ queryKey: ["demand"] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
  if (!canEdit) return <Text size="small">{note ?? ""}</Text>;
  return (
    <div className="flex min-w-48 flex-col gap-2">
      <Textarea
        value={value}
        rows={2}
        aria-label={t({ en: "Staff note", bn: "স্টাফ নোট" })}
        onChange={(e) => setValue(e.target.value)}
      />
      <Button
        size="small"
        variant="secondary"
        disabled={save.isPending || value === (note ?? "")}
        onClick={() => save.mutate()}
      >
        {t({ en: "Save note", bn: "নোট সেভ" })}
      </Button>
    </div>
  );
}

export function TicketsTable({ contacts, canEdit }: { contacts: boolean; canEdit: boolean }) {
  const { lang, t } = useLang();
  const qc = useQueryClient();
  const [status, setStatus] = useState<TicketStatus | "all">("open");
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const q = useQuery({
    queryKey: ["demand", "tickets", status, search, offset],
    queryFn: () =>
      apiGet<{ tickets: Ticket[]; count: number }>("/admin/demand/tickets", {
        status: status === "all" ? undefined : status,
        q: search,
        limit: PAGE,
        offset,
      }),
  });
  const update = useMutation({
    mutationFn: (v: { id: string; status: TicketStatus }) =>
      apiPost(`/admin/demand/tickets/${v.id}`, { status: v.status }),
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
          value={status}
          onValueChange={(v) => {
            setStatus(v as TicketStatus | "all");
            setOffset(0);
          }}
        >
          <Select.Trigger className="w-48" aria-label={t({ en: "Status", bn: "স্ট্যাটাস" })}>
            <Select.Value />
          </Select.Trigger>
          <Select.Content>
            <Select.Item value="all">{t({ en: "All statuses", bn: "সব স্ট্যাটাস" })}</Select.Item>
            {(Object.keys(STATUS) as TicketStatus[]).map((s) => (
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
              ? t({ en: "Search ticket, name or phone", bn: "টিকিট, নাম বা ফোন খুঁজুন" })
              : t({ en: "Search ticket number", bn: "টিকিট নম্বর খুঁজুন" })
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
        <ScrollTable label={{ en: "Tickets", bn: "টিকিট" }}>
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>{t({ en: "Ticket", bn: "টিকিট" })}</Table.HeaderCell>
              <Table.HeaderCell>{t({ en: "Topic", bn: "বিষয়" })}</Table.HeaderCell>
              {contacts && (
                <Table.HeaderCell>{t({ en: "Contact", bn: "যোগাযোগ" })}</Table.HeaderCell>
              )}
              {contacts && <Table.HeaderCell>{t({ en: "Message", bn: "মেসেজ" })}</Table.HeaderCell>}
              <Table.HeaderCell>{t({ en: "Note", bn: "নোট" })}</Table.HeaderCell>
              <Table.HeaderCell>{t({ en: "File", bn: "ফাইল" })}</Table.HeaderCell>
              <Table.HeaderCell>{t({ en: "Received", bn: "পাওয়ার তারিখ" })}</Table.HeaderCell>
              <Table.HeaderCell>{t({ en: "Status", bn: "স্ট্যাটাস" })}</Table.HeaderCell>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {q.data?.tickets.map((row) => (
              <Table.Row key={row.id}>
                <Table.Cell>{row.ticket_number}</Table.Cell>
                <Table.Cell>
                  {row.topic && TOPIC[row.topic] ? t(TOPIC[row.topic]!) : (row.topic ?? "—")}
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
                      {row.email && (
                        <Text size="xsmall" className="text-ui-fg-subtle">
                          {row.email}
                        </Text>
                      )}
                      {row.order_number && (
                        <Text size="xsmall" className="text-ui-fg-muted">
                          {row.order_number}
                        </Text>
                      )}
                    </div>
                  </Table.Cell>
                )}
                {contacts && (
                  <Table.Cell className="max-w-64 whitespace-normal">
                    {row.message ?? ""}
                  </Table.Cell>
                )}
                <Table.Cell>
                  <NoteBox
                    key={`${row.id}:${row.staff_note ?? ""}`}
                    path={`/admin/demand/tickets/${row.id}`}
                    note={row.staff_note}
                    canEdit={canEdit}
                  />
                </Table.Cell>
                <Table.Cell>
                  {contacts && row.has_attachment ? (
                    <a className={LINK} href={`/admin/demand/tickets/${row.id}/file`}>
                      {row.attachment_name || t({ en: "Download", bn: "ডাউনলোড" })}
                    </a>
                  ) : row.has_attachment ? (
                    t({ en: "Yes", bn: "আছে" })
                  ) : (
                    "—"
                  )}
                </Table.Cell>
                <Table.Cell>{shortDate(row.created_at, lang)}</Table.Cell>
                <Table.Cell>
                  {canEdit ? (
                    <Select
                      size="small"
                      value={row.status}
                      onValueChange={(v) =>
                        update.mutate({ id: row.id, status: v as TicketStatus })
                      }
                    >
                      <Select.Trigger
                        className="w-40"
                        aria-label={t({ en: "Change status", bn: "স্ট্যাটাস বদলান" })}
                      >
                        <Select.Value />
                      </Select.Trigger>
                      <Select.Content>
                        {(Object.keys(STATUS) as TicketStatus[]).map((s) => (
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
      <Pager count={q.data?.count ?? 0} offset={offset} setOffset={setOffset} />
    </>
  );
}
