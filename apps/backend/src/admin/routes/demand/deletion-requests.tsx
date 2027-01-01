import { Table, Text } from "@medusajs/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { ScrollTable } from "../../components/scroll-table";
import { shortDate } from "../../lib/dates";
import { useLang } from "../../lib/i18n";
import { useReachablePage } from "../../lib/paging";
import { apiGet, errorText } from "../../lib/sdk";

// Open requests to delete an account (issue 223), the oldest first. The Owner checks the open
// points and erases, or closes the request, on the customer's page (card "Personal data").

const PAGE = 50;

type Row = {
  id: string;
  customer_id: string;
  created_at: string;
  name: string | null;
  phone: string | null;
  email: string | null;
};

export function DeletionRequestsTable({ owner }: { owner: boolean }) {
  const { lang, t } = useLang();
  const [offset, setOffset] = useState(0);
  const q = useQuery({
    queryKey: ["demand", "deletion-requests", offset],
    queryFn: () =>
      apiGet<{ deletion_requests: Row[]; count: number }>("/admin/demand/deletion-requests", {
        limit: PAGE,
        offset,
      }),
  });
  const count = q.data?.count ?? 0;
  // Its last row gone (deleted, moved): back to the last page that has rows (issue 2085).
  useReachablePage(offset, q.data?.count, PAGE, setOffset);
  return (
    <>
      <Text size="small" className="text-ui-fg-subtle px-6 py-3">
        {owner
          ? t({
              en: "Open the customer: the card Personal data shows what is still open, and erases or closes the request.",
              bn: "গ্রাহকের পেজ খুলুন: ব্যক্তিগত তথ্য কার্ডে কী চলমান আছে দেখা যায়, সেখান থেকেই তথ্য মুছুন বা অনুরোধ বন্ধ করুন।",
            })
          : t({
              en: "Only the Owner can delete the data or close a request.",
              bn: "শুধু মালিক তথ্য মুছতে বা অনুরোধ বন্ধ করতে পারেন।",
            })}
      </Text>
      {q.isError ? (
        <Text className="text-ui-fg-error px-6 py-4">{t(errorText(q.error))}</Text>
      ) : q.data && !count ? (
        <Text className="px-6 py-4">
          {t({ en: "No open requests.", bn: "কোনো চলমান অনুরোধ নেই।" })}
        </Text>
      ) : (
        <ScrollTable label={{ en: "Account deletion", bn: "অ্যাকাউন্ট মোছার অনুরোধ" }}>
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>{t({ en: "Customer", bn: "গ্রাহক" })}</Table.HeaderCell>
              <Table.HeaderCell>{t({ en: "Contact", bn: "যোগাযোগ" })}</Table.HeaderCell>
              <Table.HeaderCell>{t({ en: "Asked on", bn: "অনুরোধের তারিখ" })}</Table.HeaderCell>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {q.data?.deletion_requests.map((r) => (
              <Table.Row key={r.id} data-testid="deletion-request-row">
                <Table.Cell>
                  <Link
                    to={`/customers/${r.customer_id}`}
                    className="text-ui-fg-interactive-hover hover:underline"
                  >
                    {r.name ?? t({ en: "Customer", bn: "গ্রাহক" })}
                  </Link>
                </Table.Cell>
                <Table.Cell>{[r.phone, r.email].filter(Boolean).join(" · ") || "—"}</Table.Cell>
                <Table.Cell>{shortDate(r.created_at, lang)}</Table.Cell>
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
