import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminCustomer, DetailWidgetProps } from "@medusajs/framework/types";
import { Container, Text } from "@medusajs/ui";
import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "../components/notices";
import { shortDay } from "../lib/dates";
import { useLang, type Text as Pair } from "../lib/i18n";
import { formatTaka } from "../lib/money";
import { usePermissions } from "../lib/permissions";
import { apiGet, errorText } from "../lib/sdk";

/** `GET /admin/customers/:id/summary`: a block is null when the role may not see it. */
type Summary = {
  reviews_count: number;
  wishlist_count: number;
  orders: {
    count: number;
    cancelled_count: number;
    last_order_at: string | null;
    returns_count: number;
    total_spent: number;
    paid_total: number;
    average_order_value: number | null;
  } | null;
  demand: {
    open_quotations: number;
    open_leads: number;
    active_alerts: number;
    deletion_requested_at: string | null;
  } | null;
};

/**
 * The customer at a glance (issue 334, Figma A15): orders, what they spent, returns and what
 * they are waiting for. Every figure is worked out by the server, which also decides what this
 * role may see.
 */
const CustomerSummaryWidget = ({ data: customer }: DetailWidgetProps<AdminCustomer>) => {
  const { lang, t } = useLang();
  const { can } = usePermissions();
  const allowed = can("customers.view");
  const q = useQuery({
    queryKey: ["customer-summary", customer.id],
    queryFn: () => apiGet<{ summary: Summary }>(`/admin/customers/${customer.id}/summary`),
    enabled: allowed,
  });
  if (!allowed) return null;

  const s = q.data?.summary;
  const figures: [Pair, string | number][] = s
    ? [
        ...(s.orders?.count
          ? ([
              [{ en: "Orders", bn: "অর্ডার" }, s.orders.count],
              [{ en: "Total spent", bn: "মোট কেনাকাটা" }, formatTaka(s.orders.total_spent)],
              [{ en: "Paid so far", bn: "এ পর্যন্ত পরিশোধ" }, formatTaka(s.orders.paid_total)],
              [{ en: "Average order", bn: "গড় অর্ডার" }, formatTaka(s.orders.average_order_value)],
              [
                { en: "Last order", bn: "শেষ অর্ডার" },
                s.orders.last_order_at ? shortDay(s.orders.last_order_at, lang) : "—",
              ],
              [{ en: "Cancelled orders", bn: "বাতিল অর্ডার" }, s.orders.cancelled_count],
              [{ en: "Returns", bn: "রিটার্ন" }, s.orders.returns_count],
            ] as [Pair, string | number][])
          : []),
        ...(s.demand
          ? ([
              [{ en: "Open quotations", bn: "চলমান কোটেশন" }, s.demand.open_quotations],
              [
                { en: "Open installation requests", bn: "চলমান ইনস্টলেশন অনুরোধ" },
                s.demand.open_leads,
              ],
              [{ en: "Active alerts", bn: "চালু অ্যালার্ট" }, s.demand.active_alerts],
            ] as [Pair, string | number][])
          : []),
        [{ en: "Reviews", bn: "রিভিউ" }, s.reviews_count],
        [{ en: "Wishlist", bn: "উইশলিস্ট" }, s.wishlist_count],
      ]
    : [];

  return (
    <Container className="divide-y p-0" data-testid="customer-summary">
      <PageHeader
        level="h2"
        title={{ en: "Customer summary", bn: "গ্রাহকের সারসংক্ষেপ" }}
        help={{
          en: "Money counts placed orders only: cancelled orders and drafts are left out.",
          bn: "টাকার হিসাবে গ্রাহকের দেওয়া সব অর্ডার ধরা হয়; শুধু বাতিল ও ড্রাফট অর্ডার বাদ।",
        }}
      />
      <div lang={lang} className="flex flex-col gap-y-4 px-6 py-4">
        {q.isError ? (
          <Text size="small" className="text-ui-fg-error" role="alert">
            {t(errorText(q.error))}
          </Text>
        ) : !s ? (
          <Text size="small" className="text-ui-fg-subtle">
            {t({ en: "Loading…", bn: "লোড হচ্ছে…" })}
          </Text>
        ) : (
          <>
            {s.demand?.deletion_requested_at && (
              <Text size="small" weight="plus" className="text-ui-fg-error">
                {t({
                  en: `This customer asked to delete their account (${shortDay(s.demand.deletion_requested_at, lang)}). The Owner handles it.`,
                  bn: `এই গ্রাহক অ্যাকাউন্ট মুছে ফেলার অনুরোধ করেছেন (${shortDay(s.demand.deletion_requested_at, lang)})। মালিক এটি দেখবেন।`,
                })}
              </Text>
            )}
            {s.orders?.count === 0 && (
              <Text size="small" className="text-ui-fg-subtle">
                {t({
                  en: "No orders yet. Figures appear after the first order.",
                  bn: "এখনো কোনো অর্ডার নেই। প্রথম অর্ডারের পর হিসাব দেখা যাবে।",
                })}
              </Text>
            )}
            <dl className="grid grid-cols-2 gap-4 md:grid-cols-4">
              {figures.map(([label, value]) => (
                <div key={label.en} className="flex flex-col gap-y-1">
                  <dt>
                    <Text size="small" className="text-ui-fg-subtle">
                      {t(label)}
                    </Text>
                  </dt>
                  <dd>
                    <Text size="small" weight="plus">
                      {value}
                    </Text>
                  </dd>
                </div>
              ))}
            </dl>
          </>
        )}
      </div>
    </Container>
  );
};

export const config = defineWidgetConfig({ zone: "customer.details.before" });

export default CustomerSummaryWidget;
