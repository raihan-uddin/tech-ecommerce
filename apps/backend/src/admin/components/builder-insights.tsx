import { Badge, Input, Label, Table, Text } from "@medusajs/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useLang, type Text as Pair } from "../lib/i18n";
import { formatTaka } from "../lib/money";
import { apiGet, errorText } from "../lib/sdk";
import { Help } from "./notices";
import { ScrollTable } from "./scroll-table";

/**
 * Builder insights on the Builder rules screen (issue 569, Figma B15): how many builds started,
 * how far they got and where they stopped, from the shop's own anonymous daily counter, and what
 * the shop's records say about packages, quotations, leads and orders in the same days.
 * The numbers and the drop-off step are worked out by `GET /admin/builder/insights`.
 */

type Step = { step: number; reached: number; from_previous: number | null; lost: number };
type Insights = {
  from: string;
  to: string;
  cctv: {
    started: number;
    steps: Step[];
    drop_off_step: number | null;
    completed: number;
    quote_pdfs: number;
  };
  quick_quote: { started: number; completed: number };
  records: {
    saved_packages: number;
    quotations: number;
    quotations_accepted: number;
    shared_links: number;
    site_surveys: number;
    engineer_requests: number;
    packages_in_carts: number;
  };
  /** Only for a role that may see orders (`orders.view`, issue 1637). */
  orders?: {
    total: number;
    with_package: number;
    with_installation: number;
    package_aov: number | null;
    other_aov: number | null;
  };
  quote_to_order: { quotations: number; ordered_within_7_days: number };
  notify_me: { notified: number; notified_with_account: number; purchased: number };
};

/** The CCTV builder's steps in order, named as the storefront names them. */
const STEP_NAMES: Pair[] = [
  { en: "Place", bn: "জায়গা" },
  { en: "System", bn: "সিস্টেম" },
  { en: "Cameras", bn: "ক্যামেরা" },
  { en: "Recorder", bn: "রেকর্ডার" },
  { en: "Storage", bn: "স্টোরেজ" },
  { en: "Accessories", bn: "অ্যাক্সেসরিজ" },
  { en: "Review", bn: "রিভিউ" },
];

const NONE = "—";
const percent = (share: number | null) => (share === null ? NONE : `${Math.round(share * 100)}%`);
const share = (part: number, whole: number) => (whole > 0 ? part / whole : null);

/** Whether the range has anything to show. */
export function hasInsights(d: Insights): boolean {
  return (
    [d.cctv.quote_pdfs, d.quick_quote.started, d.quick_quote.completed, d.orders?.total ?? 0]
      .concat(d.cctv.steps.map((s) => s.reached))
      .concat(Object.values(d.records))
      .concat(Object.values(d.notify_me)) as number[]
  ).some((n) => n > 0);
}

