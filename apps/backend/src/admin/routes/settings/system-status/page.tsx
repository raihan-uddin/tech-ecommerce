import { defineRouteConfig } from "@medusajs/admin-sdk";
import { Container, Heading, StatusBadge, Text } from "@medusajs/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Help, NoAccess, PageHeader } from "../../../components/notices";
import { useLang, type Text as Pair } from "../../../lib/i18n";
import { askWhoAgain, usePermissions } from "../../../lib/permissions";
import { apiGet } from "../../../lib/sdk";
import {
  checkedLine,
  NO_ALERT_ADDRESS,
  noticeLines,
  partBadge,
  partLines,
  PARTS,
  TWO_FACTOR_KEY,
  twoFactorKeyState,
  type SystemStatus,
} from "../../../lib/system-status";

/** While Redis is away the server cannot read a sign-in and never answers: do not wait for it. */
const ANSWER_MS = 10_000;
const AGAIN_MS = 60_000;

const TITLE: Pair = { en: "System status", bn: "সিস্টেম স্ট্যাটাস" };

function StateRow(props: {
  label: Pair;
  help: Pair;
  lines: Pair[];
  badge: ReturnType<typeof partBadge>;
}) {
  const { t } = useLang();
  const { label, help, lines, badge } = props;
  return (
    <li className="flex items-start justify-between gap-x-4 px-6 py-4">
      <div className="flex flex-col gap-y-1">
        <Text size="small" weight="plus">
          {t(label)}
        </Text>
        <Help {...help} />
        {lines.map((line) => (
          <Help key={line.en} {...line} />
        ))}
      </div>
      <StatusBadge className="shrink-0" color={badge.color}>
        {t(badge.label)}
      </StatusBadge>
    </li>
  );
}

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
  const { me, can, isLoading } = usePermissions();
  const allowed = can("settings.view");
  const status = useQuery({
    queryKey: ["system-status"],
    queryFn: () =>
      apiGet<SystemStatus>("/admin/system-status", undefined, AbortSignal.timeout(ANSWER_MS)),
    enabled: allowed,
    retry: false,
    refetchInterval: AGAIN_MS,
  });
  // The states are asked for once the server has said who this is: that question too is asked
  // again by itself. While it hangs, the page says so after a few seconds.
  const queries = useQueryClient();
  const [waitedLong, setWaitedLong] = useState(false);
  useEffect(() => {
    if (me) return;
    const stopAsking = askWhoAgain(queries, AGAIN_MS);
    const timer = setTimeout(() => setWaitedLong(true), ANSWER_MS);
    return () => {
      stopAsking();
      clearTimeout(timer);
    };
  }, [me, queries]);
  if (me && !allowed) return <NoAccess />;
  const { data, error } = status;
  const unknownStaff = !me && (waitedLong || !isLoading);
  const notices = noticeLines(error, { unknownStaff, hasStates: !!data });
  const emails = data?.emails;
  return (
    <Container className="divide-y p-0">
      <PageHeader
        title={TITLE}
        help={{
          en: "Whether the parts of the shop are working, how many emails are waiting or could not be sent, and how many private files still have to be deleted.",
          bn: "শপের অংশগুলো ঠিকমতো চলছে কি না, কতগুলো ইমেইল অপেক্ষায় আছে বা পাঠানো যায়নি, আর কতগুলো ব্যক্তিগত ফাইল এখনো মোছা বাকি।",
        }}
      />
      {notices.length > 0 && (
        <div role="alert" className="flex flex-col gap-y-1 px-6 py-4">
          {notices.map((line) => (
            <Text key={line.en} size="small" className="text-ui-fg-error">
              {t(line)}
            </Text>
          ))}
        </div>
      )}
      {data && (
        <>
          <div className="flex flex-col gap-y-1 px-6 py-4">
            <Heading level="h2">{t({ en: "Parts of the shop", bn: "শপের অংশগুলো" })}</Heading>
            <Help {...checkedLine(data)} />
          </div>
          <ul className="divide-y">
            {PARTS.map((p) => (
              <StateRow
                key={p.part}
                label={p.label}
                help={p.help}
                badge={partBadge(p.part, data)}
                lines={partLines(p.part, data)}
              />
            ))}
            {data.two_factor_key !== undefined && (
              <StateRow {...TWO_FACTOR_KEY} {...twoFactorKeyState(data.two_factor_key)} />
            )}
          </ul>
          <div className="px-6 py-4">
            <Heading level="h2">{t({ en: "Emails", bn: "ইমেইল" })}</Heading>
            {data.order_alerts === false && (
              <Text size="small" className="text-ui-fg-error">
                {t(NO_ALERT_ADDRESS)}
              </Text>
            )}
            {!emails && (
              <Help
                en="The email numbers could not be read just now."
                bn="ইমেইলের সংখ্যাগুলো এখন পাওয়া যায়নি।"
              />
            )}
          </div>
        </>
      )}
      {emails && (
        <>
          <Count
            n={emails.waiting}
            bad="orange"
            label={{ en: "Emails waiting", bn: "অপেক্ষায় থাকা ইমেইল" }}
            help={{
              en: "The shop sends these again by itself, for up to 12 hours. If the number keeps growing, check Settings → Business & legal → Integrations → Transactional email (Brevo).",
              bn: "এই ইমেইলগুলো নিজে থেকেই আবার পাঠানো হবে, সর্বোচ্চ 12 ঘণ্টা পর্যন্ত। সংখ্যা বাড়তে থাকলে Settings → Business & legal → ইন্টিগ্রেশন ট্যাবে Transactional email (Brevo) দেখুন।",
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
              en: "These are not tried again. Look at the orders of those days and at the Demand page, and call the customers who need to know something or who are waiting for an answer. Emails to staff count here too. For an invite, copy the link under Settings → Roles & staff and send it yourself. For a password reset, the person asks for a new link once emails work again.",
              bn: "এগুলো আর নিজে থেকে পাঠানো হবে না। ওই দিনগুলোর অর্ডার ও “চাহিদা” (Demand) পেজ দেখুন। যে গ্রাহকদের কিছু জানানো দরকার বা যাঁরা উত্তরের অপেক্ষায় আছেন, তাঁদের কল করুন। স্টাফের ইমেইলও এখানে ধরা হয়। আমন্ত্রণের ইমেইল না গেলে Settings → Roles & staff থেকে লিংক কপি করে নিজে পাঠান। পাসওয়ার্ড রিসেটের ইমেইল না গেলে, ইমেইল আবার চালু হওয়ার পরে ওই ব্যক্তিকে নতুন লিংক নিতে বলুন।",
            }}
          />
        </>
      )}
      {data && (
        <div className="px-6 py-4">
          <Heading level="h2">{t({ en: "Private files", bn: "ব্যক্তিগত ফাইল" })}</Heading>
          {data.private_files === null && (
            <Help
              en="The number of private files could not be read just now."
              bn="ব্যক্তিগত ফাইলের সংখ্যা এখন পাওয়া যায়নি।"
            />
          )}
        </div>
      )}
      {typeof data?.private_files === "number" && (
        <Count
          n={data.private_files}
          bad="orange"
          label={{
            en: "Private files waiting to be deleted",
            bn: "মুছে ফেলার অপেক্ষায় থাকা ব্যক্তিগত ফাইল",
          }}
          help={{
            en: "Files from customers' messages, quotations and order exports that could not be deleted for more than a day. The shop tries again every hour. If the number does not go down, tell the developer.",
            bn: "গ্রাহকদের মেসেজ, কোটেশন ও অর্ডার এক্সপোর্টের যে ফাইলগুলো এক দিনের বেশি সময়েও মোছা যায়নি। শপ প্রতি ঘণ্টায় আবার চেষ্টা করে। সংখ্যা না কমলে ডেভেলপারকে জানান।",
          }}
        />
      )}
    </Container>
  );
}

export const config = defineRouteConfig({ label: "System status" });
