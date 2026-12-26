import { Badge, Button, Select, Table, Text, toast, usePrompt } from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { SearchInput } from "../../components/notices";
import { ScrollTable } from "../../components/scroll-table";
import { shortDate, shortDay } from "../../lib/dates";
import { useLang } from "../../lib/i18n";
import { formatTaka } from "../../lib/money";
import {
  QUOTATION_STATUS,
  withdrawWarning,
  type Quotation,
  type QuotationStatus,
} from "../../lib/quotations";
import { apiGet, apiPost, errorText } from "../../lib/sdk";

// Quotations on the Demand board (issue 1786): the list, and each one's share link (withdraw it,
// make a new one). Customer details only when this role can see them (the server also checks).

const PAGE = 50;
const LINK = "text-ui-fg-interactive-hover hover:underline";

function ShareLink({ row, canEdit }: { row: Quotation; canEdit: boolean }) {
  const { lang, t } = useLang();
  const prompt = usePrompt();
  const qc = useQueryClient();
  const link = row.share_link;
  const done = (message: { en: string; bn: string }) => () => {
    toast.success(t(message));
    qc.invalidateQueries({ queryKey: ["demand", "quotations"] });
  };
  const onError = (e: unknown) => toast.error(t(errorText(e)));
  const withdraw = useMutation({
    mutationFn: () => apiPost(`/admin/quotations/${row.id}/share-link/withdraw`, {}),
    onSuccess: done({ en: "Link withdrawn", bn: "লিংক বন্ধ করা হয়েছে" }),
    onError,
  });
  const create = useMutation({
    mutationFn: () => apiPost(`/admin/quotations/${row.id}/share-link`, {}),
    onSuccess: done({
      en: "New link made. Send it to the customer: the old link and the QR code on the old PDF do not work any more.",
      bn: "নতুন লিংক তৈরি হয়েছে। গ্রাহককে এটি পাঠান: পুরোনো লিংক ও পুরোনো PDF-এর QR কোড আর কাজ করবে না।",
    }),
    onError,
  });
  const askWithdraw = async () => {
    const ok = await prompt({
      title: t({
        en: `Withdraw the link of ${row.number}?`,
        bn: `${row.number}-এর লিংক বন্ধ করবেন?`,
      }),
      description: t(withdrawWarning(link!)),
      confirmText: t({ en: "Withdraw link", bn: "লিংক বন্ধ করুন" }),
      cancelText: t({ en: "Keep the link", bn: "লিংক রেখে দিন" }),
    });
    if (ok) withdraw.mutate();
  };

  if (!link && !row.can_share) return <Text size="small">—</Text>;
  const works = link && !link.ended;
  return (
    <div className="flex flex-col items-start gap-1">
      {works ? (
        <a href={link.url} target="_blank" rel="noreferrer" className={LINK}>
          {t({ en: "Open link", bn: "লিংক খুলুন" })}
        </a>
      ) : (
        <Text size="small">
          {link
            ? t({ en: "Link has ended", bn: "লিংকের মেয়াদ শেষ" })
            : t({ en: "No link", bn: "লিংক নেই" })}
        </Text>
      )}
      {works && link.ends_at && (
        <Text size="xsmall" className="text-ui-fg-subtle">
          {t({
            en: `Works until ${shortDate(link.ends_at, lang)}`,
            bn: `${shortDate(link.ends_at, lang)} পর্যন্ত চলবে`,
          })}
        </Text>
      )}
      {canEdit &&
        (works ? (
          <Button
            size="small"
            variant="secondary"
            aria-label={t({
              en: `Withdraw link of ${row.number}`,
              bn: `${row.number}-এর লিংক বন্ধ করুন`,
            })}
            disabled={withdraw.isPending}
            onClick={() => void askWithdraw()}
          >
            {t({ en: "Withdraw link", bn: "লিংক বন্ধ করুন" })}
          </Button>
        ) : (
          row.can_share && (
            <Button
              size="small"
              variant="secondary"
              aria-label={t({
                en: `Make a new link for ${row.number}`,
                bn: `${row.number}-এর নতুন লিংক তৈরি করুন`,
              })}
              disabled={create.isPending}
              onClick={() => create.mutate()}
            >
              {t({ en: "Make a new link", bn: "নতুন লিংক তৈরি করুন" })}
            </Button>
          )
        ))}
    </div>
  );
}

