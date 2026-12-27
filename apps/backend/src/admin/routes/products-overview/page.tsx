import { defineRouteConfig } from "@medusajs/admin-sdk";
import { Badge, Container, Table, Text } from "@medusajs/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Help, NoAccess, PageHeader, SearchInput } from "../../components/notices";
import { reasonLabel } from "../../lib/checks";
import { useLang, type Text as Pair } from "../../lib/i18n";
import { usePermissions } from "../../lib/permissions";
import { apiGet } from "../../lib/sdk";
import { SpecImportCard } from "../../components/spec-import-card";
import { FilterTabs } from "../../components/filter-tabs";
import { ScrollTable } from "../../components/scroll-table";

const PAGE = 50;
// 13 px links need 4.5:1 (issue 738): this token is 5.2:1 on white.
const LINK = "text-ui-fg-interactive-hover hover:underline";

type Tab =
  | "all"
  | "published"
  | "draft"
  | "low_stock"
  | "out_of_stock"
  | "stock_not_counted"
  | "no_price"
  | "no_category"
  | "missing_seo"
  | "missing_content"
  | "unique_content"
  | "distributor_copy"
  | "needs_photo"
  | "noindex"
  | "needs_check"
  | "possible_duplicates";

const TABS: { tab: Tab; label: Pair }[] = [
  { tab: "all", label: { en: "All", bn: "সব" } },
  { tab: "published", label: { en: "Active", bn: "চালু" } },
  { tab: "draft", label: { en: "Draft", bn: "খসড়া" } },
  { tab: "low_stock", label: { en: "Low stock", bn: "স্টক কম" } },
  { tab: "out_of_stock", label: { en: "Out of stock", bn: "স্টক নেই" } },
  { tab: "stock_not_counted", label: { en: "Stock not counted", bn: "স্টকের হিসাব নেই" } },
  { tab: "no_price", label: { en: "No price", bn: "দাম নেই" } },
  { tab: "no_category", label: { en: "No category", bn: "ক্যাটাগরি নেই" } },
  { tab: "missing_seo", label: { en: "No SEO text", bn: "SEO লেখা নেই" } },
  { tab: "missing_content", label: { en: "No description", bn: "বিবরণ নেই" } },
  { tab: "unique_content", label: { en: "Our own text", bn: "নিজস্ব লেখা" } },
  { tab: "distributor_copy", label: { en: "Distributor's copy", bn: "ডিস্ট্রিবিউটরের লেখা" } },
  { tab: "needs_photo", label: { en: "Needs photo", bn: "ছবি দরকার" } },
  { tab: "noindex", label: { en: "Hidden from Google", bn: "Google থেকে লুকানো" } },
  { tab: "needs_check", label: { en: "Needs check", bn: "যাচাই দরকার" } },
  { tab: "possible_duplicates", label: { en: "Possible duplicates", bn: "সম্ভাব্য একই পণ্য" } },
];

type Row = {
  id: string;
  title: string;
  handle: string;
  status: string;
  thumbnail: string | null;
  skus: string[];
  no_price: boolean;
  no_category: boolean;
  stock_not_counted: boolean;
  missing_seo: boolean;
  missing_content: boolean;
  content_status: "unique" | "distributor_copy" | "missing";
  needs_photo: boolean;
  noindex: boolean;
  check?: { reasons: string[]; note: string | null };
  twins?: { id: string; title: string; handle: string }[];
  stock_state?: "in" | "low" | "out";
  low_stock_qty?: number;
};
type Response = {
  products: Row[];
  count: number;
  counts: Partial<Record<Tab, number>>;
  stock: boolean;
};

const STOCK: Record<
  NonNullable<Row["stock_state"]>,
  { color: "green" | "orange" | "red"; label: Pair }
> = {
  in: { color: "green", label: { en: "In stock", bn: "স্টকে আছে" } },
  low: { color: "orange", label: { en: "Low", bn: "কম" } },
  out: { color: "red", label: { en: "Out", bn: "নেই" } },
};
/** Whose text the product page shows (issue 303); `missing` is the "No description" badge. */
const CONTENT: Record<
  Exclude<Row["content_status"], "missing">,
  { color: "green" | "orange"; label: Pair }
