import { defineRouteConfig } from "@medusajs/admin-sdk";
import { MagnifyingGlass } from "@medusajs/icons";
import {
  Badge,
  Button,
  Container,
  Input,
  Label,
  Select,
  Switch,
  Table,
  Text,
  Textarea,
  toast,
  usePrompt,
} from "@medusajs/ui";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CRAWLERS, type CrawlerId } from "@technova/clients/robots";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  SeoCenterActions,
  SeoCrawlingCard,
  SeoFeedCard,
  SeoIssuesCard,
  SeoKpiRow,
  SeoRedirectsCard,
} from "../../components/seo-center-overview";
import { NoAccess, PageHeader, SearchInput } from "../../components/notices";
import { SeoMetricsSection } from "../../components/seo-metrics-section";
import { SeoIssuesSection } from "../../components/seo-issues-section";
import { SeoFeedStatus } from "../../components/seo-feed-status";
import { SeoTemplatesSection } from "../../components/seo-templates-section";
import { shortDate } from "../../lib/dates";
import { useLang, type Text as Pair } from "../../lib/i18n";
import { useReachablePage } from "../../lib/paging";
import { usePermissions } from "../../lib/permissions";
import { apiGet, apiPost, errorText } from "../../lib/sdk";
import { tokenFromPaste } from "../../lib/seo";
import { FilterTabs } from "../../components/filter-tabs";
import { ScrollTable } from "../../components/scroll-table";

// SEO Center (issue 511, Figma A09 144:1931). IndexNow (issue 523): status, today's count and
// the launch-day "submit all". Indexing: which products search engines may index and why not,
// and the page rules behind it. Viewing needs `content.view`; submitting needs `content.publish`
// (the server checks both and audits the submit). Search engines (issue 526): verification
// tokens and a manual status per account, stored as the `seo` setting (audited settings route;
// read `settings.view` or `content.view`, save `settings.edit` or `content.publish`). Search
// metrics (issue 587) read Search Console into a snapshot. Crawlers (issue 520): the `robots`
// setting lists the crawlers robots.txt blocks; same rights.

type IndexNowStatus = {
  enabled: boolean;
  key_url: string | null;
  log: {
    day: string;
    count: number;
    last_at: string;
    last_status: number | null;
    last_urls: number;
  } | null;
};

/** Today's count in Dhaka (the log's `day` is a Dhaka date). */
const dhakaToday = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(new Date());

