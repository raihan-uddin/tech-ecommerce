import { Badge, Button, Table, Text, toast } from "@medusajs/ui";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { PageHeader } from "./notices";
import { shortDate } from "../lib/dates";
import { useLang, type Text as Pair } from "../lib/i18n";
import { useReachablePage } from "../lib/paging";
import { usePermissions } from "../lib/permissions";
import { apiGet, apiPost, errorText } from "../lib/sdk";
import { FilterTabs } from "./filter-tabs";
import { ScrollTable } from "./scroll-table";

// The issues list on SEO Center (issue 529). The report itself is built by the server;
// this screen reads the stored snapshot and can run a new one (`content.publish`).

const PAGE = 50;
const LINK = "text-ui-fg-interactive-hover hover:underline";

const TYPES = [
  "mistaken_noindex",
  "duplicate_title",
  "featured_intro",
  "discontinued",
  "missing_meta",
  "out_of_stock",
  "missing_alt",
] as const;
type IssueType = (typeof TYPES)[number];
type Impact = "high" | "medium" | "low";

type IssueRow = {
  type: IssueType;
  impact: Impact;
  entity: "product" | "category" | "brand";
  id: string;
  label: string;
  edit_path: string;
  alt_path?: string;
  alt_label?: string;
  detail?: string;
};

type IssuesResponse = {
  generated_at: string | null;
  complete: boolean;
  last_outcome: "success" | "incomplete" | "never";
  last_run_at: string | null;
  counts: Record<IssueType, number>;
  total: number;
  count: number;
  limit: number;
  offset: number;
  rows: IssueRow[];
};

type RunResult = {
  generated_at: string | null;
  complete: boolean;
  last_outcome: "success" | "incomplete" | "never";
  last_run_at: string | null;
  counts: Record<IssueType, number>;
  total: number;
};

const TYPE_LABEL: Record<IssueType, Pair> = {
  mistaken_noindex: { en: "Hidden from Google by mistake", bn: "ভুলে Google থেকে লুকানো" },
  duplicate_title: { en: "Duplicate title", bn: "একই টাইটেল" },
  featured_intro: { en: "Featured product, short intro", bn: "ফিচার্ড পণ্য, ছোট ভূমিকা" },
  discontinued: { en: "Discontinued, no successor", bn: "বন্ধ, বিকল্প নেই" },
  missing_meta: { en: "Missing meta description", bn: "মেটা বর্ণনা নেই" },
  out_of_stock: { en: "Out of stock over 60 days", bn: "60 দিনের বেশি স্টক নেই" },
  missing_alt: { en: "Image without alt text", bn: "ছবির অল্ট টেক্সট নেই" },
};

const IMPACT_LABEL: Record<Impact, Pair> = {
  high: { en: "High", bn: "বেশি" },
  medium: { en: "Medium", bn: "মাঝারি" },
  low: { en: "Low", bn: "কম" },
};

const IMPACT_COLOR: Record<Impact, "red" | "orange" | "grey"> = {
  high: "red",
  medium: "orange",
  low: "grey",
};

function detailOf(row: IssueRow): Pair | null {
  if (row.type === "missing_meta") {
    return {
      en: "The page is using the SEO template.",
      bn: "পেজটি SEO টেমপ্লেট ব্যবহার করছে।",
    };
  }
  if (row.type === "duplicate_title" && row.detail) {
    return { en: `Same title: ${row.detail}`, bn: `একই টাইটেল: ${row.detail}` };
  }
  if (row.type === "featured_intro" && row.detail) {
    return {
      en: `${row.detail} words in the English intro.`,
      bn: `ইংরেজি ভূমিকায় ${row.detail}টি শব্দ।`,
    };
  }
  if (row.type === "out_of_stock" && row.detail) {
    return { en: `Out of stock since ${row.detail}.`, bn: `${row.detail} থেকে স্টক নেই।` };
  }
  if (row.type === "missing_alt" && row.detail) {
    return {
      en: `${row.detail} photos have no saved alt text.`,
      bn: `${row.detail}টি ছবির সেভ করা অল্ট টেক্সট নেই।`,
    };
  }
  return null;
}

