import { defineRouteConfig } from "@medusajs/admin-sdk";
import { Container, StatusBadge, Text } from "@medusajs/ui";
import { useQuery } from "@tanstack/react-query";
import { Help, NoAccess, PageHeader } from "../../../components/notices";
import { useLang, type Text as Pair } from "../../../lib/i18n";
import { usePermissions } from "../../../lib/permissions";
import { apiGet, errorText } from "../../../lib/sdk";

type Status = {
  emails: { waiting: number; failed: number; failed_days: number };
  private_files: number;
};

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
  const privateFiles = status.data?.private_files;
  return (
    <Container className="divide-y p-0">
      <PageHeader
        title={TITLE}
        help={{
          en: "Emails about orders, stock and price alerts, and reviews, and private files the shop still has to delete.",
          bn: "অর্ডার, স্টক ও দামের অ্যালার্ট এবং রিভিউয়ের ইমেইল, আর যে ব্যক্তিগত ফাইল শপের এখনো মোছা বাকি।",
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
              en: "These are not tried again. Look at the orders of those days and call the customers who need to know something.",
              bn: "এগুলো আর নিজে থেকে পাঠানো হবে না। ওই দিনগুলোর অর্ডার দেখুন এবং যে গ্রাহকদের কিছু জানানো দরকার, তাঁদের কল করুন।",
            }}
          />
        </>
      )}
      {privateFiles !== undefined && (
        <Count
          n={privateFiles}
          bad="orange"
          label={{
            en: "Private files waiting to be deleted",
            bn: "মুছে ফেলার অপেক্ষায় থাকা ব্যক্তিগত ফাইল",
          }}
          help={{
            en: "Files from customers' messages and quotations that could not be deleted for more than a day. The shop tries again every hour. If the number does not go down, tell the developer.",
            bn: "গ্রাহকদের মেসেজ ও কোটেশনের যে ফাইলগুলো এক দিনের বেশি সময়েও মোছা যায়নি। শপ প্রতি ঘণ্টায় আবার চেষ্টা করে। সংখ্যা না কমলে ডেভেলপারকে জানান।",
          }}
        />
      )}
    </Container>
  );
}

export const config = defineRouteConfig({ label: "System status" });
