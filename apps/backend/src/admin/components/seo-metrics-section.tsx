import { Badge, Button, Input, Label, Table, Text, Textarea, toast } from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { shortDate } from "../lib/dates";
import { useLang, type Text as Pair } from "../lib/i18n";
import { usePermissions } from "../lib/permissions";
import { apiGet, apiPost, errorText, isApiMissing } from "../lib/sdk";
import { PageHeader } from "./notices";

/**
 * Search metrics on the stacked SEO page (issue 587).
 * When the A09 screen lands, fill SeoKpiRow from this snapshot instead of keeping a second section.
 * This file does not import the server metrics module (the admin typecheck cannot see src/lib).
 */

const LINK = "text-ui-fg-interactive hover:underline";
const BING_CITATIONS = "https://www.bing.com/webmasters/aiperformance";

type Outcome = "success" | "incomplete" | "failed" | "never";
type ShowroomStatus = "not_connected" | "pending" | "verified";
type QueryRow = { query: string; clicks: number; impressions: number; position: number };
type KeywordRow = { keyword: string; impressions: number; position: number | null };

type MetricsState = {
  metrics: {
    generated_at: string | null;
    last_outcome: Outcome;
    last_run_at: string | null;
    clicks_28d: number | null;
    impressions_28d: number | null;
    avg_position: number | null;
    indexed: number | null;
    top_queries: QueryRow[];
    keywords: KeywordRow[];
    bing_connected: boolean;
    showrooms: { id: string; name: string; location: string | null; status: ShowroomStatus }[];
  };
  keywords: string[];
  map: { locations: { id: string; location: string }[] };
  showrooms: { id: string; name: string }[];
  accounts: {
    search_console: { client_saved: boolean; connected: boolean };
    bing_webmaster: { connected: boolean };
    business_profile: { client_saved: boolean; connected: boolean };
  };
};

const OUTCOME: Record<Outcome, { label: Pair; color: "grey" | "orange" | "green" | "red" }> = {
  never: { label: { en: "Not run yet", bn: "এখনো চালানো হয়নি" }, color: "grey" },
  success: { label: { en: "Updated", bn: "আপডেট হয়েছে" }, color: "green" },
  incomplete: { label: { en: "Partial", bn: "আংশিক" }, color: "orange" },
  failed: { label: { en: "Failed", bn: "ব্যর্থ" }, color: "red" },
};

const SHOWROOM: Record<ShowroomStatus, { label: Pair; color: "grey" | "orange" | "green" }> = {
  not_connected: { label: { en: "Not connected", bn: "সংযুক্ত নয়" }, color: "grey" },
  pending: { label: { en: "Pending", bn: "অপেক্ষমাণ" }, color: "orange" },
  verified: { label: { en: "Verified", bn: "যাচাই হয়েছে" }, color: "green" },
};

const NO_IMPRESSIONS: Pair = { en: "No impressions", bn: "কোনো ইমপ্রেশন নেই" };
const NOT_CONNECTED: Pair = { en: "Not connected", bn: "সংযুক্ত নয়" };
const SAVE_FIRST: Pair = {
  en: "Save the client id and secret under Settings → Integrations first.",
  bn: "আগে Settings → Integrations-এ ক্লায়েন্ট আইডি ও সিক্রেট সেভ করুন।",
};

function keywordRow(keyword: string, rows: KeywordRow[]): KeywordRow | undefined {
  const key = keyword.toLocaleLowerCase("en");
  return rows.find((row) => row.keyword.toLocaleLowerCase("en") === key);
}