export function SeoIssuesSection() {
  const { t, lang } = useLang();
  const { can } = usePermissions();
  const qc = useQueryClient();
  const [type, setType] = useState<"all" | IssueType>("all");
  const [offset, setOffset] = useState(0);
  const report = useQuery({
    queryKey: ["seo-issues", type, offset],
    queryFn: () =>
      apiGet<IssuesResponse>("/admin/seo/issues", {
        type: type === "all" ? undefined : type,
        limit: PAGE,
        offset,
      }),
    placeholderData: keepPreviousData,
  });
  // Its last row gone (deleted, moved): back to the last page that has rows (issue 2085).
  useReachablePage(offset, report.data?.count, PAGE, setOffset);
  const run = useMutation({
    mutationFn: () => apiPost<RunResult>("/admin/seo/issues/run", {}),
    onSuccess: (result) => {
      toast.success(
        result.last_outcome === "incomplete"
          ? t({
              en: "The report did not finish. Run it again.",
              bn: "রিপোর্ট শেষ হয়নি। আবার চালান।",
            })
          : t({
              en: `Report ready: ${result.total} issues`,
              bn: `রিপোর্ট তৈরি: ${result.total}টি সমস্যা`,
            }),
      );
      void qc.invalidateQueries({ queryKey: ["seo-issues"] });
    },
    onError: (err) => toast.error(t(errorText(err))),
  });

  const data = report.data;
  const rows = data?.rows ?? [];
  const count = data?.count ?? 0;

  return (
    <>
      <PageHeader
        level="h2"
        langSwitch={false}
        title={{ en: "Issues", bn: "সমস্যা" }}
        help={{
          en: "Pages that need a fix. The report runs every night. Out of stock over 60 days stays at zero until stock tracking is on.",
          bn: "যে পেজগুলো ঠিক করতে হবে। রিপোর্ট প্রতি রাতে চলে। স্টক ট্র্যাকিং চালু না হওয়া পর্যন্ত 60 দিনের বেশি স্টক নেই শূন্য থাকে।",
        }}
        actions={
          can("content.publish") ? (
            <Button size="small" isLoading={run.isPending} onClick={() => run.mutate()}>
              {t({ en: "Run now", bn: "এখন চালান" })}
            </Button>
          ) : undefined
        }
      />
      {data?.last_run_at && (
        <div className="px-6 py-3">
          <Text size="small" className="text-ui-fg-subtle">
            {t({ en: "Last run", bn: "শেষবার" })} {shortDate(data.last_run_at, lang)}
            {data.last_outcome === "incomplete"
              ? t({
                  en: " — this run did not finish.",
                  bn: " — এইবার শেষ হয়নি।",
                })
              : ""}
          </Text>
          {data.last_outcome === "incomplete" && data.generated_at && (
            <Text size="small" className="text-ui-fg-subtle">
              {t({
                en: "The list is from the previous finished report.",
                bn: "তালিকাটি আগের শেষ হওয়া রিপোর্টের।",
              })}
            </Text>
          )}
        </div>
      )}
      <FilterTabs
        value={type}
        onValueChange={(next) => {
          setType(next);
          setOffset(0);
        }}
        tabs={[
          {
            value: "all" as const,
            label: (
              <>
                {t({ en: "All", bn: "সব" })} ({data ? data.total : "…"})
              </>
            ),
          },
          ...TYPES.map((id) => ({
            value: id,
            label: (
              <>
                {t(TYPE_LABEL[id])} ({data ? data.counts[id] : "…"})
              </>
            ),
          })),
        ]}
        lang={lang}
      >
        {report.isError && (
          <div className="px-6 py-4">
            <Text size="small" className="text-ui-fg-error" role="alert">
              {t(errorText(report.error))}
            </Text>
          </div>
        )}
        {data?.last_outcome === "never" && (
          <div className="px-6 py-4">
            <Text size="small" className="text-ui-fg-subtle">
              {t({
                en: "No report yet. Run it to list pages that need a fix.",
                bn: "এখনো কোনো রিপোর্ট নেই। যে পেজগুলো ঠিক করতে হবে, সেগুলো দেখতে এটি চালান।",
              })}
            </Text>
          </div>
        )}
        {data?.last_outcome === "incomplete" && !data.generated_at && (
          <div className="px-6 py-4">
            <Text size="small" className="text-ui-fg-subtle">
              {t({
                en: "The last run did not finish. Run it again.",
                bn: "শেষবার শেষ হয়নি। আবার চালান।",
              })}
            </Text>
          </div>
        )}
        {rows.length > 0 && (
          <ScrollTable label={{ en: "Issues", bn: "সমস্যা" }}>
            <Table.Header>
              <Table.Row>
                <Table.HeaderCell>{t({ en: "Impact", bn: "প্রভাব" })}</Table.HeaderCell>
                <Table.HeaderCell>{t({ en: "Issue", bn: "সমস্যা" })}</Table.HeaderCell>
                <Table.HeaderCell>{t({ en: "Page", bn: "পেজ" })}</Table.HeaderCell>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {rows.map((row) => {
                const detail = detailOf(row);
                return (
                  <Table.Row key={`${row.type}-${row.id}`}>
                    <Table.Cell>
                      <Badge size="2xsmall" color={IMPACT_COLOR[row.impact]}>
                        {t(IMPACT_LABEL[row.impact])}
                      </Badge>
                    </Table.Cell>
                    <Table.Cell className="max-w-80 whitespace-normal">
                      <Text size="small">{t(TYPE_LABEL[row.type])}</Text>
                      {detail && (
                        <Text size="small" className="text-ui-fg-subtle">
                          {t(detail)}
                        </Text>
                      )}
                    </Table.Cell>
                    <Table.Cell className="max-w-80 whitespace-normal">
                      <Link to={row.edit_path} className={LINK}>
                        {row.label}
                      </Link>
                      {row.alt_path && (
                        <>
                          {" · "}
                          <Link to={row.alt_path} className={LINK} title={row.alt_label}>
                            {t({ en: "Show alternatives", bn: "বিকল্প দেখান" })}
                          </Link>
                        </>
                      )}
                    </Table.Cell>
                  </Table.Row>
                );
              })}
            </Table.Body>
          </ScrollTable>
        )}
        {data && data.last_outcome !== "never" && count === 0 && data.generated_at && (
          <div className="px-6 py-4">
            <Text size="small" className="text-ui-fg-subtle">
              {t({ en: "No issues here.", bn: "এখানে কোনো সমস্যা নেই।" })}
            </Text>
          </div>
        )}
        <Table.Pagination
          count={count}
          pageSize={PAGE}
          pageIndex={Math.floor(offset / PAGE)}
          pageCount={Math.max(1, Math.ceil(count / PAGE))}
          canPreviousPage={offset > 0}
          canNextPage={offset + PAGE < count}
          previousPage={() => setOffset(Math.max(0, offset - PAGE))}
          nextPage={() => setOffset(offset + PAGE)}
        />
      </FilterTabs>
    </>
  );
}
