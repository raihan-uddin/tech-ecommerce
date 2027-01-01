import { defineRouteConfig } from "@medusajs/admin-sdk";
import { Badge, Checkbox, Container, Label, Select, Table, Text } from "@medusajs/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { Help, NoAccess, PageHeader, SearchInput } from "../../components/notices";
import { reasonLabel } from "../../lib/checks";
import { useLang, type Text as Pair } from "../../lib/i18n";
import { NEW_ADMIN, newCatalogueHref, prefersNewCatalogue } from "../../lib/new-admin";
import { usePermissions } from "../../lib/permissions";
import { apiGet } from "../../lib/sdk";
import { SpecImportCard } from "../../components/spec-import-card";
import { FilterTabs } from "../../components/filter-tabs";
import { ScrollTable } from "../../components/scroll-table";
import { NewAdminLink } from "../../components/new-admin-link";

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

const STOCK_TABS: Tab[] = ["low_stock", "out_of_stock"];

/** The Select value for "no brand / category chosen": Select items cannot be empty. */
const ANY = "__any";

type Category = { id: string; name: string; mpath?: string | null };

/** Each category with its parents' names (`Cameras › Dome`), in that order (issue 2302). */
function categoryOptions(list: Category[]): { id: string; label: string }[] {
  const names = new Map(list.map((c) => [c.id, c.name]));
  return list
    .map((c) => ({
      id: c.id,
      label: (c.mpath || c.id)
        .split(".")
        .map((id) => names.get(id) ?? "?")
        .join(" › "),
    }))
    .sort((a, b) => a.label.localeCompare(b.label, "en", { sensitivity: "base" }));
}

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
  const { me, can, isLoading } = usePermissions();
  const newList = newCatalogueHref(me);
  const preferNew = prefersNewCatalogue(me);
  // Every filter lives in the URL (issue 2302): the back button and a shared link keep them.
  const [params, setParams] = useSearchParams();
  // A shared link may name a tab this role cannot see (stock tabs need `stock.view`): ignored,
  // so the page loads instead of a 403.
  const visible = (x: string): x is Tab =>
    TABS.some((d) => d.tab === x) && (can("stock.view") || !STOCK_TABS.includes(x as Tab));
  const urlTab = params.get("tab") ?? "";
  const tab: Tab = visible(urlTab) ? urlTab : "all";
  const search = params.get("q") ?? "";
  const offset = Math.max(0, Number(params.get("offset")) || 0);
  const also = (params.get("also") ?? "").split(",").filter(visible);
  const brand = params.get("brand") ?? "";
  const category = params.get("category") ?? "";
  const subcats = params.get("subcats") !== "no";
  /** Sets or clears filters (empty = removed) and starts again at the first page. */
  const setFilters = (next: Record<string, string>, opts?: { replace?: boolean }) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) {
      if (v) p.set(k, v);
      else p.delete(k);
    }
    if (!("offset" in next)) p.delete("offset");
    setParams(p, opts);
  };
  const setOffset = (n: number) => setFilters({ offset: n ? String(n) : "" });
  const allowed = can("catalogue.view");
  const q = useQuery({
    queryKey: ["products-overview", tab, search, also, brand, category, subcats, offset],
    queryFn: () =>
      apiGet<Response>("/admin/products-overview", {
        tab,
        q: search,
        also: also.join(","),
        ...(brand ? { brand } : {}),
        ...(category ? { category, subcats: subcats ? "yes" : "no" } : {}),
        limit: PAGE,
        offset,
      }),
    enabled: allowed,
    placeholderData: keepPreviousData,
  });
  const brands = useQuery({
    queryKey: ["brands", "all"],
    queryFn: () =>
      apiGet<{ brands: { id: string; name: string }[] }>("/admin/brands", { limit: 200 }),
    enabled: allowed,
  });
  const categories = useQuery({
    queryKey: ["product-categories", "overview-filter"],
    queryFn: () =>
      apiGet<{ product_categories: Category[] }>("/admin/product-categories", {
        fields: "id,name,mpath",
        limit: 1000,
      }),
    enabled: allowed,
    select: (d) => categoryOptions(d.product_categories),
  });

  if (!isLoading && !allowed) return <NoAccess />;
  const rows = q.data?.products ?? [];
  const count = q.data?.count ?? 0;
  const showStock = q.data?.stock ?? can("stock.view");
  const tabs = TABS.filter((x) => showStock || !STOCK_TABS.includes(x.tab));

  return (
    <Container className="divide-y p-0">
      <PageHeader
        title={{ en: "Products overview", bn: "পণ্যের সারসংক্ষেপ" }}
        help={{
          en: "Find products that need work: no price, no category, stock that is not counted (Managed inventory is off, so the shop always shows the product as in stock), no description, the distributor's copy as description, no SEO text, no photo, or low stock. Click a product to edit it.",
          bn: "যে পণ্যে কাজ বাকি তা খুঁজুন: দাম নেই, ক্যাটাগরি নেই, স্টকের হিসাব নেই (Managed inventory বন্ধ, তাই দোকানে পণ্যটি সব সময় স্টকে আছে দেখায়), বিবরণ নেই, বিবরণে ডিস্ট্রিবিউটরের লেখা, SEO লেখা নেই, ছবি নেই, বা স্টক কম। সম্পাদনা করতে পণ্যে ক্লিক করুন।",
        }}
        actions={newList && <NewAdminLink href={newList} className="txt-compact-small-plus" />}
      />
      <FilterTabs
        value={tab}
        onValueChange={(next) =>
          setFilters({
            tab: next === "all" ? "" : next,
            also: also.filter((a) => a !== next).join(","),
          })
        }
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
            // One history entry per search: the first key adds it, the next keys replace it.
            onChange={(e) => setFilters({ q: e.target.value }, { replace: search !== "" })}
          />
        </div>
        <div className="flex flex-wrap items-center gap-3 px-6 pb-3">
          <div className="w-56">
            <Select
              value={brand || ANY}
              onValueChange={(v) => setFilters({ brand: v === ANY ? "" : v })}
            >
              <Select.Trigger aria-label={t({ en: "Brand", bn: "ব্র্যান্ড" })}>
                <Select.Value />
              </Select.Trigger>
              <Select.Content>
                <Select.Item value={ANY}>{t({ en: "Any brand", bn: "সব ব্র্যান্ড" })}</Select.Item>
                {brands.data?.brands.map((b) => (
                  <Select.Item key={b.id} value={b.id}>
                    {b.name}
                  </Select.Item>
                ))}
              </Select.Content>
            </Select>
          </div>
          <div className="w-72">
            <Select
              value={category || ANY}
              onValueChange={(v) => setFilters({ category: v === ANY ? "" : v })}
            >
              <Select.Trigger aria-label={t({ en: "Category", bn: "ক্যাটাগরি" })}>
                <Select.Value />
              </Select.Trigger>
              <Select.Content>
                <Select.Item value={ANY}>
                  {t({ en: "Any category", bn: "সব ক্যাটাগরি" })}
                </Select.Item>
                {categories.data?.map((c) => (
                  <Select.Item key={c.id} value={c.id}>
                    {c.label}
                  </Select.Item>
                ))}
              </Select.Content>
            </Select>
          </div>
          {category && (
            <div className="flex items-center gap-x-2">
              <Checkbox
                id="overview-subcats"
                checked={subcats}
                onCheckedChange={(on) => setFilters({ subcats: on === true ? "" : "no" })}
              />
              <Label htmlFor="overview-subcats" size="small">
                {t({ en: "Include sub-categories", bn: "সাব-ক্যাটাগরিসহ" })}
              </Label>
            </div>
          )}
          {(brands.isError || categories.isError) && (
            <Text size="small" className="text-ui-fg-error" role="alert">
              {t({
                en: "The brand or category list could not be loaded. Reload the page.",
                bn: "ব্র্যান্ড বা ক্যাটাগরির তালিকা লোড করা যায়নি। পেজটি আবার লোড করুন।",
              })}
            </Text>
          )}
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
                  onClick={() =>
                    setFilters({
                      also: (on ? also.filter((a) => a !== value) : [...also, value]).join(","),
                    })
                  }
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
                    {preferNew ? (
                      <div className="flex flex-col items-start">
                        <NewAdminLink href={newCatalogueHref(me, r.id)!}>{r.title}</NewAdminLink>
                        <Link
                          to={`/products/${r.id}`}
                          aria-label={`${t(NEW_ADMIN.here)}: ${r.title}`}
                          className={`txt-compact-xsmall ${LINK}`}
                        >
                          {t(NEW_ADMIN.here)}
                        </Link>
                      </div>
                    ) : (
                      <Link to={`/products/${r.id}`} className={LINK}>
                        {r.title}
                      </Link>
                    )}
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