> = {
  unique: { color: "green", label: { en: "✓ Our own text", bn: "✓ নিজস্ব লেখা" } },
  distributor_copy: {
    color: "orange",
    label: { en: "⚠ Distributor's copy", bn: "⚠ ডিস্ট্রিবিউটরের লেখা" },
  },
};
const TODO: {
  flag:
    | "no_price"
    | "no_category"
    | "stock_not_counted"
    | "missing_seo"
    | "missing_content"
    | "needs_photo"
    | "noindex";
  label: Pair;
}[] = [
  { flag: "no_price", label: { en: "No price", bn: "দাম নেই" } },
  { flag: "no_category", label: { en: "No category", bn: "ক্যাটাগরি নেই" } },
  { flag: "stock_not_counted", label: { en: "Stock not counted", bn: "স্টকের হিসাব নেই" } },
  { flag: "missing_content", label: { en: "No description", bn: "বিবরণ নেই" } },
  { flag: "missing_seo", label: { en: "No SEO text", bn: "SEO লেখা নেই" } },
  { flag: "needs_photo", label: { en: "Needs photo", bn: "ছবি দরকার" } },
  { flag: "noindex", label: { en: "Hidden from Google", bn: "Google থেকে লুকানো" } },
];

/**
 * Products overview (issue 306): the product list with tabs Medusa's own list lacks: stock
 * state, missing description or SEO text, no photo, hidden from Google. Reading only; a row
 * opens Medusa's product page, where the widgets edit these things. Needs `catalogue.view`;
 * stock shows only with `stock.view`.
 */
