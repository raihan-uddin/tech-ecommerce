import { defineRouteConfig } from "@medusajs/admin-sdk";
import { Badge, Button, Container, Input, Label, Switch, Table, Text, toast } from "@medusajs/ui";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Help, NoAccess, PageHeader, SearchInput } from "../../components/notices";
import { ReorderAt, ReorderBadge } from "../../components/reorder-points";
import { ScrollTable } from "../../components/scroll-table";
import { TransferStock } from "../../components/stock-transfer";
import { useLang, type Text as Pair } from "../../lib/i18n";
import { usePermissions } from "../../lib/permissions";
import { apiGet, apiPost, errorText, stockNow } from "../../lib/sdk";
import {
  inStockText,
  NOT_SOLD,
  quantityText,
  type LocationQty,
  type StockByLocation,
  type StockRow,
} from "../../lib/stock-by-location";

const PAGE = 50;
/** Typing waits this long before the list is asked for again (issue 1615). */
const SEARCH_DELAY_MS = 300;
// 13 px links need 4.5:1 (issue 738): this token is 5.2:1 on white.
const LINK = "text-ui-fg-interactive-hover hover:underline";

const STATUS: Record<StockRow["status"], { color: "green" | "orange" | "red"; label: Pair }> = {
  in: { color: "green", label: { en: "OK", bn: "ঠিক আছে" } },
  low: { color: "orange", label: { en: "Low", bn: "কম" } },
  out: { color: "red", label: { en: "Out", bn: "নেই" } },
};

/**
 * One quantity of the matrix. With `onSave` (a location this staff member may change stock at,
 * and a row with one inventory item) the number is a button that opens a box; the server checks
 * the role and the location again, and writes the change to the activity log. Without it the
 * number is plain text. The number that was shown is sent along: when the stock is another by
 * then, the box stays open with the number there is now, and staff decide again (issue 1813).
 */
function LevelCell({
  level,
  label,
  onSave,
  onStale,
}: {
  level: LocationQty | undefined;
  label: string;
  onSave?: (quantity: number, expected: number) => Promise<unknown>;
  /** The box was closed after the server said that the number on the page is old. */
  onStale: () => void;
}) {
  const { t, lang } = useLang();
  const [text, setText] = useState<string>();
  /** The stock staff are looking at while the box is open. */
  const [seen, setSeen] = useState(0);
  const [moved, setMoved] = useState(false);
  const [saving, setSaving] = useState(false);
  const close = () => {
    setText(undefined);
    if (moved) onStale();
  };
  if (!level) return <span className="text-ui-fg-muted">–</span>;
  const reserved = level.reserved > 0 && (
    <Text size="xsmall" className="text-ui-fg-subtle">
      {level.reserved} {t({ en: "reserved", bn: "সংরক্ষিত" })}
    </Text>
  );
  if (text === undefined) {
    return (
      <div>
        {onSave ? (
          <button
            type="button"
            className={LINK}
            aria-label={`${label}: ${level.stocked}. ${t({ en: "Change", bn: "বদলান" })}`}
            onClick={() => {
              setText(String(level.stocked));
              setSeen(level.stocked);
              setMoved(false);
            }}
          >
            {level.stocked}
          </button>
        ) : (
          level.stocked
        )}
        {reserved}
      </div>
    );
  }
  const quantity = quantityText(text);
  return (
    <form
      className="flex flex-col gap-y-1"
      onSubmit={(e) => {
        e.preventDefault();
        if (quantity === null || !onSave) return;
        setSaving(true);
        void onSave(quantity, seen)
          .then(() => setText(undefined))
          .catch((err: unknown) => {
            // Any other reason of the server is shown by the page.
            const now = stockNow(err);
            if (now === null) return;
            setSeen(now);
            setMoved(true);
          })
          .finally(() => setSaving(false));
      }}
    >
      <div className="flex items-center gap-x-1">
        <Input
          size="small"
          inputMode="numeric"
          className="w-20"
          aria-label={label}
          aria-invalid={quantity === null}
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Escape" && close()}
        />
        <Button size="small" type="submit" disabled={quantity === null} isLoading={saving}>
          {t({ en: "Save", bn: "সেভ" })}
        </Button>
        <Button size="small" type="button" variant="transparent" onClick={close}>
          {t({ en: "Cancel", bn: "বাতিল" })}
        </Button>
      </div>
      {moved && (
        <Text
          size="xsmall"
          className="text-ui-fg-error max-w-56 whitespace-normal"
          role="alert"
          lang={lang}
        >
          {t({
            en: `The stock changed meanwhile: it is now ${seen}. Check your number and save again.`,
            bn: `এর মধ্যে স্টক বদলে গেছে: এখন ${seen}টি আছে। আপনার সংখ্যাটি দেখে আবার সেভ করুন।`,
          })}
        </Text>
      )}
    </form>
  );
}

