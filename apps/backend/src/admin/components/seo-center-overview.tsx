import { Badge, Button, Table, Text, toast } from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { shortDate } from "../lib/dates";
import { useLang, type Text as Pair } from "../lib/i18n";
import { usePermissions } from "../lib/permissions";
import { reportState } from "../lib/seo";
import { apiGet, apiPost, errorText, isApiMissing } from "../lib/sdk";
import { PageHeader } from "./notices";
import { ScrollTable } from "./scroll-table";

// SEO Center arrangement for Figma A09 (issue 529). The B · Modern shell is not this screen.
// Indexed pages, average position, clicks, and AI citations stay "Not connected" until issue 587.
// The issues table reads GET /admin/seo/issues from the report pull request; a missing route
// is an empty card, not an error. Sitemap counts are our own XML. Feeds are not submitted.

const LINK = "text-ui-fg-interactive-hover hover:underline";
const SEARCH_CONSOLE_SITEMAPS = "https://search.google.com/search-console/sitemaps";

type Impact = "high" | "medium" | "low";
type IssueRow = {
  type: string;
  impact: Impact;
  label: string;
  edit_path: string;
  alt_path?: string;
  alt_label?: string;
};
type IssuesResponse = {
  generated_at: string | null;
  complete: boolean;
  last_outcome: "success" | "incomplete" | "failed" | "never";
  total: number;
  counts: Record<string, number>;
  rows: IssueRow[];
};
type SitemapFile = { path: string; urls: number; ok: boolean };
type SitemapsResponse = {
  generated_at: string | null;
  complete: boolean;
  last_outcome: "success" | "incomplete" | "failed" | "never";
  last_run_at: string | null;
  en: number;
  bn: number;
  files: SitemapFile[];
  site_url: string | null;
};

const ISSUE_TYPES: { type: string; impact: Impact; label: Pair }[] = [
  {
    type: "mistaken_noindex",
    impact: "high",
    label: { en: "Hidden from Google by mistake", bn: "ভুলে Google থেকে লুকানো" },
  },
  {
    type: "duplicate_title",
    impact: "high",
    label: { en: "Duplicate titles", bn: "একই টাইটেল" },
  },
  {
    type: "featured_intro",
    impact: "high",
    label: { en: "Featured product without a unique intro", bn: "ফিচার্ড পণ্যে নিজস্ব ভূমিকা নেই" },
  },
  {
    type: "discontinued",
    impact: "high",
    label: { en: "Discontinued without a successor", bn: "বন্ধ পণ্যের বদলি নেই" },
  },
  {
    type: "missing_meta",
    impact: "medium",
    label: { en: "Missing meta description", bn: "মেটা বিবরণ নেই" },
  },
  {
    type: "out_of_stock",
    impact: "medium",
    label: { en: "Out of stock more than 60 days", bn: "60 দিনের বেশি স্টক নেই" },
  },
  {
    type: "missing_alt",
    impact: "low",
    label: { en: "Images without saved alt text", bn: "ছবিতে সেভ করা alt লেখা নেই" },
  },
];

const IMPACT: Record<Impact, { label: Pair; color: "red" | "orange" | "grey" }> = {
  high: { label: { en: "High", bn: "উচ্চ" }, color: "red" },
  medium: { label: { en: "Medium", bn: "মাঝারি" }, color: "orange" },
  low: { label: { en: "Low", bn: "কম" }, color: "grey" },
};

function editorPath(path: string | undefined): string | null {
  if (!path || !path.startsWith("/") || path.startsWith("//")) return null;
  return path;
}

