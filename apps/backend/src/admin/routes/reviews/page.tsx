import { defineRouteConfig } from "@medusajs/admin-sdk";
import { ChatBubbleLeftRight } from "@medusajs/icons";
import { Badge, Button, Container, Select, Table, Tabs, Text, Textarea, toast } from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { NoAccess, PageHeader, SearchInput } from "../../components/notices";
import { shortDate } from "../../lib/dates";
import { productHref } from "../../lib/demand";
import { useLang, type Text as Pair } from "../../lib/i18n";
import { usePermissions } from "../../lib/permissions";
import { apiGet, apiPost, errorText } from "../../lib/sdk";

// Reviews and questions moderation (issue 903). Customer text is printed as plain text (React
// escapes it); nothing here renders HTML or turns a link clickable.

type Product = { product_id: string; product_title: string | null };
type Review = Product & {
  id: string;
  author_name: string | null;
  rating: number;
  title: string | null;
  text: string;
  status: "pending" | "approved" | "rejected";
  reply: string | null;
  created_at: string;
};
type Question = Product & {
  id: string;
  author_name: string | null;
  question: string;
  status: "pending" | "published" | "rejected";
  answer: string | null;
  created_at: string;
};

const PAGE = 20;
const STAFF_TEXT_MAX = 2000;
// 13 px links need 4.5:1 (#738).
const LINK = "text-ui-fg-interactive-hover hover:underline";

const STATUS: Record<string, { label: Pair; color: "orange" | "green" | "red" }> = {
  pending: { label: { en: "Waiting", bn: "অপেক্ষমাণ" }, color: "orange" },
  approved: { label: { en: "Approved", bn: "অনুমোদিত" }, color: "green" },
  published: { label: { en: "Answered", bn: "উত্তর দেওয়া হয়েছে" }, color: "green" },
  rejected: { label: { en: "Rejected", bn: "বাতিল" }, color: "red" },
};