/**
 * Stock by location (issue 315): a card per stock location and one row per product (variant)
 * with its quantity at each location. Needs `stock.view`; every location is shown. A quantity
 * can be changed in place where the server says so (`stock.edit`, and for staff limited to a
 * location their own only, issue 1615), through Medusa's own stock route (role, location and
 * activity log are checked there again).
 */
const StockByLocationPage = () => {
  const { t, lang } = useLang();
  const { can, isLoading } = usePermissions();
  const qc = useQueryClient();
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState("");
  const [low, setLow] = useState(false);
  const [offset, setOffset] = useState(0);
  const allowed = can("stock.view");
  // One request when the typing pauses, not one per key.
  useEffect(() => {
    const next = typed.trim();
    if (next === search) return;
    const timer = setTimeout(() => {
      setSearch(next);
      setOffset(0);
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [typed, search]);
  const q = useQuery({
    queryKey: ["stock-by-location", search, low, offset],
    // The signal stops the request of a search, filter or page that has been left.
    queryFn: ({ signal }) =>
      apiGet<StockByLocation>(
        "/admin/stock-by-location",
        { q: search, low: low || undefined, limit: PAGE, offset },
        signal,
      ),
    enabled: allowed,
    placeholderData: keepPreviousData,
  });
  const reload = () => qc.invalidateQueries({ queryKey: ["stock-by-location"] });
  const save = useMutation({
    mutationFn: (v: { item: string; location: string; quantity: number; expected: number }) =>
      apiPost(`/admin/inventory-items/${v.item}/location-levels/${v.location}`, {
        stocked_quantity: v.quantity,
        expected_quantity: v.expected,
      }),
    onSuccess: () => {
      toast.success(t({ en: "Stock updated", bn: "স্টক আপডেট হয়েছে" }));
      return reload();
    },
    // Stock that changed meanwhile is said at the box itself.
    onError: (e) => {
      if (stockNow(e) === null) toast.error(t(errorText(e)));
    },
  });

  if (!isLoading && !allowed) return <NoAccess />;
  const locations = q.data?.locations ?? [];
  const rows = q.data?.rows ?? [];
  const count = q.data?.count ?? 0;
  const canEdit = locations.some((l) => l.editable);

  return (
    <Container className="divide-y p-0">
      <PageHeader
        title={{ en: "Stock by location", bn: "লোকেশন অনুযায়ী স্টক" }}
        help={{
          en: "How many of each product are at each showroom or warehouse. “Low” and “Out” are what customers see in the shop. Only one location counts: of those the shop sells from, the one that has the most of the product. Its stock is compared with the low-stock level. One order line is packed at one location, so a set counts only where all its parts are. Each variant has its own status here; Products overview adds the variants of a product together. Stock at a location marked “Not sold in the shop” does not count. To sell from it, link it to the shop in Settings → Locations & Shipping → the location → Sales channels. A second location with little stock does not make a product low. To be warned about one location, set a reorder point for it on the product page. “Reorder” means a reorder point is reached; it names the location, or all locations. Turn on “Low, out or to reorder” to see only these products.",
          bn: "প্রতিটি শোরুম বা গুদামে কোন পণ্য কতটি আছে। “কম” ও “নেই” মানে গ্রাহক দোকানে যা দেখেন। এতে শুধু একটি লোকেশনের স্টক ধরা হয়: দোকান যেসব লোকেশন থেকে বিক্রি করে, তার মধ্যে যেটিতে পণ্যটি সবচেয়ে বেশি আছে। সেই স্টক স্টক সীমিতের সীমার সাথে মেলানো হয়। অর্ডারের একটি লাইন একটি লোকেশন থেকেই প্যাক হয়, তাই সেট শুধু সেখানেই ধরা হয়, যেখানে তার সব অংশ আছে। এখানে প্রতিটি ভ্যারিয়েন্টের আলাদা স্ট্যাটাস; পণ্যের সারসংক্ষেপে একটি পণ্যের সব ভ্যারিয়েন্ট একসাথে ধরা হয়। যে লোকেশনে “দোকানে বিক্রি হয় না” লেখা, সেখানকার স্টক এতে ধরা হয় না। সেখান থেকে বিক্রি করতে Settings → Locations & Shipping → লোকেশনটি → Sales channels থেকে সেটিকে দোকানের সাথে যুক্ত করুন। অন্য একটি লোকেশনে স্টক কম হলেই পণ্যটি “কম” হয় না। কোনো একটি লোকেশনের জন্য সতর্কতা পেতে পণ্যের পেজে সেই লোকেশনের রিঅর্ডার সীমা দিন। “রিঅর্ডার” মানে স্টক রিঅর্ডার সীমায় নেমেছে; কোন লোকেশনে, নাকি সব লোকেশন মিলিয়ে, তা পাশে লেখা থাকে। শুধু এসব পণ্য দেখতে “কম, নেই বা রিঅর্ডার দরকার” চালু করুন।",
        }}
      />
      {locations.length > 0 && (
        <div className="grid grid-cols-1 gap-3 px-6 py-4 md:grid-cols-3" lang={lang}>
          {locations.map((l) => (
            <div key={l.id} className="border-ui-border-base rounded-lg border p-4">
              <Text size="small" weight="plus">
                {l.name}
              </Text>
              <Text size="small" className="text-ui-fg-subtle">
                {t(inStockText(l.skus_in_stock))}
              </Text>
              {!l.sells && (
                <Badge size="2xsmall" color="orange">
                  {t(NOT_SOLD)}
                </Badge>
              )}
            </div>
          ))}
        </div>
      )}
      <div>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3 px-6 py-3">
          <div className="w-full max-w-sm">
            <SearchInput
              placeholder={t({ en: "Search product name or SKU", bn: "পণ্যের নাম বা SKU খুঁজুন" })}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
            />
          </div>
          <div className="flex items-center gap-x-2">
            <Switch
              className="shrink-0"
              id="stock-low-only"
              checked={low}
              onCheckedChange={(on) => {
                setLow(on);
                setOffset(0);
              }}
            />
            <Label htmlFor="stock-low-only" size="small" lang={lang}>
              {t({ en: "Low, out or to reorder", bn: "কম, নেই বা রিঅর্ডার দরকার" })}
            </Label>
          </div>
          <ReorderBadge />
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
          <ScrollTable label={{ en: "Stock by location", bn: "লোকেশন অনুযায়ী স্টক" }}>
            <Table.Header>
              <Table.Row>
                <Table.HeaderCell>{t({ en: "Product", bn: "পণ্য" })}</Table.HeaderCell>
                <Table.HeaderCell>SKU</Table.HeaderCell>
                {locations.map((l) => (
                  <Table.HeaderCell key={l.id}>
                    {l.name}
                    {!l.sells && (
                      <Text size="xsmall" className="text-ui-fg-subtle" lang={lang}>
                        {t(NOT_SOLD)}
                      </Text>
                    )}
                  </Table.HeaderCell>
                ))}
                <Table.HeaderCell>{t({ en: "Reorder at", bn: "রিঅর্ডার সীমা" })}</Table.HeaderCell>
                <Table.HeaderCell>{t({ en: "Status", bn: "স্ট্যাটাস" })}</Table.HeaderCell>
                <Table.HeaderCell>
                  <span className="sr-only">{t({ en: "Transfer", bn: "স্থানান্তর" })}</span>
                </Table.HeaderCell>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {rows.map((r) => (
                <Table.Row key={r.variant_id}>
                  <Table.Cell className="max-w-80 whitespace-normal">
                    <Link to={`/products/${r.product_id}`} className={LINK}>
                      {r.product_title}
                    </Link>
                    {r.variant_title && (
                      <Text size="small" className="text-ui-fg-subtle">
                        {r.variant_title}
                      </Text>
                    )}
                    {canEdit && !r.inventory_item_id && Object.keys(r.levels).length > 0 && (
                      <Text size="xsmall" className="text-ui-fg-subtle" lang={lang}>
                        {t({
                          en: "Sold as a set: change the stock of its parts in Inventory.",
                          bn: "সেট হিসেবে বিক্রি হয়: এর অংশগুলোর স্টক ইনভেন্টরি থেকে বদলান।",
                        })}
                      </Text>
                    )}
                  </Table.Cell>
                  <Table.Cell>{r.sku || "–"}</Table.Cell>
                  {locations.map((l) => {
                    const item = r.inventory_item_id;
                    return (
                      <Table.Cell key={l.id}>
                        <LevelCell
                          level={r.levels[l.id]}
                          label={`${r.sku || r.product_title}, ${l.name}`}
                          onStale={() => void reload()}
                          {...(l.editable && item
                            ? {
                                onSave: (quantity: number, expected: number) =>
                                  save.mutateAsync({ item, location: l.id, quantity, expected }),
                              }
                            : {})}
                        />
                      </Table.Cell>
                    );
                  })}
                  <Table.Cell>
                    <ReorderAt row={r} locations={locations} />
                  </Table.Cell>
                  <Table.Cell>
                    <Badge size="2xsmall" color={STATUS[r.status].color}>
                      {t(STATUS[r.status].label)}
                    </Badge>
                    {r.reorder_reached.length > 0 && (
                      <div lang={lang}>
                        <Badge size="2xsmall" color="purple">
                          {t({ en: "Reorder", bn: "রিঅর্ডার" })}
                        </Badge>
                        <Text size="xsmall" className="text-ui-fg-subtle">
                          {r.reorder_reached
                            .map((id) =>
                              id === null
                                ? t({ en: "All locations", bn: "সব লোকেশন" })
                                : locations.find((l) => l.id === id)?.name,
                            )
                            .join(", ")}
                        </Text>
                      </div>
                    )}
                  </Table.Cell>
                  <Table.Cell>
                    <TransferStock row={r} locations={locations} />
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
      </div>
    </Container>
  );
};

export const config = defineRouteConfig({ label: "Stock by location", nested: "/inventory" });

export default StockByLocationPage;
