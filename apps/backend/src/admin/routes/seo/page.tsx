import { defineRouteConfig } from "@medusajs/admin-sdk";
import { MagnifyingGlass } from "@medusajs/icons";
import { Badge, Button, Container, Text, toast, usePrompt } from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { NoAccess, PageHeader } from "../../components/notices";
import { shortDate } from "../../lib/dates";
import { useLang } from "../../lib/i18n";
import { usePermissions } from "../../lib/permissions";
import { apiGet, apiPost, errorText } from "../../lib/sdk";

// SEO Center (issue 511, Figma A09 144:1931). IndexNow (issue 523): status, today's count and
// the launch-day "submit all". Viewing needs `content.view`; submitting needs `content.publish`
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
    </Container>
  );
};

export const config = defineRouteConfig({ label: "SEO Center", icon: MagnifyingGlass });

export default SeoCenterPage;