/** Run audit calls the issues report. Submit sitemaps opens Search Console; it does not call an API. */
export function SeoCenterActions() {
  const { t } = useLang();
  const { can } = usePermissions();
  const qc = useQueryClient();
  const run = useMutation({
    mutationFn: () => apiPost<{ total: number }>("/admin/seo/issues/run", {}),
    onSuccess: () => {
      toast.success(t({ en: "The issues report has been run.", bn: "ইস্যু রিপোর্ট চালানো হয়েছে।" }));
      void qc.invalidateQueries({ queryKey: ["seo-issues"] });
    },
    onError: (e) => {
      if (isApiMissing(e)) {
        toast.error(
          t({
            en: "The issues report is not installed on this server yet.",
            bn: "এই সার্ভারে ইস্যু রিপোর্ট এখনো ইনস্টল হয়নি।",
          }),
        );
        return;
      }
      toast.error(t(errorText(e)));
    },
  });
  return (
    <>
      {can("content.publish") && (
        <Button
          size="small"
          variant="secondary"
          disabled={run.isPending}
          onClick={() => run.mutate()}
        >
          {t({ en: "Run audit", bn: "অডিট চালান" })}
        </Button>
      )}
      <Button
        size="small"
        variant="primary"
        onClick={() => window.open(SEARCH_CONSOLE_SITEMAPS, "_blank", "noopener,noreferrer")}
      >
        {t({ en: "Submit sitemaps", bn: "সাইটম্যাপ জমা দিন" })}
      </Button>
    </>
  );
}

function KpiCard({
  label,
  value,
  hint,
  bar,
}: {
  label: Pair;
  value: string;
  hint: Pair;
  bar: string;
}) {
  const { t } = useLang();
  return (
    <div className="bg-ui-bg-base border-ui-border-base flex flex-col gap-y-1 rounded-lg border px-4 py-3">
      <Text size="small" className="text-ui-fg-subtle">
        {t(label)}
      </Text>
      <Text weight="plus" lang={value === "—" ? undefined : "en"}>
        {value}
      </Text>
      <Text size="xsmall" className={bar}>
        {t(hint)}
      </Text>
    </div>
  );
}

const NOT_CONNECTED: Pair = { en: "Not connected", bn: "সংযুক্ত নয়" };

/** The five A09 figures. Four stay blank until Search Console and Bing are connected. */
export function SeoKpiRow() {
  const issues = useQuery({
    queryKey: ["seo-issues", "summary"],
    queryFn: () => apiGet<IssuesResponse>("/admin/seo/issues", { limit: 1, offset: 0 }),
    retry: false,
  });
  const missing = issues.isError && isApiMissing(issues.error);
  const data = issues.data;
  const pages = data && !missing ? String(data.total) : "—";
  const state = reportState(data);
  const pagesHint: Pair =
    state === "never"
      ? { en: "Not run yet", bn: "এখনো চলেনি" }
      : state === "unfinished"
        ? { en: "The last report did not finish", bn: "শেষ রিপোর্ট শেষ হয়নি" }
        : { en: "From the stored report", bn: "সেভ করা রিপোর্ট থেকে" };
  return (
    <div className="grid gap-3 px-6 py-4 sm:grid-cols-2 xl:grid-cols-5">
      <KpiCard
        label={{ en: "Indexed pages", bn: "ইনডেক্স করা পেজ" }}
        value="—"
        hint={NOT_CONNECTED}
        bar="text-ui-fg-muted"
      />
      <KpiCard
        label={{ en: "Avg. position", bn: "গড় অবস্থান" }}
        value="—"
        hint={NOT_CONNECTED}
        bar="text-ui-fg-muted"
      />
      <KpiCard
        label={{ en: "Clicks (28 days)", bn: "ক্লিক (28 দিন)" }}
        value="—"
        hint={NOT_CONNECTED}
        bar="text-ui-fg-muted"
      />
      <KpiCard
        label={{ en: "Pages with issues", bn: "ইস্যু থাকা পেজ" }}
        value={pages}
        hint={pagesHint}
        bar={data && data.total > 0 ? "text-ui-fg-interactive" : "text-ui-fg-muted"}
      />
      <KpiCard
        label={{ en: "AI citations (Bing)", bn: "AI উদ্ধৃতি (Bing)" }}
        value="—"
        hint={NOT_CONNECTED}
        bar="text-ui-fg-muted"
      />
    </div>
  );
}