function Figures({ rows }: { rows: { label: Pair; value: string; note?: Pair }[] }) {
  const { t } = useLang();
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
      {rows.map((r) => (
        <div key={r.label.en} className="flex flex-col gap-y-1">
          <dt>
            <Text size="small" className="text-ui-fg-subtle">
              {t(r.label)}
            </Text>
          </dt>
          <dd>
            <Text weight="plus">{r.value}</Text>
            {r.note && <Help {...r.note} />}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function BuilderInsights() {
  const { t } = useLang();
  const [range, setRange] = useState({ from: "", to: "" });
  const found = useQuery({
    queryKey: ["builder-insights", range.from, range.to],
    queryFn: () => apiGet<Insights>("/admin/builder/insights", range),
    placeholderData: (previous) => previous,
    retry: false,
  });
  const d = found.data;
  const stepName = (n: number) => `${n} · ${t(STEP_NAMES[n - 1] ?? { en: "", bn: "" })}`;
  const worst = d?.cctv.steps.find((s) => s.step === d.cctv.drop_off_step);
  const most = Math.max(1, ...(d?.cctv.steps.map((s) => s.reached) ?? []));
  const orders = d?.orders;

  return (
    <section
      className="flex flex-col gap-y-4 px-6 py-4"
      aria-label={t({ en: "Builder insights", bn: "বিল্ডারের পরিসংখ্যান" })}
      data-testid="builder-insights"
    >
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="max-w-2xl">
          <Text weight="plus">{t({ en: "Builder insights", bn: "বিল্ডারের পরিসংখ্যান" })}</Text>
          <Help
            en="Starts and steps are counted by the shop itself, once per page view, without knowing who the visitor is: a reload counts again. The default is the last 30 days (Bangladesh time)."
            bn="শুরু ও ধাপগুলো দোকান নিজেই গোনে, প্রতি পেজ ভিউতে একবার, ভিজিটর কে তা না জেনে: পেজ রিলোড করলে আবার গোনা হয়। শুরুতে শেষ 30 দিন দেখানো হয় (বাংলাদেশ সময়)।"
          />
        </div>
        <div className="flex gap-x-3">
          <div className="flex flex-col gap-y-1">
            <Label htmlFor="insights-from">{t({ en: "From", bn: "থেকে" })}</Label>
            <Input
              id="insights-from"
              size="small"
              type="date"
              value={range.from || d?.from || ""}
              max={range.to || d?.to}
              onChange={(e) => setRange({ from: e.target.value, to: range.to || d?.to || "" })}
            />
          </div>
          <div className="flex flex-col gap-y-1">
            <Label htmlFor="insights-to">{t({ en: "To", bn: "পর্যন্ত" })}</Label>
            <Input
              id="insights-to"
              size="small"
              type="date"
              value={range.to || d?.to || ""}
              min={range.from || d?.from}
              onChange={(e) => setRange({ from: range.from || d?.from || "", to: e.target.value })}
            />
          </div>
        </div>
      </div>

      {found.isError && (
        <Text size="small" className="text-ui-fg-error" role="alert">
          {t(errorText(found.error))}
        </Text>
      )}
      {found.isPending && (
        <Text size="small" className="text-ui-fg-subtle">
          {t({ en: "Loading…", bn: "লোড হচ্ছে…" })}
        </Text>
      )}

      {d && !hasInsights(d) && (
        <Text size="small" className="text-ui-fg-subtle" data-testid="builder-insights-empty">
          {t({
            en: "No data yet for these days. Numbers appear after customers use the builder.",
            bn: "এই দিনগুলোর কোনো তথ্য এখনো নেই। গ্রাহকরা বিল্ডার ব্যবহার করলে সংখ্যা দেখা যাবে।",
          })}
        </Text>
      )}

      {d && hasInsights(d) && (
        <>
          <Figures
            rows={[
              {
                label: { en: "Builds started", bn: "বিল্ড শুরু হয়েছে" },
                value: String(d.cctv.started),
              },
              {
                label: { en: "Reached Review", bn: "রিভিউ পর্যন্ত পৌঁছেছে" },
                value: `${d.cctv.completed} (${percent(share(d.cctv.completed, d.cctv.started))})`,
              },
              {
                label: { en: "Drop-off step", bn: "যে ধাপে সবচেয়ে বেশি থেমে যায়" },
                value: worst ? stepName(worst.step) : NONE,
                note: worst
                  ? {
                      en: `${worst.lost} of ${worst.reached} did not go on to the next step`,
                      bn: `${worst.reached} জনের মধ্যে ${worst.lost} জন পরের ধাপে যাননি`,
                    }
                  : {
                      en: "No step lost anyone in these days",
                      bn: "এই দিনগুলোতে কোনো ধাপে কেউ থামেননি",
                    },
              },
              {
                label: { en: "Quick quotes started", bn: "কুইক কোট শুরু হয়েছে" },
                value: String(d.quick_quote.started),
                note: {
                  en: `${d.quick_quote.completed} got a complete package`,
                  bn: `${d.quick_quote.completed}টি সম্পূর্ণ প্যাকেজ পেয়েছে`,
                },
              },
              {
                label: { en: "PDF quotes downloaded", bn: "PDF কোটেশন ডাউনলোড" },
                value: String(d.cctv.quote_pdfs),
                note: {
                  en: `${d.records.quotations} quotations saved to an account`,
                  bn: `${d.records.quotations}টি কোটেশন অ্যাকাউন্টে সেভ হয়েছে`,
                },
              },
              {
                label: { en: "Packages added to cart", bn: "কার্টে যোগ করা প্যাকেজ" },
                value: String(d.records.packages_in_carts),
              },
            ]}
          />

          <ScrollTable
            label={{ en: "Steps of the package builder", bn: "প্যাকেজ বিল্ডারের ধাপ" }}
            data-testid="builder-funnel"
          >
            <Table.Header>
              <Table.Row>
                <Table.HeaderCell>{t({ en: "Step", bn: "ধাপ" })}</Table.HeaderCell>
                <Table.HeaderCell>{t({ en: "Reached", bn: "পৌঁছেছে" })}</Table.HeaderCell>
                <Table.HeaderCell>
                  {t({ en: "Of the step before", bn: "আগের ধাপের তুলনায়" })}
                </Table.HeaderCell>
                <Table.HeaderCell>{t({ en: "Stopped here", bn: "এখানে থেমেছে" })}</Table.HeaderCell>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {d.cctv.steps.map((s) => (
                <Table.Row key={s.step}>
                  <Table.Cell>
                    <div className="flex items-center gap-x-2">
                      <Text size="small">{stepName(s.step)}</Text>
                      {s.step === d.cctv.drop_off_step && (
                        <Badge size="2xsmall" color="orange">
                          {t({ en: "Biggest drop", bn: "সবচেয়ে বেশি থামে" })}
                        </Badge>
                      )}
                    </div>
                  </Table.Cell>
                  <Table.Cell>
                    <div className="flex items-center gap-x-2">
                      <span className="w-10 tabular-nums">{s.reached}</span>
                      <span
                        className="bg-ui-bg-subtle h-2 w-32 overflow-hidden rounded-full"
                        aria-hidden
                      >
                        <span
                          className="bg-ui-bg-interactive block h-full"
                          style={{ width: `${(s.reached / most) * 100}%` }}
                        />
                      </span>
                    </div>
                  </Table.Cell>
                  <Table.Cell>{percent(s.from_previous)}</Table.Cell>
                  <Table.Cell>{s.step === d.cctv.steps.length ? NONE : s.lost}</Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </ScrollTable>
          <Help
            en="Step 1 is a build that started (the first change on the builder). A step counts when the customer moves to it."
            bn="ধাপ 1 মানে একটি বিল্ড শুরু হয়েছে (বিল্ডারে প্রথম পরিবর্তন)। গ্রাহক কোনো ধাপে গেলে সেটি গোনা হয়।"
          />

          <div className="flex flex-col gap-y-3" data-testid="builder-records">
            <div>
              <Text weight="plus">
                {t({ en: "From the shop's records", bn: "দোকানের রেকর্ড থেকে" })}
              </Text>
              <Help
                en="Counted from saved packages, quotations, requests and orders in the same days. Cancelled orders are left out."
                bn="একই দিনগুলোর সেভ করা প্যাকেজ, কোটেশন, অনুরোধ ও অর্ডার থেকে গোনা। বাতিল অর্ডার বাদ।"
              />
            </div>
            <Figures
              rows={[
                {
                  label: { en: "Site surveys booked", bn: "সাইট সার্ভে বুকিং" },
                  value: String(d.records.site_surveys),
                  note: {
                    en: `${d.records.engineer_requests} asked to talk to an engineer`,
                    bn: `${d.records.engineer_requests} জন ইঞ্জিনিয়ারের সাথে কথা বলতে চেয়েছেন`,
                  },
                },
                ...(orders
                  ? [
                      {
                        label: { en: "Orders with a package", bn: "প্যাকেজসহ অর্ডার" },
                        value: `${orders.with_package} (${percent(share(orders.with_package, orders.total))})`,
                        note: {
                          en: `of ${orders.total} orders`,
                          bn: `মোট ${orders.total}টি অর্ডারের মধ্যে`,
                        },
                      },
                      {
                        label: { en: "Average order: package", bn: "গড় অর্ডার: প্যাকেজ" },
                        value: formatTaka(orders.package_aov),
                        note: {
                          en: `Other orders: ${formatTaka(orders.other_aov)}`,
                          bn: `অন্য অর্ডার: ${formatTaka(orders.other_aov)}`,
                        },
                      },
                      {
                        label: { en: "Orders with installation", bn: "ইনস্টলেশনসহ অর্ডার" },
                        value: `${orders.with_installation} (${percent(share(orders.with_installation, orders.total))})`,
                        note: {
                          en: "Share of all orders; installation is ordered with a package",
                          bn: "সব অর্ডারের অংশ; ইনস্টলেশন প্যাকেজের সাথে অর্ডার হয়",
                        },
                      },
                    ]
                  : []),
                {
                  label: { en: "Quote → order within 7 days", bn: "কোটেশন → 7 দিনে অর্ডার" },
                  value: `${d.quote_to_order.ordered_within_7_days} (${percent(share(d.quote_to_order.ordered_within_7_days, d.quote_to_order.quotations))})`,
                  note: {
                    en: `of ${d.quote_to_order.quotations} saved quotations; the newest may still become orders`,
                    bn: `${d.quote_to_order.quotations}টি সেভ করা কোটেশনের মধ্যে; নতুনগুলো এখনো অর্ডার হতে পারে`,
                  },
                },
                {
                  label: { en: "Notify me → purchase", bn: "“স্টকে এলে জানান” → কেনা" },
                  value: `${d.notify_me.purchased} (${percent(share(d.notify_me.purchased, d.notify_me.notified_with_account))})`,
                  note: {
                    en: `of ${d.notify_me.notified_with_account} alerts sent to signed-in customers; ${d.notify_me.notified - d.notify_me.notified_with_account} sent to guests cannot be followed`,
                    bn: `লগইন করা গ্রাহকদের পাঠানো ${d.notify_me.notified_with_account}টি অ্যালার্টের মধ্যে; অতিথিদের পাঠানো ${d.notify_me.notified - d.notify_me.notified_with_account}টি অনুসরণ করা যায় না`,
                  },
                },
                {
                  label: { en: "Saved packages", bn: "সেভ করা প্যাকেজ" },
                  value: String(d.records.saved_packages),
                },
                {
                  label: { en: "Quotations accepted", bn: "গৃহীত কোটেশন" },
                  value: String(d.records.quotations_accepted),
                },
                {
                  label: { en: "Shared links", bn: "শেয়ার করা লিংক" },
                  value: String(d.records.shared_links),
                },
              ]}
            />
          </div>
        </>
      )}
    </section>
  );
}