export function QuotationsTable({ contacts, canEdit }: { contacts: boolean; canEdit: boolean }) {
  const { lang, t } = useLang();
  const [status, setStatus] = useState<QuotationStatus | "all">("all");
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const q = useQuery({
    queryKey: ["demand", "quotations", status, search, offset],
    queryFn: () =>
      apiGet<{ quotations: Quotation[]; count: number }>("/admin/quotations", {
        status: status === "all" ? undefined : status,
        q: search,
        limit: PAGE,
        offset,
      }),
  });
  const count = q.data?.count ?? 0;

  return (
    <>
      <div className="flex flex-wrap gap-2 px-6 py-3">
        <Select
          value={status}
          onValueChange={(v) => {
            setStatus(v as QuotationStatus | "all");
            setOffset(0);
          }}
        >
          <Select.Trigger className="w-48" aria-label={t({ en: "Status", bn: "স্ট্যাটাস" })}>
            <Select.Value />
          </Select.Trigger>
          <Select.Content>
            <Select.Item value="all">{t({ en: "All statuses", bn: "সব স্ট্যাটাস" })}</Select.Item>
            {(Object.keys(QUOTATION_STATUS) as QuotationStatus[]).map((s) => (
              <Select.Item key={s} value={s}>
                {t(QUOTATION_STATUS[s].label)}
              </Select.Item>
            ))}
          </Select.Content>
        </Select>
        <SearchInput
          size="small"
          className="w-64"
          placeholder={t({ en: "Search quotation number", bn: "কোটেশন নম্বর খুঁজুন" })}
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
        <ScrollTable label={{ en: "Quotations", bn: "কোটেশন" }}>
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>{t({ en: "Quotation", bn: "কোটেশন" })}</Table.HeaderCell>
              {contacts && (
                <Table.HeaderCell>{t({ en: "Customer", bn: "গ্রাহক" })}</Table.HeaderCell>
              )}
              <Table.HeaderCell>{t({ en: "Total", bn: "মোট" })}</Table.HeaderCell>
              <Table.HeaderCell>{t({ en: "Made on", bn: "তৈরির তারিখ" })}</Table.HeaderCell>
              <Table.HeaderCell>{t({ en: "Valid until", bn: "মেয়াদ" })}</Table.HeaderCell>
              <Table.HeaderCell>{t({ en: "Status", bn: "স্ট্যাটাস" })}</Table.HeaderCell>
              <Table.HeaderCell>{t({ en: "Share link", bn: "শেয়ার লিংক" })}</Table.HeaderCell>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {q.data?.quotations.map((row) => (
              <Table.Row key={row.id}>
                <Table.Cell className="max-w-64 whitespace-normal">
                  <Text size="small">{row.number}</Text>
                  <Text size="xsmall" className="text-ui-fg-subtle">
                    {row.title}
                  </Text>
                </Table.Cell>
                {contacts && (
                  <Table.Cell>
                    <div className="flex flex-col">
                      <Text size="small">
                        {[row.customer?.first_name, row.customer?.last_name]
                          .filter(Boolean)
                          .join(" ") || "—"}
                      </Text>
                      {row.customer?.phone && (
                        <a href={`tel:${row.customer.phone}`} className={LINK}>
                          {row.customer.phone}
                        </a>
                      )}
                      {row.customer?.email && (
                        <Text size="xsmall" className="text-ui-fg-subtle">
                          {row.customer.email}
                        </Text>
                      )}
                    </div>
                  </Table.Cell>
                )}
                <Table.Cell>{formatTaka(row.total)}</Table.Cell>
                <Table.Cell>{shortDate(row.quoted_at, lang)}</Table.Cell>
                <Table.Cell>{shortDay(row.expires_at, lang)}</Table.Cell>
                <Table.Cell>
                  <Badge size="2xsmall" color={QUOTATION_STATUS[row.status].color}>
                    {t(QUOTATION_STATUS[row.status].label)}
                  </Badge>
                </Table.Cell>
                <Table.Cell className="py-2">
                  <ShareLink row={row} canEdit={canEdit} />
                </Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </ScrollTable>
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
    </>
  );
}