/** Issues to fix. Counts come from the stored report. There is no Fix with AI button. */
export function SeoIssuesCard() {
  const { t, lang } = useLang();
  const issues = useQuery({
    queryKey: ["seo-issues", "list"],
    queryFn: () => apiGet<IssuesResponse>("/admin/seo/issues", { limit: 50, offset: 0 }),
    retry: false,
  });
  const missing = issues.isError && isApiMissing(issues.error);
  const data = missing ? undefined : issues.data;
  return (
    <>
      <PageHeader
        level="h2"
        langSwitch={false}
        title={{ en: "Issues to fix", bn: "ঠিক করার ইস্যু" }}
        help={{
          en: "From the stored report. Copied product text and Fix with AI are not in this version. While stock tracking is off, the 60-day count stays at 0.",
          bn: "সেভ করা রিপোর্ট থেকে। কপি করা পণ্যের লেখা ও Fix with AI এই সংস্করণে নেই। স্টক ট্র্যাকিং বন্ধ থাকলে 60 দিনের সংখ্যা 0 থাকে।",
        }}
      />
      {missing && (
        <div className="px-6 py-4">
          <Text size="small" className="text-ui-fg-subtle">
            {t({
              en: "The issues report is not installed on this server yet.",
              bn: "এই সার্ভারে ইস্যু রিপোর্ট এখনো ইনস্টল হয়নি।",
            })}
          </Text>
        </div>
      )}
      {issues.isError && !missing && (
        <div className="px-6 py-4">
          <Text size="small" className="text-ui-fg-error" role="alert">
            {t(errorText(issues.error))}
          </Text>
        </div>
      )}
      {data && (
        <ScrollTable label={{ en: "Issues to fix", bn: "ঠিক করার ইস্যু" }}>
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>{t({ en: "Issue", bn: "ইস্যু" })}</Table.HeaderCell>
              <Table.HeaderCell>{t({ en: "Pages", bn: "পেজ" })}</Table.HeaderCell>
              <Table.HeaderCell>{t({ en: "Impact", bn: "প্রভাব" })}</Table.HeaderCell>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {ISSUE_TYPES.map((issue) => {
              const count = data.counts[issue.type] ?? 0;
              const sample = data.rows.find((row) => row.type === issue.type);
              const href = editorPath(sample?.edit_path);
              return (
                <Table.Row key={issue.type}>
                  <Table.Cell className="max-w-80 whitespace-normal">
                    {href && count > 0 ? (
                      <Link to={href} className={LINK}>
                        {t(issue.label)}
                      </Link>
                    ) : (
                      t(issue.label)
                    )}
                  </Table.Cell>
                  <Table.Cell>{count}</Table.Cell>
                  <Table.Cell>
                    <Badge size="2xsmall" color={IMPACT[issue.impact].color}>
                      {t(IMPACT[issue.impact].label)}
                    </Badge>
                  </Table.Cell>
                </Table.Row>
              );
            })}
          </Table.Body>
        </ScrollTable>
      )}
      {data && data.rows.length > 0 && (
        <ul className="flex flex-col gap-y-1 px-6 py-4">
          {data.rows.slice(0, 8).map((row) => {
            const href = editorPath(row.edit_path);
            const alt = editorPath(row.alt_path);
            return (
              <li key={`${row.type}-${row.edit_path}`} className="flex flex-wrap gap-x-2">
                {href ? (
                  <Link to={href} className={LINK}>
                    <Text size="small">{row.label}</Text>
                  </Link>
                ) : (
                  <Text size="small">{row.label}</Text>
                )}
                {alt && (
                  <Link to={alt} className={LINK}>
                    <Text size="small">{t({ en: "Show alternatives", bn: "বিকল্প দেখান" })}</Text>
                  </Link>
                )}
              </li>
            );
          })}
          {data.total > data.rows.length && (
            <li>
              <Text size="small" className="text-ui-fg-subtle" lang={lang}>
                {t({
                  en: `${data.total} in the report. Open a row to edit one page.`,
                  bn: `রিপোর্টে ${data.total}টি। একটি পেজ খুলতে সারিতে যান।`,
                })}
              </Text>
            </li>
          )}
        </ul>
      )}
    </>
  );
}

