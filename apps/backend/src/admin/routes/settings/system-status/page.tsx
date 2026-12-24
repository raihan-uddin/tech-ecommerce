import { defineRouteConfig } from "@medusajs/admin-sdk";
import { Container, StatusBadge, Text } from "@medusajs/ui";
import { useQuery } from "@tanstack/react-query";
import { Help, NoAccess, PageHeader } from "../../../components/notices";
import { useLang, type Text as Pair } from "../../../lib/i18n";
import { usePermissions } from "../../../lib/permissions";
import { apiGet, errorText } from "../../../lib/sdk";

type Status = { emails: { waiting: number; failed: number; failed_days: number } };

const TITLE: Pair = { en: "System status", bn: "সিস্টেম স্ট্যাটাস" };

function Count(props: { label: Pair; help: Pair; n: number; bad: "orange" | "red" }) {
  const { t } = useLang();
  return (
    <div className="flex items-start justify-between gap-x-4 px-6 py-4">
      <div className="flex flex-col gap-y-1">
        <Text size="small" weight="plus">
          {t(props.label)}
        </Text>
        <Help {...props.help} />
      </div>
      <StatusBadge className="shrink-0" color={props.n ? props.bad : "green"}>
        {props.n}
      </StatusBadge>
    </div>
  );
}

export default function SystemStatusPage() {
  const { t } = useLang();
  const { can, isLoading } = usePermissions();
  const allowed = can("settings.view");
  const status = useQuery({
    queryKey: ["system-status"],
    queryFn: () => apiGet<Status>("/admin/system-status"),
    enabled: allowed,
    refetchInterval: 60_000,
  });
  if (!isLoading && !allowed) return <NoAccess />;
  const emails = status.data?.emails;
  return (
    <Container className="divide-y p-0">
      <PageHeader
        title={TITLE}
        help={{
          en: "Emails about orders, stock and price alerts, and reviews, and emails that tell staff about new requests.",
          bn: "অর্ডার, স্টক ও দামের অ্যালার্ট এবং রিভিউয়ের ইমেইল, আর নতুন অনুরোধ এলে স্টাফকে জানানোর ইমেইল।",
        }}
      />
      {status.error && (
        <Text role="alert" size="small" className="text-ui-fg-error px-6 py-4">
          {t(errorText(status.error))}
        </Text>
      )}
      {emails && (
        <>
          <Count
            n={emails.waiting}
            bad="orange"
            label={{ en: "Emails waiting", bn: "অপেক্ষায় থাকা ইমেইল" }}
            help={{
              en: "The shop sends these again by itself, for up to 12 hours. If the number keeps growing, check Business & legal → Integrations → Transactional email.",
              bn: "এই ইমেইলগুলো নিজে থেকেই আবার পাঠানো হবে, সর্বোচ্চ 12 ঘণ্টা পর্যন্ত। সংখ্যা বাড়তে থাকলে সেটিংস → ব্যবসা ও আইনি তথ্য → ইন্টিগ্রেশন → Transactional email (Brevo) দেখুন।",
            }}
          />
          <Count
            n={emails.failed}
            bad="red"
            label={{
              en: `Emails not sent, last ${emails.failed_days} days`,
              bn: `যে ইমেইল পাঠানো যায়নি, গত ${emails.failed_days} দিনে`,
            }}
            help={{
              en: "These are not tried again. Look at the orders of those days and at the Demand page, and call the customers who need to know something or who are waiting for an answer.",
              bn: "এগুলো আর নিজে থেকে পাঠানো হবে না। ওই দিনগুলোর অর্ডার ও “চাহিদা” (Demand) পেজ দেখুন। যে গ্রাহকদের কিছু জানানো দরকার বা যাঁরা উত্তরের অপেক্ষায় আছেন, তাঁদের কল করুন।",
            }}
          />
        </>
      )}
    </Container>
  );
}

export const config = defineRouteConfig({ label: "System status" });