function IndexNowSection() {
  const { t, lang } = useLang();
  const { can } = usePermissions();
  const qc = useQueryClient();
  const prompt = usePrompt();
  const status = useQuery({
    queryKey: ["seo-indexnow"],
    queryFn: () => apiGet<IndexNowStatus>("/admin/seo/indexnow"),
  });
  const submit = useMutation({
    mutationFn: () =>
      apiPost<{ urls: number; sent: number; status: number | null }>("/admin/seo/indexnow", {}),
    onSuccess: (r) => {
      if (r.sent) {
        toast.success(
          t({
            en: `${r.sent} pages sent to IndexNow`,
            bn: `${r.sent}টি পেজ IndexNow-এ পাঠানো হয়েছে`,
          }),
        );
      } else {
        toast.error(
          t({
            en: `IndexNow did not accept the pages (answer ${r.status ?? "none"})`,
            bn: `IndexNow পেজগুলো নেয়নি (উত্তর ${r.status ?? "নেই"})`,
          }),
        );
      }
      void qc.invalidateQueries({ queryKey: ["seo-indexnow"] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });

  async function confirmSubmit() {
    const ok = await prompt({
      title: t({ en: "Send every page to IndexNow?", bn: "সব পেজ IndexNow-এ পাঠাবেন?" }),
      description: t({
        en: "Use this once on launch day or after a big catalogue change. Changes are sent on their own after that.",
        bn: "লঞ্চের দিন বা বড় ক্যাটালগ পরিবর্তনের পর একবার ব্যবহার করুন। এরপর পরিবর্তন নিজে থেকেই পাঠানো হয়।",
      }),
      confirmText: t({ en: "Send all", bn: "সব পাঠান" }),
      cancelText: t({ en: "Cancel", bn: "বাতিল" }),
    });
    if (ok) submit.mutate();
  }

  const data = status.data;
  const log = data?.log;
  const today = log && log.day === dhakaToday() ? log.count : 0;
  const okAnswer = log?.last_status === 200 || log?.last_status === 202;

  return (
    <div className="flex flex-col gap-y-3 px-6 py-4">
      <div className="flex items-center justify-between gap-x-4">
        <div className="flex items-center gap-x-2">
          <Text weight="plus">IndexNow</Text>
          {data && (
            <Badge size="2xsmall" color={data.enabled ? "green" : "grey"}>
              {data.enabled ? t({ en: "On", bn: "চালু" }) : t({ en: "Off", bn: "বন্ধ" })}
            </Badge>
          )}
        </div>
        {data?.enabled && can("content.publish") && (
          <Button
            size="small"
            variant="secondary"
            disabled={submit.isPending}
            onClick={confirmSubmit}
          >
            {t({ en: "Submit all pages", bn: "সব পেজ জমা দিন" })}
          </Button>
        )}
      </div>
      <Text size="small" className="text-ui-fg-subtle">
        {t({
          en: "Tells Bing and other search engines when a product or category page changes, so they visit it again within minutes. Google uses the sitemaps instead. Pages hidden from Google are never sent.",
          bn: "কোনো প্রোডাক্ট বা ক্যাটাগরি পেজ বদলালে Bing ও অন্যান্য সার্চ ইঞ্জিনকে জানায়, যাতে তারা কয়েক মিনিটের মধ্যে আবার দেখে। Google এর বদলে সাইটম্যাপ ব্যবহার করে। Google থেকে লুকানো পেজ কখনো পাঠানো হয় না।",
        })}
      </Text>
      {status.isError && (
        <Text size="small" className="text-ui-fg-error">
          {t(errorText(status.error))}
        </Text>
      )}
      {data && !data.enabled && (
        <Text size="small" className="text-ui-fg-subtle">
          {t({
            en: "Off on this installation: there is no IndexNow key (INDEXNOW_KEY), or this is not the live shop’s address. It runs on production only.",
            bn: "এই ইনস্টলেশনে বন্ধ: IndexNow কী (INDEXNOW_KEY) নেই, অথবা এটি লাইভ শপের ঠিকানা নয়। শুধু প্রোডাকশনে চলে।",
          })}
        </Text>
      )}
      {data?.enabled && (
        <Text size="small">
          {t({ en: `IndexNow · ${today} today`, bn: `IndexNow · আজ ${today}` })}
          {log &&
            ` · ${t({ en: "last sent", bn: "শেষ পাঠানো" })} ${shortDate(log.last_at, lang)} (${
              okAnswer
                ? t({ en: "accepted", bn: "গ্রহণ করেছে" })
                : t({
                    en: `answer ${log.last_status ?? "none"}`,
                    bn: `উত্তর ${log.last_status ?? "নেই"}`,
                  })
            })`}
        </Text>
      )}
    </div>
  );
}

const LINK = "text-ui-fg-interactive-hover hover:underline";
const PAGE = 50;

type Filter =
  | "noindex"
  | "indexable"
  | "all"
  | "draft"
  | "no_photo"
  | "unapproved_copy"
  | "unchecked_copy"
  | "staff";
type Reason = Exclude<Filter, "noindex" | "indexable" | "all">;
type IndexabilityRow = {
  id: string;
  title: string;
  handle: string;
  indexable: boolean;
  reasons: Reason[];
};
type IndexabilityResponse = {
  products: IndexabilityRow[];
  count: number;
  counts: Record<Filter, number>;
  site_url: string | null;
};

const REASON: Record<Reason, Pair> = {
  draft: { en: "Draft", bn: "খসড়া" },
  no_photo: { en: "No photo", bn: "ছবি নেই" },
  unapproved_copy: { en: "Own text not approved", bn: "নিজস্ব লেখা অনুমোদিত নয়" },
  unchecked_copy: { en: "Text not checked", bn: "লেখা যাচাই হয়নি" },
  staff: { en: "Hidden by staff", bn: "স্টাফ লুকিয়েছেন" },
};

const FILTER_TABS: { filter: Filter; label: Pair }[] = [
  { filter: "noindex", label: { en: "Hidden from search", bn: "সার্চ থেকে লুকানো" } },
  { filter: "indexable", label: { en: "In search", bn: "সার্চে আছে" } },
  ...(Object.keys(REASON) as Reason[]).map((r) => ({ filter: r, label: REASON[r] })),
  { filter: "all", label: { en: "All", bn: "সব" } },
];

/** What the shop keeps out of search engines, page type by page type (technical-seo-spec). */
const RULES: Pair[] = [
  {
    en: "Product pages: hidden without a photo, while the shop's own text is not approved, or when “Hide from Google” is on.",
    bn: "প্রোডাক্ট পেজ: ছবি না থাকলে, শপের নিজস্ব লেখা অনুমোদিত না হলে, বা “Google থেকে লুকান” চালু থাকলে লুকানো।",
  },
  {
    en: "Bangla product pages (/bn) stay hidden until the product text is translated.",
    bn: "বাংলা প্রোডাক্ট পেজ (/bn) পণ্যের লেখা অনুবাদ না হওয়া পর্যন্ত লুকানো থাকে।",
  },
  {
    en: "Category pages: hidden while they list no product.",
    bn: "ক্যাটাগরি পেজ: কোনো পণ্য না থাকলে লুকানো।",
  },
  {
    en: "Filtered category and brand lists are hidden, except the filter pages set up under Categories.",
    bn: "ফিল্টার করা ক্যাটাগরি ও ব্র্যান্ড তালিকা লুকানো, শুধু ক্যাটাগরিতে তৈরি ফিল্টার পেজ ছাড়া।",
  },
  {
    en: "Search results, cart, checkout and account pages are always hidden. Test and staging sites block all search engines.",
    bn: "সার্চ রেজাল্ট, কার্ট, চেকআউট ও অ্যাকাউন্ট পেজ সবসময় লুকানো। টেস্ট ও স্টেজিং সাইট সব সার্চ ইঞ্জিনকে আটকায়।",
  },
];

function IndexingSection() {
  const { t, lang } = useLang();
  const [filter, setFilter] = useState<Filter>("noindex");
  const [input, setInput] = useState("");
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  // Ask the server once typing pauses (300 ms), not on every key: it reads the whole catalogue.
  useEffect(() => {
    const id = setTimeout(() => {
      setSearch(input.trim());
      setOffset(0);
    }, 300);
    return () => clearTimeout(id);
  }, [input]);
  const q = useQuery({
    queryKey: ["seo-indexability", filter, search, offset],
    queryFn: () =>
      apiGet<IndexabilityResponse>("/admin/seo/indexability", {
        filter,
        q: search,
        limit: PAGE,
        offset,
      }),
    placeholderData: keepPreviousData,
  });
  // Its last row gone (deleted, moved): back to the last page that has rows (issue 2085).
  useReachablePage(offset, q.data?.count, PAGE, setOffset);
  const rows = q.data?.products ?? [];
  const count = q.data?.count ?? 0;
  const site = q.data?.site_url;

  return (
    <>
      <PageHeader
        level="h2"
        langSwitch={false}
        title={{ en: "Indexing", bn: "ইনডেক্সিং" }}
        help={{
          en: "Which product pages search engines may show, and why the others are hidden. Fix the reason in the product to bring it back.",
          bn: "কোন প্রোডাক্ট পেজ সার্চ ইঞ্জিন দেখাতে পারে, আর বাকিগুলো কেন লুকানো। পণ্যে কারণটি ঠিক করলে আবার দেখাবে।",
        }}
      />
      <div className="flex flex-col gap-y-2 px-6 py-4">
        <Text weight="plus" size="small">
          {t({ en: "Rules", bn: "নিয়ম" })}
        </Text>
        <ul className="text-ui-fg-subtle flex list-disc flex-col gap-y-1 pl-5">
          {RULES.map((r) => (
            <li key={r.en}>
              <Text size="small">{t(r)}</Text>
            </li>
          ))}
        </ul>
        {site && (
          <Text size="small">
            <a href={`${site}/robots.txt`} target="_blank" rel="noreferrer" className={LINK}>
              robots.txt
            </a>
            {" · "}
            <a href={`${site}/sitemap.xml`} target="_blank" rel="noreferrer" className={LINK}>
              sitemap.xml
            </a>
            {" · "}
            <a href={`${site}/sitemaps/bn.xml`} target="_blank" rel="noreferrer" className={LINK}>
              sitemaps/bn.xml
            </a>
          </Text>
        )}
      </div>
      <FilterTabs
        value={filter}
        onValueChange={(next) => {
          setFilter(next);
          setOffset(0);
        }}
        tabs={FILTER_TABS.map(({ filter: value, label }) => ({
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
            placeholder={t({ en: "Search name or handle", bn: "নাম বা হ্যান্ডেল খুঁজুন" })}
            value={input}
            onChange={(e) => setInput(e.target.value)}
          />
        </div>
        {q.isError && (
          <div className="px-6 py-4">
            <Text size="small" className="text-ui-fg-error" role="alert">
              {t(errorText(q.error))}
            </Text>
          </div>
        )}
        {rows.length > 0 && (
          <ScrollTable label={{ en: "Products and search engines", bn: "পণ্য ও সার্চ ইঞ্জিন" }}>
            <Table.Header>
              <Table.Row>
                <Table.HeaderCell>{t({ en: "Product", bn: "পণ্য" })}</Table.HeaderCell>
                <Table.HeaderCell>{t({ en: "Search engines", bn: "সার্চ ইঞ্জিন" })}</Table.HeaderCell>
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
                  <Table.Cell>
                    <div className="flex flex-wrap gap-1">
                      {r.indexable ? (
                        <Badge size="2xsmall" color="green">
                          {t({ en: "In search", bn: "সার্চে আছে" })}
                        </Badge>
                      ) : (
                        r.reasons.map((reason) => (
                          <Badge key={reason} size="2xsmall" color="orange">
                            {t(REASON[reason])}
                          </Badge>
                        ))
                      )}
                    </div>
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </ScrollTable>
        )}
        {q.data && count === 0 && (
          <div className="px-6 py-4">
            <Text size="small" className="text-ui-fg-subtle">
              {t({ en: "No products here.", bn: "এখানে কোনো পণ্য নেই।" })}
            </Text>
          </div>
        )}
        <Table.Pagination
          count={count}
          pageSize={PAGE}
          pageIndex={Math.floor(offset / PAGE)}
          pageCount={Math.max(1, Math.ceil(count / PAGE))}
          canPreviousPage={offset > 0}
          canNextPage={offset + PAGE < count}
          previousPage={() => setOffset(Math.max(0, offset - PAGE))}
          nextPage={() => setOffset(offset + PAGE)}
        />
      </FilterTabs>
    </>
  );
}

type ConnectionKey = "search_console" | "bing_webmaster" | "merchant_center" | "business_profile";
type ConnectionStatus = "not_connected" | "pending" | "connected";
type Seo = {
  verification: { google: string; bing: string };
  connections: Record<ConnectionKey, { status: ConnectionStatus; note: string }>;
};

const NONE = { status: "not_connected" as const, note: "" };
const EMPTY_SEO: Seo = {
  verification: { google: "", bing: "" },
  connections: {
    search_console: NONE,
    bing_webmaster: NONE,
    merchant_center: NONE,
    business_profile: NONE,
  },
};

const STATUS: Record<ConnectionStatus, { label: Pair; color: "grey" | "orange" | "green" }> = {
  not_connected: { label: { en: "Not connected", bn: "সংযুক্ত নয়" }, color: "grey" },
  pending: { label: { en: "Pending review", bn: "যাচাই চলছে" }, color: "orange" },
  connected: { label: { en: "Connected", bn: "সংযুক্ত" }, color: "green" },
};

/** Each account with the page where staff manage it (and submit the sitemaps, where there is one). */
const CONNECTIONS: { key: ConnectionKey; name: string; href: string; action: Pair }[] = [
  {
    key: "search_console",
    name: "Google Search Console",
    href: "https://search.google.com/search-console/sitemaps",
    action: { en: "Submit sitemaps", bn: "সাইটম্যাপ জমা দিন" },
  },
  {
    key: "bing_webmaster",
    name: "Bing Webmaster Tools",
    href: "https://www.bing.com/webmasters/sitemaps",
    action: { en: "Submit sitemaps", bn: "সাইটম্যাপ জমা দিন" },
  },
  {
    key: "merchant_center",
    name: "Google Merchant Center",
    href: "https://merchants.google.com/",
    action: { en: "Open", bn: "খুলুন" },
  },
  {
    key: "business_profile",
    name: "Google Business Profile",
    href: "https://business.google.com/",
    action: { en: "Open", bn: "খুলুন" },
  },
];

function SearchEnginesSection() {
  const { t } = useLang();
  const { can } = usePermissions();
  const qc = useQueryClient();
  const canEdit = can("settings.edit") || can("content.publish");
  const [draft, setDraft] = useState<Seo | null>(null);
  const stored = useQuery({
    queryKey: ["settings", "seo"],
    queryFn: () => apiGet<{ value: Seo | null }>("/admin/settings/seo"),
  });
  const value = draft ?? stored.data?.value ?? EMPTY_SEO;
  const save = useMutation({
    mutationFn: (next: Seo) => apiPost("/admin/settings/seo", { value: next }),
    onSuccess: () => {
      toast.success(t({ en: "Saved", bn: "সেভ হয়েছে" }));
      setDraft(null);
      void qc.invalidateQueries({ queryKey: ["settings", "seo"] });
    },
    // The server says which field it refused.
    onError: (e) => toast.error(t(errorText(e))),
  });
  const set = (fn: (v: Seo) => Seo) => setDraft(fn(structuredClone(value)));

  return (
    <>
      <PageHeader
        level="h2"
        langSwitch={false}
        title={{ en: "Search engines", bn: "সার্চ ইঞ্জিন" }}
        help={{
          en: "Verification codes from Search Console and Bing, and where each account stands. The codes are added to the live shop only (never to test sites).",
          bn: "Search Console ও Bing-এর যাচাই কোড, আর প্রতিটি অ্যাকাউন্টের অবস্থা। কোডগুলো শুধু লাইভ শপে যোগ হয় (টেস্ট সাইটে কখনো নয়)।",
        }}
      />
      {stored.isError ? (
        <div className="px-6 py-4">
          <Text size="small" className="text-ui-fg-error" role="alert">
            {t(errorText(stored.error))}
          </Text>
        </div>
      ) : (
        <form
          className="flex flex-col gap-y-4 px-6 py-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (draft && !save.isPending) save.mutate(draft);
          }}
        >
          <div className="grid gap-4 md:grid-cols-2">
            {(
              [
                ["google", "Google Search Console", "google-site-verification"],
                ["bing", "Bing Webmaster Tools", "msvalidate.01"],
              ] as const
            ).map(([k, name, meta]) => (
              <div key={k} className="flex flex-col gap-y-1">
                <Label htmlFor={`seo-${k}`} size="small">
                  {t({ en: `${name} verification code`, bn: `${name} যাচাই কোড` })}
                </Label>
                <Input
                  id={`seo-${k}`}
                  size="small"
                  disabled={!canEdit}
                  placeholder={`<meta name="${meta}" content="…">`}
                  value={value.verification[k]}
                  onChange={(e) =>
                    set((v) => {
                      v.verification[k] = tokenFromPaste(e.target.value);
                      return v;
                    })
                  }
                />
              </div>
            ))}
          </div>
          <Text size="small" className="text-ui-fg-subtle">
            {t({
              en: "Paste the whole meta tag or only its code. Not needed when the account is verified through DNS (a domain property).",
              bn: "পুরো meta ট্যাগ বা শুধু কোডটি পেস্ট করুন। DNS দিয়ে যাচাই করা অ্যাকাউন্টে (ডোমেইন প্রোপার্টি) লাগবে না।",
            })}
          </Text>
          <ScrollTable label={{ en: "Search engine accounts", bn: "সার্চ ইঞ্জিনের অ্যাকাউন্ট" }}>
            <Table.Header>
              <Table.Row>
                <Table.HeaderCell>{t({ en: "Account", bn: "অ্যাকাউন্ট" })}</Table.HeaderCell>
                <Table.HeaderCell>{t({ en: "Status", bn: "অবস্থা" })}</Table.HeaderCell>
                <Table.HeaderCell>{t({ en: "Note", bn: "নোট" })}</Table.HeaderCell>
                <Table.HeaderCell />
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {CONNECTIONS.map((c) => {
                const row = value.connections[c.key];
                return (
                  <Table.Row key={c.key}>
                    <Table.Cell>{c.name}</Table.Cell>
                    <Table.Cell>
                      {canEdit ? (
                        <Select
                          size="small"
                          value={row.status}
                          onValueChange={(s) =>
                            set((v) => {
                              v.connections[c.key].status = s as ConnectionStatus;
                              return v;
                            })
                          }
                        >
                          <Select.Trigger
                            aria-label={t({ en: `${c.name} status`, bn: `${c.name} অবস্থা` })}
                          >
                            <Select.Value />
                          </Select.Trigger>
                          <Select.Content>
                            {(Object.keys(STATUS) as ConnectionStatus[]).map((s) => (
                              <Select.Item key={s} value={s}>
                                {t(STATUS[s].label)}
                              </Select.Item>
                            ))}
                          </Select.Content>
                        </Select>
                      ) : (
                        <Badge size="2xsmall" color={STATUS[row.status].color}>
                          {t(STATUS[row.status].label)}
                        </Badge>
                      )}
                    </Table.Cell>
                    <Table.Cell className="min-w-60">
                      <Textarea
                        rows={1}
                        disabled={!canEdit}
                        maxLength={500}
                        aria-label={t({ en: `${c.name} note`, bn: `${c.name} নোট` })}
                        value={row.note}
                        onChange={(e) =>
                          set((v) => {
                            v.connections[c.key].note = e.target.value;
                            return v;
                          })
                        }
                      />
                    </Table.Cell>
                    <Table.Cell className="text-right">
                      <a href={c.href} target="_blank" rel="noreferrer" className={LINK}>
                        {t(c.action)}
                      </a>
                    </Table.Cell>
                  </Table.Row>
                );
              })}
            </Table.Body>
          </ScrollTable>
          {canEdit && (
            <div className="flex justify-end gap-x-2">
              <Button
                size="small"
                variant="secondary"
                type="button"
                disabled={!draft || save.isPending}
                onClick={() => setDraft(null)}
              >
                {t({ en: "Cancel", bn: "বাতিল" })}
              </Button>
              <Button size="small" type="submit" disabled={!draft || save.isPending}>
                {t({ en: "Save", bn: "সেভ করুন" })}
              </Button>
            </div>
          )}
        </form>
      )}
    </>
  );
}

const CRAWLER_GROUPS: { group: "search" | "training"; title: Pair; help: Pair }[] = [
  {
    group: "search",
    title: { en: "Search and AI answers", bn: "সার্চ ও AI উত্তর" },
    help: {
      en: "Keep these on: switching one off takes the shop out of that search engine or AI answer service.",
      bn: "এগুলো চালু রাখুন: কোনোটি বন্ধ করলে শপটি সেই সার্চ ইঞ্জিন বা AI উত্তর সেবা থেকে বাদ পড়বে।",
    },
  },
  {
    group: "training",
    title: { en: "AI training", bn: "AI প্রশিক্ষণ" },
    help: {
      en: "Your choice: these collect pages to train AI models. Allowed by default.",
      bn: "আপনার পছন্দ: এগুলো AI মডেল প্রশিক্ষণের জন্য পেজ সংগ্রহ করে। ডিফল্টভাবে অনুমতি আছে।",
    },
  },
];

function CrawlersSection() {
  const { t } = useLang();
  const { can } = usePermissions();
  const qc = useQueryClient();
  const prompt = usePrompt();
  const canEdit = can("settings.edit") || can("content.publish");
  const stored = useQuery({
    queryKey: ["settings", "robots"],
    queryFn: () => apiGet<{ value: { blocked: CrawlerId[] } | null }>("/admin/settings/robots"),
  });
  const blocked = stored.data?.value?.blocked ?? [];
  const save = useMutation({
    mutationFn: (next: CrawlerId[]) =>
      apiPost("/admin/settings/robots", { value: { blocked: next } }),
    onSuccess: () => {
      toast.success(t({ en: "robots.txt updated", bn: "robots.txt আপডেট হয়েছে" }));
      void qc.invalidateQueries({ queryKey: ["settings", "robots"] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });

  async function toggle(id: CrawlerId, allow: boolean, group: "search" | "training", name: string) {
    if (!allow && group === "search") {
      const ok = await prompt({
        title: t({ en: `Block ${name}?`, bn: `${name} বন্ধ করবেন?` }),
        description: t({
          en: "The shop will drop out of this service's results. Only do this if you are sure.",
          bn: "এই সেবার ফলাফল থেকে শপটি বাদ পড়বে। নিশ্চিত হলে তবেই করুন।",
        }),
        confirmText: t({ en: "Block", bn: "বন্ধ করুন" }),
        cancelText: t({ en: "Cancel", bn: "বাতিল" }),
      });
      if (!ok) return;
    }
    save.mutate(allow ? blocked.filter((b) => b !== id) : [...blocked, id]);
  }

  return (
    <>
      <PageHeader
        level="h2"
        langSwitch={false}
        title={{ en: "Crawlers (robots.txt)", bn: "ক্রলার (robots.txt)" }}
        help={{
          en: "Which crawlers may read the shop. A change is live in robots.txt at once. Cart, checkout, account, search and filtered lists are always kept out.",
          bn: "কোন ক্রলার শপ পড়তে পারবে। পরিবর্তন সঙ্গে সঙ্গে robots.txt-এ কার্যকর হয়। কার্ট, চেকআউট, অ্যাকাউন্ট, সার্চ ও ফিল্টার করা তালিকা সবসময় বাদ থাকে।",
        }}
      />
      {stored.isError ? (
        <div className="px-6 py-4">
          <Text size="small" className="text-ui-fg-error" role="alert">
            {t(errorText(stored.error))}
          </Text>
        </div>
      ) : (
        <div className="flex flex-col gap-y-4 px-6 py-4">
          {CRAWLER_GROUPS.map((g) => (
            <fieldset key={g.group} className="flex flex-col gap-y-2">
              <legend>
                <Text weight="plus" size="small">
                  {t(g.title)}
                </Text>
              </legend>
              <Text size="small" className="text-ui-fg-subtle">
                {t(g.help)}
              </Text>
              <div className="grid gap-2 md:grid-cols-2">
                {CRAWLERS.filter((c) => c.group === g.group).map((c) => {
                  const allowed = !blocked.includes(c.id);
                  return (
                    <div key={c.id} className="flex items-center gap-x-2">
                      <Switch
                        className="shrink-0"
                        id={`crawler-${c.id}`}
                        checked={allowed}
                        disabled={!canEdit || !stored.data || save.isPending}
                        onCheckedChange={(on) => void toggle(c.id, on, g.group, c.userAgent)}
                      />
                      <Label htmlFor={`crawler-${c.id}`} size="small">
                        {c.userAgent}{" "}
                        <span className="text-ui-fg-subtle">
                          {allowed
                            ? t({ en: "allowed", bn: "অনুমতি আছে" })
                            : t({ en: "blocked", bn: "বন্ধ" })}
                        </span>
                      </Label>
                    </div>
                  );
                })}
              </div>
            </fieldset>
          ))}
          <Text size="small" className="text-ui-fg-subtle">
            {t({
              en: "Cloudflare can also block AI crawlers before they reach robots.txt (on by default for new domains). Its setting must match this one: ask the developer to check it.",
              bn: "Cloudflare-ও robots.txt-এর আগেই AI ক্রলার আটকাতে পারে (নতুন ডোমেইনে ডিফল্টভাবে চালু)। সেটির সাথে এই সেটিং মিল থাকতে হবে: ডেভেলপারকে যাচাই করতে বলুন।",
            })}
          </Text>
        </div>
      )}
    </>
  );
}

const SeoCenterPage = () => {
  const { can, isLoading } = usePermissions();
  if (isLoading) return null;
  if (!can("content.view")) return <NoAccess />;
  return (
    <Container className="divide-y p-0">
      <PageHeader
        title={{ en: "SEO Center", bn: "SEO সেন্টার" }}
        help={{
          en: "Search Console, Bing, and Business Profile are not connected yet. Indexed pages, average position, clicks, and AI citations stay blank until they are.",
          bn: "Search Console, Bing ও Business Profile এখনো সংযুক্ত নয়। ইনডেক্স করা পেজ, গড় অবস্থান, ক্লিক ও AI উদ্ধৃতি ততক্ষণ খালি থাকে।",
        }}
        actions={<SeoCenterActions />}
      />
      <SeoKpiRow />
      <div className="grid grid-cols-1 lg:grid-cols-2 lg:divide-x">
        <div className="divide-y">
          <SeoTemplatesSection />
          <SeoIssuesCard />
          <SeoRedirectsCard />
        </div>
        <div className="divide-y">
          <SeoCrawlingCard />
          <IndexNowSection />
          <CrawlersSection />
          <SearchEnginesSection />
          <SeoFeedCard />
        </div>
      </div>
      <div className="divide-y">
        <SeoIssuesSection />
        <SeoMetricsSection />
        <SeoFeedStatus />
      </div>
      {can("catalogue.view") && <IndexingSection />}
    </Container>
  );
};

export const config = defineRouteConfig({ label: "SEO Center", icon: MagnifyingGlass });

export default SeoCenterPage;