export function SeoRedirectsCard() {
  const { t } = useLang();
  return (
    <div className="flex items-center justify-between gap-x-4 px-6 py-4">
      <div className="flex flex-col gap-y-1">
        <Text weight="plus">{t({ en: "Redirects", bn: "রিডাইরেক্ট" })}</Text>
        <Text size="small" className="text-ui-fg-subtle">
          {t({
            en: "Add, import, and retire redirects on their own page. This screen does not edit them.",
            bn: "রিডাইরেক্ট যোগ, ইমপোর্ট ও বন্ধ করা হয় আলাদা পেজে। এই স্ক্রিনে সেগুলো এডিট হয় না।",
          })}
        </Text>
      </div>
      <Link to="/redirects" className={LINK}>
        {t({ en: "Open redirects", bn: "রিডাইরেক্ট খুলুন" })}
      </Link>
    </div>
  );
}

const RULES: { title: Pair; detail: Pair }[] = [
  {
    title: { en: "Noindex on search and filtered lists", bn: "সার্চ ও ফিল্টার করা তালিকায় noindex" },
    detail: {
      en: "On. Search, cart, checkout, account, and filtered lists stay out of search engines.",
      bn: "চালু। সার্চ, কার্ট, চেকআউট, অ্যাকাউন্ট ও ফিল্টার করা তালিকা সার্চ ইঞ্জিনের বাইরে থাকে।",
    },
  },
  {
    title: { en: "Bangla hreflang pairs", bn: "বাংলা hreflang জোড়া" },
    detail: {
      en: "On. English and /bn pages point at each other.",
      bn: "চালু। ইংরেজি ও /bn পেজ একে অপরকে দেখায়।",
    },
  },
];

