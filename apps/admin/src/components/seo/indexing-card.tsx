"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Input, formatNumber } from "@technova/ui";
import { useState } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { SEO_CENTER } from "../../lib/messages.ts";
import {
  INDEX_FILTERS,
  LIST_PAGE,
  siteOrigin,
  type IndexFilter,
  type IndexabilityAnswer,
} from "../../lib/seo-center.ts";
import { useSettled } from "../../lib/use-settled.ts";
import { RadioPills } from "../promotions/radio-pills.tsx";
import { QueryView } from "../screen-state.tsx";
import { Card, ResponsiveTable, type Column } from "../ui/index.ts";
import { LINK, Pager, Pill } from "./parts.tsx";

const T = SEO_CENTER.indexing;
type Row = IndexabilityAnswer["products"][number];

/** The shop's own files for search engines, from its public address. */
function siteFiles(site: string | null) {
  const origin = siteOrigin(site);
  return origin
    ? [
        { name: "robots.txt", href: `${origin}/robots.txt` },
        { name: "sitemap.xml", href: `${origin}/sitemap.xml` },
        { name: "sitemaps/bn.xml", href: `${origin}/sitemaps/bn.xml` },
      ]
    : [];
}

/**
 * Indexing (issue 511 in the old admin): every product, whether search engines may show it, and
 * why not. Read only: the reason is fixed in the product. Needs catalogue.view and content.view.
 */
export function IndexingCard() {
  const [filter, setFilter] = useState<IndexFilter>("noindex");
  const [text, setText] = useState("");
  const q = useSettled(text.trim(), 300);
  const [offset, setOffset] = useState(0);
  const [listOf, setListOf] = useState(`${filter} ${q}`);
  if (listOf !== `${filter} ${q}`) {
    setListOf(`${filter} ${q}`);
    setOffset(0);
  }
  const path = `/admin/seo/indexability?${new URLSearchParams({
    filter,
    q,
    limit: String(LIST_PAGE),
    offset: String(offset),
  }).toString()}` as const;
  const list = useQuery({
    queryKey: ["seo-indexability", filter, q, offset],
    queryFn: () => adminFetch<IndexabilityAnswer>(path),
    placeholderData: keepPreviousData,
  });
  const counts = list.data?.counts;
  const columns: Column<Row>[] = [
    {
      key: "product",
      header: T.product,
      cell: (r) => (
        <a href={`/catalogue/products/${encodeURIComponent(r.id)}`} className={LINK}>
          {r.title}
        </a>
      ),
      phone: "title",
    },
    {
      key: "state",
      header: T.state,
      cell: (r) => (
        <span className="flex flex-wrap gap-1">
          {r.indexable ? (
            <Pill className="bg-status-success-soft text-status-success-text">{T.inSearch}</Pill>
          ) : (
            r.reasons.map((reason) => (
              <Pill key={reason} className="bg-status-warning-soft text-status-warning-text">
                {T.filters[reason]}
              </Pill>
            ))
          )}
        </span>
      ),
      phone: "tag",
    },
  ];

  return (
    <Card title={T.title}>
      <p className="text-body-sm text-fg-secondary">{T.help}</p>
      <details className="rounded-xl bg-surface-tile px-3.5 py-2.5 text-body-sm text-fg-primary">
        <summary className="cursor-pointer font-semibold">{T.rules}</summary>
        <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 text-fg-secondary">
          {T.ruleList.map((rule) => (
            <li key={rule}>{rule}</li>
          ))}
        </ul>
        <p className="mt-2 flex flex-wrap gap-4">
          {siteFiles(list.data?.site_url ?? null).map((f) => (
            <a key={f.name} href={f.href} target="_blank" rel="noreferrer" className={LINK}>
              {f.name}
            </a>
          ))}
        </p>
      </details>
      <RadioPills
        label={T.filtersLabel}
        value={filter}
        options={INDEX_FILTERS.map((f) => ({
          value: f,
          label:
            typeof counts?.[f] === "number"
              ? `${T.filters[f]} (${formatNumber(counts[f]!)})`
              : T.filters[f],
        }))}
        onChange={setFilter}
      />
      <Input
        className="w-full md:w-72"
        type="search"
        label={T.search}
        value={text}
        maxLength={100}
        autoComplete="off"
        onChange={(e) => setText(e.target.value)}
      />
      <QueryView query={list} isEmpty={(d) => d.products.length === 0} empty={{ title: T.none }}>
        {(data) => (
          <>
            <ResponsiveTable
              caption={T.caption}
              columns={columns}
              rows={data.products}
              rowKey={(r) => r.id}
            />
            <Pager
              offset={offset}
              shown={data.products.length}
              count={data.count}
              size={LIST_PAGE}
              onOffset={setOffset}
            />
          </>
        )}
      </QueryView>
    </Card>
  );
}