function Filters(props: {
  statuses: string[];
  status: string;
  setStatus: (s: string) => void;
  search: string;
  setSearch: (s: string) => void;
}) {
  const { t } = useLang();
  return (
    <div className="flex flex-wrap gap-2 px-6 py-3">
      <Select value={props.status} onValueChange={props.setStatus}>
        <Select.Trigger className="w-48" aria-label={t({ en: "Status", bn: "স্ট্যাটাস" })}>
          <Select.Value />
        </Select.Trigger>
        <Select.Content>
          <Select.Item value="all">{t({ en: "All statuses", bn: "সব স্ট্যাটাস" })}</Select.Item>
          {props.statuses.map((s) => (
            <Select.Item key={s} value={s}>
              {t(STATUS[s]!.label)}
            </Select.Item>
          ))}
        </Select.Content>
      </Select>
      <SearchInput
        size="small"
        className="w-64"
        placeholder={t({ en: "Search text or product", bn: "লেখা বা পণ্য খুঁজুন" })}
        value={props.search}
        onChange={(e) => props.setSearch(e.target.value)}
      />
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

/** One review or question: the customer's text, the staff text box and the actions. */
function Row(props: {
  row: Product & { id: string; author_name: string | null; status: string; created_at: string };
  heading?: string;
  text: string;
  staffText: string | null;
  staffLabel: Pair;
  /** The status the green button sets. */
  accept: { status: string; label: Pair; needsText: boolean };
  save: (body: Record<string, unknown>) => void;
  saving: boolean;
}) {
  const { lang, t } = useLang();
  const { row, accept } = props;
  const [draft, setDraft] = useState(props.staffText ?? "");
  const text = draft.trim();
  const changed = text !== (props.staffText ?? "");
  const field = accept.needsText ? "answer" : "reply";
  const href = productHref(row.product_id);
  const status = STATUS[row.status]!;
  return (
    <div className="flex flex-col gap-2 px-6 py-4" data-testid="moderation-row">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {href ? (
          <Link to={href} className={LINK}>
            {row.product_title ?? row.product_id}
          </Link>
        ) : null}
        <Text size="small" className="text-ui-fg-subtle">
          {row.author_name ?? t({ en: "Customer", bn: "গ্রাহক" })} ·{" "}
          {shortDate(row.created_at, lang)}
        </Text>
        <Badge size="2xsmall" color={status.color}>
          {t(status.label)}
        </Badge>
      </div>
      {props.heading ? (
        <Text size="small" weight="plus">
          {props.heading}
        </Text>
      ) : null}
      <Text size="small" className="whitespace-pre-wrap break-words">
        {props.text}
      </Text>
      <Textarea
        aria-label={t(props.staffLabel)}
        placeholder={t(props.staffLabel)}
        rows={2}
        maxLength={STAFF_TEXT_MAX}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
      />
      <div className="flex flex-wrap gap-2">
        {row.status !== accept.status ? (
          <Button
            size="small"
            disabled={props.saving || (accept.needsText && !text)}
            onClick={() =>
              props.save({ status: accept.status, ...(changed ? { [field]: text || null } : {}) })
            }
          >
            {t(accept.label)}
          </Button>
        ) : null}
        {row.status === accept.status || !accept.needsText ? (
          <Button
            size="small"
            variant="secondary"
            disabled={props.saving || !changed || (accept.needsText && !text)}
            onClick={() => props.save({ [field]: text || null })}
          >
            {t({ en: "Save text", bn: "লেখা সেভ করুন" })}
          </Button>
        ) : null}
        {row.status !== "rejected" ? (
          <Button
            size="small"
            variant="danger"
            disabled={props.saving}
            onClick={() => props.save({ status: "rejected" })}
          >
            {t({ en: "Reject", bn: "বাতিল করুন" })}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function useList<T>(kind: "reviews" | "questions") {
  const { t } = useLang();
  const qc = useQueryClient();
  const [status, setStatusValue] = useState("pending");
  const [search, setSearchValue] = useState("");
  const [offset, setOffset] = useState(0);
  const q = useQuery({
    queryKey: ["moderation", kind, status, search, offset],
    queryFn: () =>
      apiGet<Record<string, T[]> & { count: number }>(`/admin/${kind}`, {
        status: status === "all" ? undefined : status,
        q: search,
        limit: PAGE,
        offset,
      }),
  });
  const update = useMutation({
    mutationFn: (v: { id: string; body: Record<string, unknown> }) =>
      apiPost(`/admin/${kind}/${v.id}`, v.body),
    onSuccess: () => {
      toast.success(t({ en: "Saved", bn: "সেভ হয়েছে" }));
      qc.invalidateQueries({ queryKey: ["moderation", kind] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
  return {
    q,
    rows: q.data?.[kind] ?? [],
    update,
    offset,
    setOffset,
    filters: {
      status,
      search,
      setStatus: (s: string) => {
        setStatusValue(s);
        setOffset(0);
      },
      setSearch: (s: string) => {
        setSearchValue(s);
        setOffset(0);
      },
    },
  };
}

function Empty({ show }: { show: boolean }) {
  const { t } = useLang();
  return show ? (
    <Text size="small" className="text-ui-fg-subtle px-6 py-4">
      {t({ en: "Nothing here.", bn: "এখানে কিছু নেই।" })}
    </Text>
  ) : null;
}

function ReviewList() {
  const { t } = useLang();
  const list = useList<Review>("reviews");
  return (
    <>
      <Filters statuses={["pending", "approved", "rejected"]} {...list.filters} />
      {list.q.isError ? (
        <Text className="text-ui-fg-error px-6 py-4">{t(errorText(list.q.error))}</Text>
      ) : (
        <div className="divide-y">
          {list.rows.map((r) => (
            <Row
              key={`${r.id}:${r.reply ?? ""}`}
              row={r}
              heading={`${"★".repeat(r.rating)}${"☆".repeat(5 - r.rating)} ${r.rating}/5${r.title ? ` · ${r.title}` : ""}`}
              text={r.text}
              staffText={r.reply}
              staffLabel={{
                en: "Public reply from the shop (optional)",
                bn: "দোকানের উত্তর (ঐচ্ছিক)",
              }}
              accept={{
                status: "approved",
                label: { en: "Approve", bn: "অনুমোদন করুন" },
                needsText: false,
              }}
              saving={list.update.isPending}
              save={(body) => list.update.mutate({ id: r.id, body })}
            />
          ))}
          <Empty show={list.q.isSuccess && !list.rows.length} />
        </div>
      )}
      <Pager count={list.q.data?.count ?? 0} offset={list.offset} setOffset={list.setOffset} />
    </>
  );
}

function QuestionList() {
  const { t } = useLang();
  const list = useList<Question>("questions");
  return (
    <>
      <Filters statuses={["pending", "published", "rejected"]} {...list.filters} />
      {list.q.isError ? (
        <Text className="text-ui-fg-error px-6 py-4">{t(errorText(list.q.error))}</Text>
      ) : (
        <div className="divide-y">
          {list.rows.map((r) => (
            <Row
              key={`${r.id}:${r.answer ?? ""}`}
              row={r}
              text={r.question}
              staffText={r.answer}
              staffLabel={{ en: "Answer shown on the product page", bn: "পণ্যের পেজে দেখানো উত্তর" }}
              accept={{
                status: "published",
                label: { en: "Answer and publish", bn: "উত্তর দিয়ে প্রকাশ করুন" },
                needsText: true,
              }}
              saving={list.update.isPending}
              save={(body) => list.update.mutate({ id: r.id, body })}
            />
          ))}
          <Empty show={list.q.isSuccess && !list.rows.length} />
        </div>
      )}
      <Pager count={list.q.data?.count ?? 0} offset={list.offset} setOffset={list.setOffset} />
    </>
  );
}

/** Reviews & questions: approve, reject and reply to reviews; answer customer questions. */
const ReviewsPage = () => {
  const { t } = useLang();
  const { can, isLoading } = usePermissions();
  if (isLoading) return null;
  if (!can("reviews.moderate")) return <NoAccess />;
  return (
    <Container className="divide-y p-0">
      <PageHeader
        title={{ en: "Reviews & questions", bn: "রিভিউ ও প্রশ্ন" }}
        help={{
          en: "New reviews and questions wait here. A review shows on the product page after you approve it; a question shows once you answer it.",
          bn: "নতুন রিভিউ ও প্রশ্ন এখানে জমা হয়। অনুমোদন করলে রিভিউ পণ্যের পেজে দেখায়; উত্তর দিলে প্রশ্ন দেখায়।",
        }}
      />
      <Tabs defaultValue="reviews">
        <Tabs.List className="px-6 pt-3">
          <Tabs.Trigger value="reviews">{t({ en: "Reviews", bn: "রিভিউ" })}</Tabs.Trigger>
          <Tabs.Trigger value="questions">{t({ en: "Questions", bn: "প্রশ্ন" })}</Tabs.Trigger>
        </Tabs.List>
        <Tabs.Content value="reviews">
          <ReviewList />
        </Tabs.Content>
        <Tabs.Content value="questions">
          <QuestionList />
        </Tabs.Content>
      </Tabs>
    </Container>
  );
};

export const config = defineRouteConfig({
  label: "Reviews & questions",
  icon: ChatBubbleLeftRight,
});

export default ReviewsPage;