function ConnectAccount({
  name,
  href,
  saved,
  connected,
}: {
  name: string;
  href: string;
  saved: boolean;
  connected: boolean;
}) {
  const { t } = useLang();
  const { can } = usePermissions();
  return (
    <div className="flex flex-col gap-y-1">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Text size="small" weight="plus">
          {name}
        </Text>
        <Badge size="2xsmall" color={connected ? "green" : "grey"}>
          {t(connected ? { en: "Connected", bn: "সংযুক্ত" } : NOT_CONNECTED)}
        </Badge>
        {can("content.publish") &&
          (saved ? (
            <a href={href}>{t({ en: "Connect", bn: "সংযোগ করুন" })}</a>
          ) : (
            <Button size="small" variant="secondary" type="button" disabled>
              {t({ en: "Connect", bn: "সংযোগ করুন" })}
            </Button>
          ))}
      </div>
      {can("content.publish") && !saved && (
        <Text size="small" className="text-ui-fg-subtle">
          {t(SAVE_FIRST)}
        </Text>
      )}
    </div>
  );
}

export function SeoMetricsSection() {
  const { t, lang } = useLang();
  const { can } = usePermissions();
  const qc = useQueryClient();
  const canPublish = can("content.publish");
  const q = useQuery({
    queryKey: ["seo-metrics"],
    queryFn: () => apiGet<MetricsState>("/admin/seo/metrics"),
  });
  const [draftKeywords, setDraftKeywords] = useState<string | null>(null);
  const [draftLocations, setDraftLocations] = useState<Record<string, string> | null>(null);
  const data = q.data;
  const keywordText = draftKeywords ?? data?.keywords.join("\n") ?? "";
  const locationOf = (id: string) =>
    draftLocations?.[id] ?? data?.map.locations.find((row) => row.id === id)?.location ?? "";

  const refresh = useMutation({
    mutationFn: () => apiPost("/admin/seo/metrics/run", {}),
    onSuccess: () => {
      toast.success(t({ en: "Metrics refreshed", bn: "মেট্রিক্স রিফ্রেশ হয়েছে" }));
      void qc.invalidateQueries({ queryKey: ["seo-metrics"] });
    },
    onError: (err) => toast.error(t(errorText(err))),
  });
  const save = useMutation({
    mutationFn: () =>
      apiPost("/admin/seo/metrics/settings", {
        keywords: keywordText
          .split("\n")
          .map((line) => line.trim().slice(0, 80))
          .filter(Boolean),
        locations: (data?.showrooms ?? [])
          .map((showroom) => ({
            id: showroom.id,
            location: locationOf(showroom.id).trim().slice(0, 80),
          }))
          .filter((row) => row.location),
      }),
    onSuccess: () => {
      toast.success(t({ en: "Saved", bn: "সেভ হয়েছে" }));
      setDraftKeywords(null);
      setDraftLocations(null);
      void qc.invalidateQueries({ queryKey: ["seo-metrics"] });
    },
    onError: (err) => toast.error(t(errorText(err))),
  });

  const metrics = data?.metrics;
  const connected = metrics?.clicks_28d !== null && metrics?.clicks_28d !== undefined;

  return (
    <>
      <PageHeader
        level="h2"
        langSwitch={false}
        title={{ en: "Search metrics", bn: "সার্চ মেট্রিক্স" }}
        help={{
          en: "The last 28 days in Search Console, ending yesterday. The shop refreshes this at 04:00. Bing is not called. Merchant Center stays the badge above.",
          bn: "Search Console-এ গত ২৮ দিন, গতকাল পর্যন্ত। শপ এটি ০৪:০০-এ রিফ্রেশ করে। Bing-কে কল করা হয় না। Merchant Center উপরের ব্যাজ-ই থাকে।",
        }}
        actions={
          canPublish ? (
            <Button
              size="small"
              variant="secondary"
              type="button"
              disabled={refresh.isPending}
              onClick={() => refresh.mutate()}
            >
              {t({ en: "Refresh", bn: "রিফ্রেশ" })}
            </Button>
          ) : undefined
        }
      />
      {q.isError && (
        <div className="px-6 py-4">
          <Text size="small" className="text-ui-fg-error" role="alert">
            {isApiMissing(q.error)
              ? t({ en: "Not installed on this server.", bn: "এই সার্ভারে ইনস্টল করা নেই।" })
              : t(errorText(q.error))}
          </Text>
        </div>
      )}
      {data && metrics && (
        <div className="flex flex-col gap-y-6 px-6 py-4">
          <div className="flex flex-col gap-y-2">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <Badge size="2xsmall" color={OUTCOME[metrics.last_outcome].color}>
                {t(OUTCOME[metrics.last_outcome].label)}
              </Badge>
              <Text size="small" className="text-ui-fg-subtle">
                {metrics.last_run_at
                  ? `${t({ en: "Last run", bn: "শেষ রান" })} ${shortDate(metrics.last_run_at, lang)}`
                  : t({ en: "No refresh yet", bn: "এখনো রিফ্রেশ হয়নি" })}
                {metrics.generated_at
                  ? ` · ${t({ en: "numbers from", bn: "সংখ্যা" })} ${shortDate(metrics.generated_at, lang)}`
                  : ""}
              </Text>
            </div>
            <Text size="small">
              {connected
                ? `${t({ en: "Clicks", bn: "ক্লিক" })} ${metrics.clicks_28d} · ${t({ en: "Impressions", bn: "ইমপ্রেশন" })} ${metrics.impressions_28d ?? "—"} · ${t({ en: "Average position", bn: "গড় অবস্থান" })} ${metrics.avg_position ?? "—"} · ${t({ en: "Indexed pages", bn: "ইনডেক্স করা পেজ" })} ${metrics.indexed ?? "—"}`
                : t(NOT_CONNECTED)}
            </Text>
          </div>

          <ConnectAccount
            name="Google Search Console"
            href="/admin/seo/oauth/search-console/start"
            saved={data.accounts.search_console.client_saved}
            connected={data.accounts.search_console.connected}
          />
          <ConnectAccount
            name="Google Business Profile"
            href="/admin/seo/oauth/business-profile/start"
            saved={data.accounts.business_profile.client_saved}
            connected={data.accounts.business_profile.connected}
          />

          <div className="flex flex-col gap-y-1">
            <div className="flex flex-wrap items-center gap-x-2">
              <Text size="small" weight="plus">
                Bing Webmaster Tools
              </Text>
              <Badge
                size="2xsmall"
                color={data.accounts.bing_webmaster.connected ? "green" : "grey"}
              >
                {t(
                  data.accounts.bing_webmaster.connected
                    ? { en: "Connected", bn: "সংযুক্ত" }
                    : NOT_CONNECTED,
                )}
              </Badge>
            </div>
            <Text size="small" className="text-ui-fg-subtle">
              {t({
                en: "Citations are not available from here.",
                bn: "এখান থেকে সাইটেশন পাওয়া যায় না।",
              })}{" "}
              <a href={BING_CITATIONS} target="_blank" rel="noreferrer" className={LINK}>
                {t({ en: "Open Bing AI Performance", bn: "Bing AI Performance খুলুন" })}
              </a>
            </Text>
          </div>

          <div className="flex flex-col gap-y-2">
            <Label htmlFor="seo-keywords" size="small">
              {t({
                en: "Keywords, one per line, up to 50",
                bn: "কীওয়ার্ড, প্রতি লাইনে একটি, সর্বোচ্চ ৫০টি",
              })}
            </Label>
            <Textarea
              id="seo-keywords"
              rows={5}
              disabled={!canPublish}
              value={keywordText}
              onChange={(e) => setDraftKeywords(e.target.value)}
            />
            {data.keywords.length > 0 && (
              <Table>
                <Table.Header>
                  <Table.Row>
                    <Table.HeaderCell>{t({ en: "Keyword", bn: "কীওয়ার্ড" })}</Table.HeaderCell>
                    <Table.HeaderCell>{t({ en: "Position", bn: "অবস্থান" })}</Table.HeaderCell>
                    <Table.HeaderCell>{t({ en: "Impressions", bn: "ইমপ্রেশন" })}</Table.HeaderCell>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {data.keywords.map((keyword) => {
                    const row = keywordRow(keyword, metrics.keywords);
                    const position = row && row.position !== null ? String(row.position) : null;
                    return (
                      <Table.Row key={keyword}>
                        <Table.Cell>{keyword}</Table.Cell>
                        <Table.Cell>{position ?? t(NO_IMPRESSIONS)}</Table.Cell>
                        <Table.Cell>
                          {row && row.impressions > 0 ? row.impressions : "—"}
                        </Table.Cell>
                      </Table.Row>
                    );
                  })}
                </Table.Body>
              </Table>
            )}
          </div>

          {metrics.top_queries.length > 0 && (
            <div className="flex flex-col gap-y-2">
              <Text size="small" weight="plus">
                {t({ en: "Top queries", bn: "শীর্ষ কুয়েরি" })}
              </Text>
              <Table>
                <Table.Header>
                  <Table.Row>
                    <Table.HeaderCell>{t({ en: "Query", bn: "কুয়েরি" })}</Table.HeaderCell>
                    <Table.HeaderCell>{t({ en: "Clicks", bn: "ক্লিক" })}</Table.HeaderCell>
                    <Table.HeaderCell>{t({ en: "Position", bn: "অবস্থান" })}</Table.HeaderCell>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {metrics.top_queries.map((row) => (
                    <Table.Row key={row.query}>
                      <Table.Cell>{row.query}</Table.Cell>
                      <Table.Cell>{row.clicks}</Table.Cell>
                      <Table.Cell>{row.position}</Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table>
            </div>
          )}

          <div className="flex flex-col gap-y-3">
            <Text size="small" weight="plus">
              {t({ en: "Showrooms", bn: "শোরুম" })}
            </Text>
            {data.showrooms.length === 0 && (
              <Text size="small" className="text-ui-fg-subtle">
                {t({ en: "This shop has no showrooms.", bn: "এই শপে কোনো শোরুম নেই।" })}
              </Text>
            )}
            {data.showrooms.map((showroom) => {
              const status =
                metrics.showrooms.find((row) => row.id === showroom.id)?.status ?? "not_connected";
              return (
                <div key={showroom.id} className="flex flex-col gap-y-1">
                  <div className="flex flex-wrap items-center gap-x-2">
                    <Label htmlFor={`gbp-${showroom.id}`} size="small">
                      {showroom.name}
                    </Label>
                    <Badge size="2xsmall" color={SHOWROOM[status].color}>
                      {t(SHOWROOM[status].label)}
                    </Badge>
                  </div>
                  <Input
                    id={`gbp-${showroom.id}`}
                    disabled={!canPublish}
                    autoComplete="off"
                    maxLength={80}
                    placeholder="locations/123"
                    value={locationOf(showroom.id)}
                    onChange={(e) =>
                      setDraftLocations({
                        ...Object.fromEntries(
                          data.showrooms.map((item) => [item.id, locationOf(item.id)]),
                        ),
                        [showroom.id]: e.target.value,
                      })
                    }
                  />
                </div>
              );
            })}
            <Text size="small" className="text-ui-fg-subtle">
              {t({
                en: "Paste each showroom's Business Profile location, such as locations/123. This does not create a listing.",
                bn: "প্রতিটি শোরুমের Business Profile লোকেশন বসান, যেমন locations/123। এতে কোনো লিস্টিং তৈরি হয় না।",
              })}
            </Text>
            {canPublish && (
              <div>
                <Button
                  size="small"
                  type="button"
                  disabled={save.isPending}
                  onClick={() => save.mutate()}
                >
                  {t({ en: "Save keywords and showrooms", bn: "কীওয়ার্ড ও শোরুম সেভ করুন" })}
                </Button>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
