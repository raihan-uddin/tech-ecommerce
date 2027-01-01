"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  Button,
  Input,
  Pagination,
  Select,
  Skeleton,
  cx,
  formatDate,
  formatNumber,
} from "@technova/ui";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type MouseEvent } from "react";
import { isCustomerId } from "../../lib/admin-api.ts";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError } from "../../lib/api-state.ts";
import {
  DEFAULTS,
  JOINED,
  KINDS,
  PAGE_SIZE,
  ROW_CAP,
  isFiltered,
  listPath,
  nameOf,
  pageCount,
  parseParams,
  pastCap,
  toSearch,
  type Customer,
  type CustomerList,
  type Joined,
  type Kind,
  type ListParams,
} from "../../lib/customers.ts";
import { CUSTOMERS, SCREEN_STATES } from "../../lib/messages.ts";
import { EmptyState, ErrorState } from "../screen-state.tsx";
import { PageHeader, ResponsiveTable, cardClass, type Column } from "../ui/index.ts";

const BASE = "/customers";

/**
 * Customers (issue 422): filters and the page live in the URL, the search text only in this
 * screen's state (it holds names and mobile numbers); Medusa's customer list searches and pages.
 * `limited` (no `customers.export`) only stops the paging where the API would refuse anyway (the
 * first 200 rows).
 */
export function CustomersList({ limited }: { limited: boolean }) {
  const router = useRouter();
  const search = useSearchParams();
  // What is typed, and what is searched: 300 ms after the last key.
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const params = { ...parseParams(new URLSearchParams(search.toString())), q };

  const go = (next: Partial<ListParams>, how: "push" | "replace" = "push") => {
    const now = parseParams(new URLSearchParams(window.location.search));
    const qs = toSearch({ ...now, page: 1, ...next });
    router[how](qs ? `${BASE}?${qs}` : BASE, { scroll: false });
  };

  useEffect(() => {
    const wanted = text.trim().slice(0, 100);
    if (wanted === q) return;
    const timer = setTimeout(() => {
      setQ(wanted);
      // A new search starts on page 1.
      if (parseParams(new URLSearchParams(window.location.search)).page > 1) go({}, "replace");
    }, 300);
    return () => clearTimeout(timer);
    // `go` reads the URL itself; only the text matters here.
  }, [text, q]);

  const clear = () => {
    setText("");
    setQ("");
    go(DEFAULTS);
  };

  const beyond = pastCap(params.page, limited);
  const path = listPath(params);
  const list = useQuery({
    queryKey: ["customers", path],
    queryFn: () => adminFetch<CustomerList>(path),
    placeholderData: keepPreviousData,
    enabled: !beyond,
  });

  // Paging links are plain links (packages/ui); inside the app they move without a reload.
  const onLinkClick = (e: MouseEvent<HTMLElement>) => {
    const href = (e.target as HTMLElement).closest("a")?.getAttribute("href");
    if (!href?.startsWith(`${BASE}?`) && href !== BASE) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    router.push(href, { scroll: false });
  };

  const data = list.data;
  const body = () => {
    if (beyond) {
      // The API refuses rows past the first 200 for this role: say why, and offer the way back.
      return (
        <EmptyState
          title={CUSTOMERS.beyond.title}
          description={CUSTOMERS.capped(formatNumber(ROW_CAP))}
          action={
            <Button variant="secondary" onClick={() => go({ page: 1 })}>
              {CUSTOMERS.beyond.action}
            </Button>
          }
        />
      );
    }
    if (list.isError) {
      const state = list.error instanceof ApiError ? list.error.state : "error";
      return <ErrorState state={state} onRetry={() => void list.refetch()} />;
    }
    if (!data) return <SkeletonRows />;
    if (data.count === 0 && !isFiltered(params)) {
      return <EmptyState title={CUSTOMERS.empty.title} description={CUSTOMERS.empty.description} />;
    }
    if (data.customers.length === 0) {
      return (
        <EmptyState
          title={CUSTOMERS.noMatch.title}
          description={CUSTOMERS.noMatch.description}
          action={
            <Button variant="secondary" onClick={clear}>
              {CUSTOMERS.filters.clear}
            </Button>
          }
        />
      );
    }
    const first = (params.page - 1) * PAGE_SIZE + 1;
    const capped = limited && data.count > ROW_CAP;
    return (
      <div className={cx(cardClass, "gap-4")} aria-busy={list.isFetching} onClick={onLinkClick}>
        <ResponsiveTable
          caption={CUSTOMERS.title}
          columns={COLUMNS}
          rows={data.customers}
          rowKey={(c) => c.id}
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-body-sm text-fg-secondary">
            {CUSTOMERS.paging.showing(
              formatNumber(first),
              formatNumber(first + data.customers.length - 1),
              formatNumber(data.count),
            )}
          </p>
          <Pagination
            page={params.page}
            totalPages={pageCount(data.count, limited)}
            basePath={BASE}
            query={toSearch({ ...params, page: 1 })}
            label={CUSTOMERS.paging.label}
            previousLabel={CUSTOMERS.paging.previous}
            nextLabel={CUSTOMERS.paging.next}
            pageLabel={CUSTOMERS.paging.page}
          />
        </div>
        {capped ? (
          <p className="text-body-sm text-fg-muted">{CUSTOMERS.capped(formatNumber(ROW_CAP))}</p>
        ) : null}
      </div>
    );
  };

  return (
    <main className="flex flex-col gap-4">
      <PageHeader
        title={CUSTOMERS.title}
        meta={data && !isFiltered(params) ? CUSTOMERS.summary(formatNumber(data.count)) : undefined}
      />
      <Filters params={params} text={text} setText={setText} go={go} clear={clear} />
      {body()}
    </main>
  );
}

