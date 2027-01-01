import { defineRouteConfig } from "@medusajs/admin-sdk";
import { ChatBubbleLeftRight } from "@medusajs/icons";
import {
  Badge,
  Button,
  Checkbox,
  Container,
  Label,
  Select,
  Switch,
  Table,
  Tabs,
  Text,
  Textarea,
  toast,
  usePrompt,
} from "@medusajs/ui";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { NoAccess, PageHeader, SearchInput } from "../../components/notices";
import { shortDate } from "../../lib/dates";
import { productHref } from "../../lib/demand";
import { useLang, type Text as Pair } from "../../lib/i18n";
import { useReachablePage } from "../../lib/paging";
import { usePermissions } from "../../lib/permissions";
import {
  CHANGED_TEXT,
  isReviewChanged,
  pressProps,
  stillTicked,
  useHeld,
  useSettling,
  useUnansweredQuestions,
} from "../../lib/reviews";
import { apiDelete, apiGet, apiPost, errorText } from "../../lib/sdk";

// Reviews and questions moderation (issue 903). Customer text is printed as plain text (React
// escapes it); nothing here renders HTML or turns a link clickable. Issue 326 adds the bulk
// approve bar, Hide, Delete, Block customer and the blocked customers tab; issue 327 "Answer as",
// "Show in product FAQ" and the count of unanswered questions. Issue 427: every save sends the
// version of the row that was read, so one changed meanwhile is refused, and typed text is kept.

type Product = {
  product_id: string;
  product_title: string | null;
  author_blocked?: boolean;
  /** The name shown here is an email, a phone or an id: customers do not see it (issue 1736). */
  author_hidden?: boolean;
};
type Review = Product & {
  id: string;
  author_name: string | null;
  rating: number;
  title: string | null;
  text: string;
  status: "pending" | "approved" | "rejected" | "hidden";
  reply: string | null;
  created_at: string;
  updated_at: string;
};
type Question = Product & {
  id: string;
  author_name: string | null;
  question: string;
  status: "pending" | "published" | "rejected" | "hidden";
  answer: string | null;
  /** The staff name customers see with the answer; null = the shop (issues 327, 1736). */
  answered_by: string | null;
  show_in_faq: boolean;
  created_at: string;
  updated_at: string;
};
/** The names an answer saved now can get (issue 1736); `staff` null = none that can be shown. */
type AnswerNames = { shop: Pair; staff: string | null };

/** One save of a row: the version it was read at, and what the row does with the answer. */
type Save = {
  version: string;
  body: Record<string, unknown>;
  done: () => void;
  /** Changed meanwhile, nothing saved; the list has been read again. */
  refused: () => void;
};

type Block = { id: string; customer_id: string; customer_name: string | null; created_at: string };

const PAGE = 20;
/** Reviews approved in one go (the backend's limit). */
const BULK_MAX = 10;
const STAFF_TEXT_MAX = 2000;
// 13 px links need 4.5:1 (#738).
const LINK = "text-ui-fg-interactive-hover hover:underline";