/** Sitemap file list and the two indexing rules that are already live. Not switches. */
export function SeoCrawlingCard() {
  const { t, lang } = useLang();
  const { can } = usePermissions();
  const qc = useQueryClient();
  const counts = useQuery({
    queryKey: ["seo-sitemaps"],
    queryFn: () => apiGet<SitemapsResponse>("/admin/seo/sitemaps"),
  });
  const refresh = useMutation({
    mutationFn: () => apiPost<SitemapsResponse>("/admin/seo/sitemaps", {}),
    onSuccess: () => {
      toast.success(t({ en: "Sitemap counts updated.", bn: "সাইটম্যাপের সংখ্যা আপডেট হয়েছে।" }));
      void qc.invalidateQueries({ queryKey: ["seo-sitemaps"] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
  const data = counts.data;
  return (
    <>
      <PageHeader
        level="h2"
        langSwitch={false}
        title={{ en: "Crawling and indexing", bn: "ক্রলিং ও ইনডেক্সিং" }}
        help={{
          en: "URL counts from the shop’s own sitemap files. English and /bn are counted apart.",
          bn: "শপের নিজস্ব সাইটম্যাপ ফাইল থেকে URL-এর সংখ্যা। ইংরেজি ও /bn আলাদা করে গোনা হয়।",
        }}
        actions={
          can("content.publish") ? (
            <Button
              size="small"
              variant="secondary"
              disabled={refresh.isPending}
              onClick={() => refresh.mutate()}
            >
              {t({ en: "Count URLs", bn: "URL গুনুন" })}
            </Button>
          ) : undefined
        }
      />
      <div className="flex flex-col gap-y-3 px-6 py-4">
        {counts.isError && (
          <Text size="small" className="text-ui-fg-error" role="alert">
            {t(errorText(counts.error))}
          </Text>
        )}
        {data && (
          <Text size="small">
            {t({
              en: `English ${data.en} · Bangla ${data.bn}`,
              bn: `ইংরেজি ${data.en} · বাংলা ${data.bn}`,
            })}
            {data.generated_at
              ? ` · ${t({ en: "counted", bn: "গণনা" })} ${shortDate(data.generated_at, lang)}`
              : ` · ${t({ en: "not counted yet", bn: "এখনো গণনা হয়নি" })}`}
            {data.last_outcome === "incomplete" || data.last_outcome === "failed"
              ? ` · ${t({ en: "the last count did not finish", bn: "শেষ গণনা শেষ হয়নি" })}`
              : ""}
          </Text>
        )}
        {data && data.files.length > 0 && (
          <ul className="flex flex-col gap-y-1">
            {data.files.map((file) => (
              <li key={file.path} className="flex items-center gap-x-2">
                <Badge size="2xsmall" color={file.ok ? "green" : "red"}>
                  {file.ok
                    ? t({ en: "Read", bn: "পড়া হয়েছে" })
                    : t({ en: "Not read", bn: "পড়া হয়নি" })}
                </Badge>
                <Text size="small">
                  {file.path} · {file.urls}
                </Text>
              </li>
            ))}
          </ul>
        )}
        {RULES.map((rule) => (
          <div key={rule.title.en} className="flex flex-col gap-y-1">
            <div className="flex items-center gap-x-2">
              <Badge size="2xsmall" color="green">
                {t({ en: "On", bn: "চালু" })}
              </Badge>
              <Text size="small" weight="plus">
                {t(rule.title)}
              </Text>
            </div>
            <Text size="small" className="text-ui-fg-subtle">
              {t(rule.detail)}
            </Text>
          </div>
        ))}
      </div>
    </>
  );
}

/** Feed files exist. Nothing is sent to Merchant Center or Meta. */
export function SeoFeedCard() {
  const { t } = useLang();
  const counts = useQuery({
    queryKey: ["seo-sitemaps"],
    queryFn: () => apiGet<SitemapsResponse>("/admin/seo/sitemaps"),
  });
  const site = counts.data?.site_url;
  return (
    <>
      <PageHeader
        level="h2"
        langSwitch={false}
        title={{ en: "Product feeds", bn: "প্রোডাক্ট ফিড" }}
        help={{
          en: "Not submitted. Merchant Center stays on hold until the stock count. These files are not sent anywhere from this screen.",
          bn: "জমা দেওয়া হয়নি। স্টক গণনা না হওয়া পর্যন্ত Merchant Center আটকে আছে। এই স্ক্রিন থেকে ফাইল কোথাও পাঠানো হয় না।",
        }}
      />
      <div className="flex flex-col gap-y-2 px-6 py-4">
        <div className="flex items-center gap-x-2">
          <Badge size="2xsmall" color="grey">
            {t(NOT_CONNECTED)}
          </Badge>
          <Text size="small">Google Merchant Center</Text>
        </div>
        <div className="flex items-center gap-x-2">
          <Badge size="2xsmall" color="grey">
            {t({ en: "Not submitted", bn: "জমা দেওয়া হয়নি" })}
          </Badge>
          <Text size="small">Meta</Text>
        </div>
        {site && (
          <Text size="small">
            <a href={`${site}/feeds/google.xml`} target="_blank" rel="noreferrer" className={LINK}>
              google.xml
            </a>
            {" · "}
            <a href={`${site}/feeds/meta.csv`} target="_blank" rel="noreferrer" className={LINK}>
              meta.csv
            </a>
          </Text>
        )}
      </div>
    </>
  );
}