function CustomerLink({ c }: { c: Customer }) {
  const name = nameOf(c);
  if (!isCustomerId(c.id)) return <span>{name ?? CUSTOMERS.noName}</span>;
  return (
    <Link
      href={`${BASE}/${c.id}`}
      className="rounded-sm font-semibold text-fg-primary hover:text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
    >
      {name ?? <span className="text-fg-muted">{CUSTOMERS.noName}</span>}
    </Link>
  );
}

function KindPill({ account }: { account: boolean }) {
  return (
    <span
      className={cx(
        "inline-flex items-center whitespace-nowrap rounded-badge px-2 py-0.5 text-caption font-semibold",
        account
          ? "bg-brand-primary-soft text-brand-primary-text"
          : "bg-surface-page text-fg-secondary",
      )}
    >
      {account ? CUSTOMERS.kind.account : CUSTOMERS.kind.guest}
    </span>
  );
}

const C = CUSTOMERS.columns;
const dash = (v: string | null) => v || <span className="text-fg-muted">{CUSTOMERS.none}</span>;
const COLUMNS: readonly Column<Customer>[] = [
  { key: "customer", header: C.customer, phone: "title", cell: (c) => <CustomerLink c={c} /> },
  {
    key: "mobile",
    header: C.mobile,
    cell: (c) => <span className="tabular-nums">{dash(c.phone)}</span>,
  },
  {
    key: "email",
    header: C.email,
    // Phones: the card stays short; the email is on the customer's page.
    phone: "hide",
    cell: (c) => <span className="break-all">{dash(c.email)}</span>,
  },
  { key: "kind", header: C.kind, cell: (c) => <KindPill account={c.has_account} /> },
  { key: "joined", header: C.joined, align: "end", cell: (c) => formatDate(c.created_at) },
];

function SkeletonRows() {
  return (
    <div role="status" className={cx(cardClass, "gap-3")}>
      <span className="sr-only">{SCREEN_STATES.loading}</span>
      {Array.from({ length: 8 }, (_, i) => (
        <Skeleton key={i} className="h-8 w-full" />
      ))}
    </div>
  );
}

function Filters({
  params,
  text,
  setText,
  go,
  clear,
}: {
  params: ListParams;
  text: string;
  setText: (text: string) => void;
  go: (next: Partial<ListParams>, how?: "push" | "replace") => void;
  clear: () => void;
}) {
  const T = CUSTOMERS.filters;

  return (
    <section aria-label={T.label} className={cx(cardClass, "flex-row flex-wrap items-end gap-4")}>
      <Input
        className="w-full md:w-72"
        type="search"
        label={T.search}
        placeholder={T.searchHelp}
        value={text}
        maxLength={100}
        autoComplete="off"
        onChange={(e) => setText(e.target.value)}
      />
      <Select
        className="w-full md:w-64"
        label={T.kind}
        placeholder={T.kindAll}
        value={params.kind}
        options={KINDS.map((k) => ({ value: k, label: T.kinds[k] }))}
        onChange={(e) => go({ kind: e.target.value as Kind | "" })}
      />
      <Select
        className="w-full md:w-48"
        label={T.joined}
        placeholder={T.joinedAll}
        value={params.joined}
        options={(Object.keys(JOINED) as Joined[]).map((j) => ({
          value: j,
          label: T.joinedOptions[j],
        }))}
        onChange={(e) => go({ joined: e.target.value as Joined | "" })}
      />
      {isFiltered(params) ? (
        <Button variant="ghost" onClick={clear}>
          {T.clear}
        </Button>
      ) : null}
    </section>
  );
}