const STATUS: Record<string, { label: Pair; color: "orange" | "green" | "red" | "grey" }> = {
  pending: { label: { en: "Waiting", bn: "অপেক্ষমাণ" }, color: "orange" },
  approved: { label: { en: "Approved", bn: "অনুমোদিত" }, color: "green" },
  published: { label: { en: "Answered", bn: "উত্তর দেওয়া হয়েছে" }, color: "green" },
  rejected: { label: { en: "Rejected", bn: "বাতিল" }, color: "red" },
  hidden: { label: { en: "Hidden", bn: "লুকানো" }, color: "grey" },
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
  row: Product & {
    id: string;
    author_name: string | null;
    status: string;
    created_at: string;
    updated_at: string;
  };
  /** It left the list while text was being typed for it: only the text is still of use. */
  gone: boolean;
  /** Unsaved text begins (true) or ends. */
  hold: (typed: boolean) => void;
  heading?: string;
  text: string;
  staffText: string | null;
  staffLabel: Pair;
  /** The status the green button sets. */
  accept: { status: string; label: Pair; needsText: boolean };
  save: (save: Save) => void;
  /** Deletes for good; absent for a role that may not. */
  remove?: (save: Omit<Save, "body">) => void;
  /** Blocks the author; absent for a role that may not. */
  block?: () => void;
  /** The bulk-approve tick box; absent when the row cannot be ticked. */
  select?: { checked: boolean; disabled: boolean; toggle: (on: boolean) => void };
  /** Controls of one kind of row, between the text box and the buttons. */
  extra?: (save: (body: Record<string, unknown>, settled?: () => void) => void) => React.ReactNode;
  /** Something besides the text waits to be saved with it: "Save text" is offered. */
  dirty?: boolean;
  saving: boolean;
  /** The rows have just changed (`useSettling`). */
  settling: boolean;
}) {
  const { lang, t } = useLang();
  const prompt = usePrompt();
  const { row, accept, settling } = props;
  const field = accept.needsText ? "answer" : "reply";
  const confirm = async (title: Pair, description: Pair, confirmText: Pair, run: () => void) => {
    const ok = await prompt({
      title: t(title),
      description: t(description),
      confirmText: t(confirmText),
      cancelText: t({ en: "Cancel", bn: "বাতিল" }),
    });
    if (ok) run();
  };
  // What is typed, and the version of the row it was typed for; null = nothing typed.
  const [draft, setDraft] = useState<string | null>(null);
  const [base, setBase] = useState<string | null>(null);
  const [refused, setRefused] = useState(false);
  const text = (draft ?? props.staffText ?? "").trim();
  const changed = draft !== null && text !== (props.staffText ?? "");
  const { hold } = props;
  useEffect(() => hold(changed), [changed]);
  const drop = () => {
    setDraft(null);
    setBase(null);
    setRefused(false);
  };
  const answer = (drops: boolean): Omit<Save, "body"> => ({
    version: base ?? row.updated_at,
    done: () => {
      if (drops) drop();
      else setBase(null);
    },
    refused: () => {
      setBase(null);
      setRefused(true);
    },
  });
  const save = (body: Record<string, unknown>, settled?: () => void) => {
    const then = answer("status" in body || field in body);
    const both = (run: () => void) => () => {
      run();
      settled?.();
    };
    props.save({ ...then, body, done: both(then.done), refused: both(then.refused) });
  };
  /** Takes the row off the page; unsaved text on it would be lost, so that is asked first. */
  const close = (status: string) => {
    if (!changed) return save({ status });
    void confirm(
      { en: "Drop what you typed?", bn: "যা লিখেছেন তা বাদ দেবেন?" },
      {
        en: "Your text is not saved and will be lost.",
        bn: "আপনার লেখা সেভ করা হয়নি, তা হারিয়ে যাবে।",
      },
      { en: "Drop it", bn: "বাদ দিন" },
      () => save({ status }),
    );
  };
  const href = productHref(row.product_id);
  const status = STATUS[row.status]!;
  return (
    <div className="flex flex-col gap-2 px-6 py-4" data-testid="moderation-row">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {props.select ? (
          <Checkbox
            aria-label={t({ en: "Select this review", bn: "এই রিভিউ নির্বাচন করুন" })}
            checked={props.select.checked}
            disabled={props.select.disabled}
            onCheckedChange={(v) => props.select!.toggle(v === true)}
          />
        ) : null}
        {href ? (
          <Link to={href} className={LINK}>
            {row.product_title ?? row.product_id}
          </Link>
        ) : null}
        <Text size="small" className="text-ui-fg-subtle">
          {row.author_name ?? t({ en: "Customer", bn: "ক্রেতা" })} ·{" "}
          {shortDate(row.created_at, lang)}
        </Text>
        {row.author_hidden ? (
          <Text size="small" className="text-ui-fg-muted" data-testid="author-hidden">
            {t({
              en: "Name hidden on the site: customers will see “Customer”",
              bn: "সাইটে নামটি দেখানো হয় না: গ্রাহকরা দেখবেন “ক্রেতা”",
            })}
          </Text>
        ) : null}
        <Badge size="2xsmall" color={status.color}>
          {t(status.label)}
        </Badge>
        {row.author_blocked ? (
          <Badge size="2xsmall" color="red">
            {t({ en: "Customer blocked", bn: "গ্রাহক ব্লক করা" })}
          </Badge>
        ) : null}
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
        value={draft ?? props.staffText ?? ""}
        onChange={(e) => {
          setDraft(e.target.value);
          setBase(base ?? row.updated_at);
        }}
      />
      {/* After a refusal the box still holds the typed text: this is the text saved by then. */}
      {refused && changed && props.staffText ? (
        <Text size="small" className="whitespace-pre-wrap break-words" data-testid="saved-now">
          {t({ en: "The saved text is now:", bn: "সেভ করা লেখাটি এখন এরকম:" })} {props.staffText}
        </Text>
      ) : null}
      {props.gone ? (
        <div className="flex flex-wrap items-center gap-2" role="alert">
          <Text size="small" className="text-ui-fg-error">
            {t({
              en: "This left the list meanwhile, so your text is not saved. Copy it if you still need it.",
              bn: "এর মধ্যে এটি তালিকা থেকে চলে গেছে, তাই আপনার লেখা সেভ হয়নি। দরকার হলে কপি করে রাখুন।",
            })}
          </Text>
          <Button size="small" variant="secondary" onClick={drop}>
            {t({ en: "Drop my text", bn: "আমার লেখা বাদ দিন" })}
          </Button>
        </div>
      ) : (
        <>
          {props.extra?.(save)}
          <div className="flex flex-wrap gap-2">
            {row.status !== accept.status ? (
              <Button
                size="small"
                disabled={props.saving || (accept.needsText && !text)}
                {...pressProps(settling, () =>
                  save({ status: accept.status, ...(changed ? { [field]: text || null } : {}) }),
                )}
              >
                {t(row.status === "hidden" ? { en: "Show again", bn: "আবার দেখান" } : accept.label)}
              </Button>
            ) : null}
            {row.status === accept.status || !accept.needsText ? (
              <Button
                size="small"
                variant="secondary"
                disabled={props.saving || (!changed && !props.dirty) || (accept.needsText && !text)}
                {...pressProps(settling, () => save({ [field]: text || null }))}
              >
                {t({ en: "Save text", bn: "লেখা সেভ করুন" })}
              </Button>
            ) : null}
            {row.status === accept.status ? (
              <Button
                size="small"
                variant="secondary"
                disabled={props.saving}
                {...pressProps(settling, () => close("hidden"))}
              >
                {t({ en: "Hide", bn: "লুকান" })}
              </Button>
            ) : null}
            {row.status === "pending" || row.status === accept.status ? (
              <Button
                size="small"
                variant="danger"
                disabled={props.saving}
                {...pressProps(settling, () => close("rejected"))}
              >
                {t({ en: "Reject", bn: "বাতিল করুন" })}
              </Button>
            ) : null}
            {props.remove ? (
              <Button
                size="small"
                variant="danger"
                disabled={props.saving}
                {...pressProps(
                  settling,
                  () =>
                    void confirm(
                      { en: "Delete this for good?", bn: "এটি স্থায়ীভাবে মুছে ফেলবেন?" },
                      {
                        en: "It leaves the shop and this list, and cannot be brought back. To take it off the page and keep it, use Hide.",
                        bn: "এটি শপ ও এই তালিকা থেকে চলে যাবে, আর ফেরানো যাবে না। পেজ থেকে সরিয়ে রেখে দিতে চাইলে “লুকান” ব্যবহার করুন।",
                      },
                      { en: "Delete", bn: "মুছে ফেলুন" },
                      () => props.remove!(answer(true)),
                    ),
                )}
              >
                {t({ en: "Delete", bn: "মুছে ফেলুন" })}
              </Button>
            ) : null}
            {props.block && !row.author_blocked ? (
              <Button
                size="small"
                variant="transparent"
                disabled={props.saving}
                {...pressProps(
                  settling,
                  () =>
                    void confirm(
                      { en: "Block this customer?", bn: "এই গ্রাহককে ব্লক করবেন?" },
                      {
                        en: "They can no longer write reviews or ask questions. What they already sent stays here. You can unblock them under Blocked customers.",
                        bn: "তিনি আর রিভিউ লিখতে বা প্রশ্ন করতে পারবেন না। আগে যা পাঠিয়েছেন তা এখানে থাকবে। “ব্লক করা গ্রাহক” থেকে ব্লক তুলে নেওয়া যায়।",
                      },
                      { en: "Block", bn: "ব্লক করুন" },
                      props.block!,
                    ),
                )}
              >
                {t({ en: "Block customer", bn: "গ্রাহককে ব্লক করুন" })}
              </Button>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}

function useList<T extends { id: string; updated_at: string }>(kind: "reviews" | "questions") {
  const { t } = useLang();
  const { can } = usePermissions();
  const qc = useQueryClient();
  const [status, setStatusValue] = useState("pending");
  const [search, setSearchValue] = useState("");
  const [offset, setOffset] = useState(0);
  const q = useQuery({
    queryKey: ["moderation", kind, status, search, offset],
    queryFn: () =>
      apiGet<Record<string, T[]> & { count: number; answer_names?: AnswerNames }>(
        `/admin/${kind}`,
        {
          status: status === "all" ? undefined : status,
          q: search,
          limit: PAGE,
          offset,
        },
      ),
  });
  // Its last row gone (deleted, moved): back to the last page that has rows (issue 2085).
  useReachablePage(offset, q.data?.count, PAGE, setOffset);
  const reload = () => qc.invalidateQueries({ queryKey: ["moderation", kind] });
  const failed = async (e: unknown, refused: () => void) => {
    if (!isReviewChanged(e)) return void toast.error(t(errorText(e)));
    toast.error(t(CHANGED_TEXT[kind]));
    await reload();
    refused();
  };
  const update = useMutation({
    mutationFn: ({ id, body, version }: Save & { id: string }) =>
      apiPost(`/admin/${kind}/${id}`, { ...body, expected_version: version }),
    onSuccess: async (_, { body, done }) => {
      toast.success(t({ en: "Saved", bn: "সেভ হয়েছে" }));
      // A row that may leave the list now has nothing unsaved left.
      if ("status" in body) done();
      await reload();
      done();
    },
    onError: (e, { refused }) => failed(e, refused),
  });
  const remove = useMutation({
    mutationFn: ({ id, version }: Omit<Save, "body"> & { id: string }) =>
      apiDelete(`/admin/${kind}/${id}?expected_version=${encodeURIComponent(version)}`),
    onSuccess: async (_, { done }) => {
      toast.success(t({ en: "Deleted", bn: "মুছে ফেলা হয়েছে" }));
      done();
      await reload();
    },
    onError: (e, { refused }) => failed(e, refused),
  });
  // A block shows on the customer's reviews and questions alike, and in the blocked tab.
  const block = useMutation({
    mutationFn: (id: string) =>
      apiPost("/admin/review-blocks", { [kind === "reviews" ? "review_id" : "question_id"]: id }),
    onSuccess: () => {
      toast.success(t({ en: "Customer blocked", bn: "গ্রাহককে ব্লক করা হয়েছে" }));
      qc.invalidateQueries({ queryKey: ["moderation"] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
  const rows = q.data?.[kind] ?? [];
  const { release, ...held } = useHeld<T>(rows);
  const settling = useSettling(rows);
  return {
    q,
    rows,
    ...held,
    answerNames: q.data?.answer_names,
    update,
    saving: update.isPending || remove.isPending || block.isPending,
    settling,
    // The server decides (route table); these only hide what a role cannot do.
    remove: can("content.publish") ? remove.mutate : undefined,
    block: can("customers.view") ? (id: string) => block.mutate(id) : undefined,
    offset,
    setOffset: (n: number) => {
      release();
      setOffset(n);
    },
    filters: {
      status,
      search,
      setStatus: (s: string) => {
        release();
        setStatusValue(s);
        setOffset(0);
      },
      setSearch: (s: string) => {
        release();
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
  const qc = useQueryClient();
  const list = useList<Review>("reviews");
  // Ticked reviews with their version, of the ones on screen that are not approved yet (at most
  // 10). One that changed since it was ticked has to be read, and ticked, again.
  const [ticked, setTicked] = useState<Record<string, string>>({});
  const open = list.rows.filter((r) => r.status !== "approved");
  const selected = stillTicked(ticked, open);
  const count = Object.keys(selected).length;
  const firstOpen = open.slice(0, BULK_MAX);
  const allTicked = firstOpen.length > 0 && firstOpen.every((r) => selected[r.id]);
  const approve = useMutation({
    mutationFn: (versions: Record<string, string>) =>
      apiPost<{ approved: number; results: { id: string; ok: boolean; code?: string }[] }>(
        "/admin/reviews/bulk/approve",
        { ids: Object.keys(versions), expected_versions: versions },
      ),
    onSuccess: ({ approved, results }, versions) => {
      const changed = results.filter((r) => r.code === "review_changed").length;
      const failed = results.length - approved - changed;
      if (approved) {
        toast.success(t({ en: `${approved} approved`, bn: `${approved}টি অনুমোদিত` }));
      }
      if (changed) {
        toast.error(
          t({
            en: `${changed} not approved: changed meanwhile. Read them again, then decide.`,
            bn: `${changed}টি অনুমোদন করা হয়নি: এর মধ্যে বদলানো হয়েছে। আবার পড়ে দেখুন, তারপর সিদ্ধান্ত নিন।`,
          }),
        );
      }
      if (failed) {
        toast.error(
          t({
            en: `${failed} could not be approved. They are still ticked: try again.`,
            bn: `${failed}টি অনুমোদন করা যায়নি। সেগুলো নির্বাচিত আছে: আবার চেষ্টা করুন।`,
          }),
        );
      }
      setTicked(
        Object.fromEntries(
          results
            .filter((r) => !r.ok && r.code !== "review_changed")
            .map((r) => [r.id, versions[r.id]!]),
        ),
      );
      return qc.invalidateQueries({ queryKey: ["moderation", "reviews"] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
  const busy = list.saving || approve.isPending;
  return (
    <>
      <Filters statuses={["pending", "approved", "rejected", "hidden"]} {...list.filters} />
      {open.length ? (
        <div className="flex flex-wrap items-center gap-3 px-6 pb-3" data-testid="bulk-bar">
          <Checkbox
            id="reviews-select-all"
            checked={allTicked}
            disabled={busy}
            onCheckedChange={(v) =>
              setTicked(
                v === true ? Object.fromEntries(firstOpen.map((r) => [r.id, r.updated_at])) : {},
              )
            }
          />
          <Label htmlFor="reviews-select-all" size="small">
            {t({
              en: `Select the reviews on this page (up to ${BULK_MAX})`,
              bn: "এই পেজের রিভিউগুলো নির্বাচন করুন (সর্বোচ্চ 10টি)",
            })}
          </Label>
          <Button
            size="small"
            disabled={busy || !count}
            {...pressProps(list.settling, () => approve.mutate(selected))}
          >
            {t({
              en: `Approve selected (${count})`,
              bn: `নির্বাচিতগুলো অনুমোদন করুন (${count})`,
            })}
          </Button>
        </div>
      ) : null}
      {list.q.isError ? (
        <Text className="text-ui-fg-error px-6 py-4">{t(errorText(list.q.error))}</Text>
      ) : null}
      {list.q.isError && !list.q.data ? null : (
        <div className="divide-y">
          {list.shown.map(({ row: r, gone }) => (
            <Row
              key={r.id}
              row={r}
              gone={gone}
              hold={(typed) => list.hold(r.id, typed ? r : null)}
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
              saving={busy}
              settling={list.settling}
              save={(save) => list.update.mutate({ id: r.id, ...save })}
              remove={list.remove && ((save) => list.remove!({ id: r.id, ...save }))}
              block={list.block && (() => list.block!(r.id))}
              select={
                gone || r.status === "approved"
                  ? undefined
                  : {
                      checked: !!selected[r.id],
                      disabled: busy || (!selected[r.id] && count >= BULK_MAX),
                      toggle: (on) => {
                        const next = { ...selected };
                        if (on) next[r.id] = r.updated_at;
                        else delete next[r.id];
                        setTicked(next);
                      },
                    }
              }
            />
          ))}
          <Empty show={list.q.isSuccess && !list.q.data?.count && !list.shown.length} />
        </div>
      )}
      <Pager count={list.q.data?.count ?? 0} offset={list.offset} setOffset={list.setOffset} />
    </>
  );
}

/**
 * One question (issue 327): "Answer as" picks the name the product page shows with the answer
 * (the shop, or the staff member who is signed in), and "Show in product FAQ" puts an answered
 * question in the product's FAQ block.
 */
function QuestionRow(props: {
  question: Question;
  gone: boolean;
  hold: (typed: boolean) => void;
  names?: AnswerNames;
  saving: boolean;
  /** The rows have just changed (`useSettling`). */
  settling: boolean;
  save: (save: Save) => void;
  remove?: (save: Omit<Save, "body">) => void;
  block?: () => void;
}) {
  const { t } = useLang();
  const { question: r } = props;
  // What is picked until it is saved; null = nothing picked.
  const [picked, setPicked] = useState<string | null>(null);
  const answerAs = picked ?? (r.answered_by ? "staff" : "shop");
  const published = r.status === "published";
  // "My name" chosen on an answer that is saved under the shop's name: it waits for Save text.
  const nameWaits = !!r.answer && !r.answered_by && answerAs === "staff";
  // The name customers read with the answer saved from here (issue 1736); null = none can be shown.
  const publicName = answerAs === "staff" ? props.names?.staff : props.names && t(props.names.shop);
  return (
    <Row
      row={r}
      gone={props.gone}
      hold={props.hold}
      dirty={nameWaits}
      text={r.question}
      staffText={r.answer}
      staffLabel={{ en: "Answer shown on the product page", bn: "পণ্যের পেজে দেখানো উত্তর" }}
      accept={{
        status: "published",
        label: { en: "Answer and publish", bn: "উত্তর দিয়ে প্রকাশ করুন" },
        needsText: true,
      }}
      saving={props.saving}
      settling={props.settling}
      // The name goes with the answer it is given for.
      save={(save) =>
        props.save(
          "answer" in save.body
            ? {
                ...save,
                body: { ...save.body, answer_as: answerAs },
                done: () => {
                  save.done();
                  setPicked(null);
                },
                // The text stays with the name it was written under, whoever answered meanwhile.
                refused: () => {
                  save.refused();
                  setPicked(answerAs);
                },
              }
            : save,
        )
      }
      remove={props.remove}
      block={props.block}
      extra={(save) => (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Label htmlFor={`answer-as-${r.id}`} size="small">
              {t({ en: "Answer as", bn: "যার নামে উত্তর" })}
            </Label>
            <Select
              size="small"
              value={answerAs}
              disabled={props.saving}
              onValueChange={(v) => {
                setPicked(v);
                // Back to the shop's name: saved at once. Your own name goes on with the answer
                // you save, never onto an answer as it stands.
                if (r.answer && r.answered_by && v === "shop") {
                  save({ answer_as: v }, () => setPicked(null));
                }
              }}
            >
              <Select.Trigger id={`answer-as-${r.id}`} className="w-44">
                <Select.Value />
              </Select.Trigger>
              <Select.Content>
                <Select.Item value="shop">{t({ en: "The shop", bn: "দোকান" })}</Select.Item>
                <Select.Item value="staff">{t({ en: "My name", bn: "আমার নাম" })}</Select.Item>
              </Select.Content>
            </Select>
            {nameWaits ? (
              <Text size="small" className="text-ui-fg-subtle">
                {t({
                  en: "Check the answer, then press Save text: your name is shown with it.",
                  bn: "উত্তরটি দেখে “লেখা সেভ করুন” চাপুন: আপনার নাম এর সাথে দেখাবে।",
                })}
              </Text>
            ) : r.answer && r.answered_by ? (
              <Text size="small" className="text-ui-fg-subtle">
                {t({
                  en: `Now shown as ${r.answered_by}`,
                  bn: `এখন ${r.answered_by} নামে দেখাচ্ছে`,
                })}
              </Text>
            ) : null}
            {publicName ? (
              <Text size="small" className="text-ui-fg-subtle" data-testid="public-answer-name">
                {t({
                  en: `Customers will see: ${publicName}`,
                  bn: `গ্রাহকরা দেখবেন: ${publicName}`,
                })}
              </Text>
            ) : props.names && answerAs === "staff" ? (
              <Text size="small" className="text-ui-fg-error" data-testid="public-answer-name">
                {t({
                  en: "Your profile has no name that can be shown. Add your name there (not an email address), or answer as the shop.",
                  bn: "আপনার প্রোফাইলে দেখানোর মতো নাম নেই। সেখানে নাম দিন (ইমেইল নয়), অথবা দোকানের নামে উত্তর দিন।",
                })}
              </Text>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            <Switch
              className="shrink-0"
              id={`faq-${r.id}`}
              checked={r.show_in_faq}
              disabled={props.saving || !published}
              aria-disabled={props.settling || undefined}
              onCheckedChange={(v) => {
                if (!props.settling) save({ show_in_faq: v });
              }}
            />
            <Label htmlFor={`faq-${r.id}`} size="small">
              {t({ en: "Show in product FAQ", bn: "পণ্যের FAQ-তে দেখান" })}
            </Label>
          </div>
        </div>
      )}
    />
  );
}

function QuestionList() {
  const { t } = useLang();
  const list = useList<Question>("questions");
  return (
    <>
      <Filters statuses={["pending", "published", "rejected", "hidden"]} {...list.filters} />
      {list.q.isError ? (
        <Text className="text-ui-fg-error px-6 py-4">{t(errorText(list.q.error))}</Text>
      ) : null}
      {list.q.isError && !list.q.data ? null : (
        <div className="divide-y">
          {list.shown.map(({ row: r, gone }) => (
            <QuestionRow
              key={r.id}
              question={r}
              gone={gone}
              hold={(typed) => list.hold(r.id, typed ? r : null)}
              names={list.answerNames}
              saving={list.saving}
              settling={list.settling}
              save={(save) => list.update.mutate({ id: r.id, ...save })}
              remove={list.remove && ((save) => list.remove!({ id: r.id, ...save }))}
              block={list.block && (() => list.block!(r.id))}
            />
          ))}
          <Empty show={list.q.isSuccess && !list.q.data?.count && !list.shown.length} />
        </div>
      )}
      <Pager count={list.q.data?.count ?? 0} offset={list.offset} setOffset={list.setOffset} />
    </>
  );
}

/** Customers who may not write reviews or questions (issue 326), with Unblock. */
function BlockedList() {
  const { lang, t } = useLang();
  const qc = useQueryClient();
  const prompt = usePrompt();
  const [offset, setOffset] = useState(0);
  const q = useQuery({
    queryKey: ["moderation", "blocks", offset],
    queryFn: () =>
      apiGet<{ blocks: Block[]; count: number }>("/admin/review-blocks", { limit: PAGE, offset }),
    placeholderData: keepPreviousData,
  });
  const unblock = useMutation({
    mutationFn: (id: string) => apiDelete(`/admin/review-blocks/${id}`),
    onSuccess: () => {
      toast.success(t({ en: "Unblocked", bn: "ব্লক তুলে নেওয়া হয়েছে" }));
      qc.invalidateQueries({ queryKey: ["moderation"] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
  const confirmUnblock = async (b: Block) => {
    const ok = await prompt({
      title: t({ en: "Unblock this customer?", bn: "এই গ্রাহকের ব্লক তুলে নেবেন?" }),
      description: t({
        en: "They can write reviews and ask questions again.",
        bn: "তিনি আবার রিভিউ লিখতে ও প্রশ্ন করতে পারবেন।",
      }),
      confirmText: t({ en: "Unblock", bn: "ব্লক তুলে নিন" }),
      cancelText: t({ en: "Cancel", bn: "বাতিল" }),
    });
    if (ok) unblock.mutate(b.id);
  };
  const blocks = q.data?.blocks ?? [];
  const count = q.data?.count ?? 0;
  // The last row of a later page was unblocked: go back to a page that has rows.
  useReachablePage(offset, q.data?.count, PAGE, setOffset);
  if (q.isError) return <Text className="text-ui-fg-error px-6 py-4">{t(errorText(q.error))}</Text>;
  return (
    <div className="divide-y" data-testid="blocked-customers">
      <Text size="small" className="text-ui-fg-subtle px-6 py-3">
        {t({
          en: "These customers cannot write reviews or ask questions. They are not told why. What they sent before stays in the lists.",
          bn: "এই গ্রাহকরা রিভিউ লিখতে বা প্রশ্ন করতে পারেন না। কেন ব্লক করা হয়েছে, তা তাঁদের জানানো হয় না। আগে যা পাঠিয়েছেন তা তালিকায় থাকে।",
        })}
      </Text>
      {blocks.map((b) => (
        <div key={b.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-6 py-3">
          <Link to={`/customers/${b.customer_id}`} className={LINK}>
            {b.customer_name ?? t({ en: "Customer", bn: "গ্রাহক" })}
          </Link>
          <Text size="small" className="text-ui-fg-subtle">
            {t({ en: "Blocked", bn: "ব্লক করা হয়েছে" })} · {shortDate(b.created_at, lang)}
          </Text>
          <Button
            size="small"
            variant="secondary"
            className="ml-auto"
            disabled={unblock.isPending}
            onClick={() => confirmUnblock(b)}
          >
            {t({ en: "Unblock", bn: "ব্লক তুলে নিন" })}
          </Button>
        </div>
      ))}
      <Empty show={q.isSuccess && !count} />
      <Pager count={count} offset={offset} setOffset={setOffset} />
    </div>
  );
}

/** Reviews & questions: approve, reject and reply to reviews; answer customer questions. */
const ReviewsPage = () => {
  const { t } = useLang();
  const { can, isLoading } = usePermissions();
  const moderates = can("reviews.moderate");
  // Questions waiting for an answer (issue 327); the menu link shows the same number.
  const unanswered = useUnansweredQuestions(moderates);
  if (isLoading) return null;
  if (!moderates) return <NoAccess />;
  const seesBlocked = can("customers.view");
  return (
    <Container className="divide-y p-0">
      <PageHeader
        title={{ en: "Reviews & questions", bn: "রিভিউ ও প্রশ্ন" }}
        help={{
          en: "New reviews and questions wait here. A review shows on the product page after you approve it; a question shows once you answer it. Hide takes one off the page and keeps it; Delete removes it for good.",
          bn: "নতুন রিভিউ ও প্রশ্ন এখানে জমা হয়। অনুমোদন করলে রিভিউ পণ্যের পেজে দেখায়; উত্তর দিলে প্রশ্ন দেখায়। “লুকান” পেজ থেকে সরিয়ে রেখে দেয়; “মুছে ফেলুন” স্থায়ীভাবে মুছে দেয়।",
        }}
      />
      <Tabs defaultValue="reviews">
        <Tabs.List className="flex-wrap px-6 pt-3">
          <Tabs.Trigger value="reviews">{t({ en: "Reviews", bn: "রিভিউ" })}</Tabs.Trigger>
          <Tabs.Trigger value="questions" className="gap-2">
            {t({ en: "Questions", bn: "প্রশ্ন" })}
            {unanswered ? (
              <Badge
                size="2xsmall"
                color="orange"
                data-testid="unanswered-count"
                title={t({ en: "Waiting for an answer", bn: "উত্তরের অপেক্ষায়" })}
              >
                {unanswered}
              </Badge>
            ) : null}
          </Tabs.Trigger>
          {seesBlocked ? (
            <Tabs.Trigger value="blocked">
              {t({ en: "Blocked customers", bn: "ব্লক করা গ্রাহক" })}
            </Tabs.Trigger>
          ) : null}
        </Tabs.List>
        <Tabs.Content value="reviews">
          <ReviewList />
        </Tabs.Content>
        <Tabs.Content value="questions">
          <QuestionList />
        </Tabs.Content>
        {seesBlocked ? (
          <Tabs.Content value="blocked">
            <BlockedList />
          </Tabs.Content>
        ) : null}
      </Tabs>
    </Container>
  );
};

export const config = defineRouteConfig({
  label: "Reviews & questions",
  icon: ChatBubbleLeftRight,
});

export default ReviewsPage;
