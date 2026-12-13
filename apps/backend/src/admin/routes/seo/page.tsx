import { defineRouteConfig } from "@medusajs/admin-sdk";
import { MagnifyingGlass } from "@medusajs/icons";
import { Badge, Button, Container, Table, Tabs, Text, toast, usePrompt } from "@medusajs/ui";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { NoAccess, PageHeader, SearchInput } from "../../components/notices";
import { SeoTemplatesSection } from "../../components/seo-templates-section";
import { shortDate } from "../../lib/dates";
import { useLang, type Text as Pair } from "../../lib/i18n";
import { usePermissions } from "../../lib/permissions";
import { apiGet, apiPost, errorText } from "../../lib/sdk";

// SEO Center (issue 511, Figma A09 144:1931). IndexNow (issue 523): status, today's count and
// the launch-day "submit all". Indexing: which products search engines may index and why not,
// and the page rules behind it. Viewing needs `content.view`; submitting needs `content.publish`
// (the server checks both and audits the submit).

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
      <Tabs
        value={filter}
        onValueChange={(next) => {
          setFilter(next as Filter);
          setOffset(0);
        }}
      >
        <Tabs.List className="flex-wrap px-6 pt-3" lang={lang}>
          {FILTER_TABS.map(({ filter: value, label }) => (
            <Tabs.Trigger key={value} value={value}>
              {t(label)} ({q.data?.counts[value] ?? "…"})
            </Tabs.Trigger>
          ))}
        </Tabs.List>
      </Tabs>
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
        <Table>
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
        </Table>
      )}
      {q.data && rows.length === 0 && (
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
          en: "How the shop shows up in search engines.",
          bn: "সার্চ ইঞ্জিনে শপ কীভাবে দেখায়।",
        }}
      />
      <IndexNowSection />
      <SeoTemplatesSection />
      {can("catalogue.view") && <IndexingSection />}
    </Container>
  );
};

export const config = defineRouteConfig({ label: "SEO Center", icon: MagnifyingGlass });

export default SeoCenterPage;