const ProductsOverviewPage = () => {
  const { t, lang } = useLang();
  const { can, isLoading } = usePermissions();
  const [tab, setTab] = useState<Tab>("all");
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [also, setAlso] = useState<Tab[]>([]);
  const allowed = can("catalogue.view");
  const q = useQuery({
    queryKey: ["products-overview", tab, search, also, offset],
    queryFn: () =>
      apiGet<Response>("/admin/products-overview", {
        tab,
        q: search,
        also: also.join(","),
        limit: PAGE,
        offset,
      }),
    enabled: allowed,
    placeholderData: keepPreviousData,
  });

  if (!isLoading && !allowed) return <NoAccess />;
  const rows = q.data?.products ?? [];
  const count = q.data?.count ?? 0;
  const showStock = q.data?.stock ?? can("stock.view");
  const tabs = TABS.filter((x) => showStock || !["low_stock", "out_of_stock"].includes(x.tab));

  return (
    <Container className="divide-y p-0">
      <PageHeader
        title={{ en: "Products overview", bn: "পণ্যের সারসংক্ষেপ" }}
        help={{
          en: "Find products that need work: no price, no category, stock that is not counted (Managed inventory is off, so the shop always shows the product as in stock), no description, the distributor's copy as description, no SEO text, no photo, or low stock. Click a product to edit it.",
          bn: "যে পণ্যে কাজ বাকি তা খুঁজুন: দাম নেই, ক্যাটাগরি নেই, স্টকের হিসাব নেই (Managed inventory বন্ধ, তাই দোকানে পণ্যটি সব সময় স্টকে আছে দেখায়), বিবরণ নেই, বিবরণে ডিস্ট্রিবিউটরের লেখা, SEO লেখা নেই, ছবি নেই, বা স্টক কম। সম্পাদনা করতে পণ্যে ক্লিক করুন।",
        }}
      />
      <FilterTabs
        value={tab}
        onValueChange={(next) => {
          setTab(next);
          setAlso(also.filter((a) => a !== next));
          setOffset(0);
        }}
        tabs={tabs.map(({ tab: value, label }) => ({
          value,
          label: (
            <>
              {t(label)} ({q.data?.counts[value] ?? "…"})
            </>
          ),
        }))}
        lang={lang}
      >
        <div className="max-w-sm px-6 py-3">
          <SearchInput
            placeholder={t({ en: "Search name, handle or SKU", bn: "নাম, হ্যান্ডেল বা SKU খুঁজুন" })}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setOffset(0);
            }}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2 px-6 pb-3">
          <Text size="small" className="text-ui-fg-subtle">
            {t({ en: "Also only show:", bn: "এর সাথে শুধু দেখান:" })}
          </Text>
          {tabs
            .filter((x) => x.tab !== "all" && x.tab !== tab)
            .map(({ tab: value, label }) => {
              const on = also.includes(value);
              return (
                <button
                  key={value}
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    setAlso(on ? also.filter((a) => a !== value) : [...also, value]);
                    setOffset(0);
                  }}
                >
                  <Badge size="2xsmall" color={on ? "blue" : "grey"}>
                    {t(label)}
                  </Badge>
                </button>
              );
            })}
        </div>
        {q.isError && (
          <div className="px-6 py-4">
            <Text size="small" className="text-ui-fg-error" role="alert">
              {t({
                en: "The list could not be loaded. Reload the page.",
                bn: "তালিকা লোড করা যায়নি। পেজটি আবার লোড করুন।",
              })}
            </Text>
          </div>
        )}
        {rows.length > 0 && (
          <ScrollTable label={{ en: "Products overview", bn: "পণ্যের সারসংক্ষেপ" }}>
            <Table.Header>
              <Table.Row>
                <Table.HeaderCell>{t({ en: "Product", bn: "পণ্য" })}</Table.HeaderCell>
                <Table.HeaderCell>SKU</Table.HeaderCell>
                {showStock && <Table.HeaderCell>{t({ en: "Stock", bn: "স্টক" })}</Table.HeaderCell>}
                <Table.HeaderCell>{t({ en: "To do", bn: "যা বাকি" })}</Table.HeaderCell>
                <Table.HeaderCell>{t({ en: "Status", bn: "স্ট্যাটাস" })}</Table.HeaderCell>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {rows.map((r) => (
                <Table.Row key={r.id}>
                  <Table.Cell className="max-w-80 whitespace-normal">
                    <Link to={`/products/${r.id}`} className={LINK}>
                      {r.title}
                    </Link>
                  </Table.Cell>
                  <Table.Cell>{r.skus.join(", ") || "–"}</Table.Cell>
                  {showStock && (
                    <Table.Cell>
                      {r.stock_state && (
                        <Badge size="2xsmall" color={STOCK[r.stock_state].color}>
                          {t(STOCK[r.stock_state].label)}
                          {r.low_stock_qty !== undefined ? ` (${r.low_stock_qty})` : ""}
                        </Badge>
                      )}
                    </Table.Cell>
                  )}
                  <Table.Cell>
                    <div className="flex flex-wrap gap-1">
                      {r.content_status !== "missing" && (
                        <Badge size="2xsmall" color={CONTENT[r.content_status].color}>
                          {t(CONTENT[r.content_status].label)}
                        </Badge>
                      )}
                      {TODO.filter(({ flag }) => r[flag]).map(({ flag, label }) => (
                        <Badge key={flag} size="2xsmall" color="orange">
                          {t(label)}
                        </Badge>
                      ))}
                    </div>
                    {r.check && (
                      <div className="mt-1 flex flex-col gap-y-1">
                        <div className="flex flex-wrap gap-1">
                          {r.check.reasons.map((code) => (
                            <Badge key={code} size="2xsmall" color="red">
                              {t(reasonLabel(code))}
                            </Badge>
                          ))}
                        </div>
                        {r.check.note && (
                          <Text
                            size="small"
                            className="max-w-80 whitespace-normal text-ui-fg-subtle"
                          >
                            {r.check.note}
                          </Text>
                        )}
                      </div>
                    )}
                    {r.twins && (
                      <div className="mt-1 flex flex-col gap-y-0.5">
                        <Text size="small" className="text-ui-fg-subtle">
                          {t({ en: "Same as:", bn: "একই পণ্য:" })}
                        </Text>
                        {r.twins.map((w) => (
                          <Link key={w.id} to={`/products/${w.id}`} className={LINK}>
                            {w.title}
                          </Link>
                        ))}
                      </div>
                    )}
                  </Table.Cell>
                  <Table.Cell>
                    <Badge size="2xsmall" color={r.status === "published" ? "green" : "grey"}>
                      {r.status === "published"
                        ? t({ en: "Active", bn: "চালু" })
                        : r.status === "draft"
                          ? t({ en: "Draft", bn: "খসড়া" })
                          : r.status}
                    </Badge>
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </ScrollTable>
        )}
        {q.data && rows.length === 0 && (
          <div className="px-6 py-4">
            <Help en="No products match." bn="কোনো পণ্য মেলেনি।" />
          </div>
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
        {/* Spec values in bulk (issue 1080): the same permission as the product's spec editor. */}
        {(can("catalogue.edit_content") || can("catalogue.edit")) && (
          <SpecImportCard onDone={() => void q.refetch()} />
        )}
      </FilterTabs>
    </Container>
  );
};

export const config = defineRouteConfig({ label: "Products overview", nested: "/products" });

export default ProductsOverviewPage;
