import { defineRouteConfig } from "@medusajs/admin-sdk";
import { Key } from "@medusajs/icons";
import { Container, Label, Select, Table, Text } from "@medusajs/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { NoAccess, PageHeader } from "../../../components/notices";
import { ScrollTable } from "../../../components/scroll-table";
import { shortDate } from "../../../lib/dates";
import { useLang, type Text as Words } from "../../../lib/i18n";
import { usePermissions } from "../../../lib/permissions";
import { apiGet, errorText } from "../../../lib/sdk";
import {
  deviceOf,
  LEFT_OUT,
  NOT_STAFF,
  SIGN_IN_ACTIONS,
  SIGN_IN_LOG_PAGE as PAGE,
  whatHappened,
  type SignInRow,
} from "../../../lib/sign-in-log";
import { displayName, type StaffRow } from "../../../lib/staff";

const ALL = "__all";
const TITLE = { en: "Sign-in log", bn: "লগইনের রেকর্ড" };
const NOT_STAFF_WORDS = { en: "Not a staff account", bn: "স্টাফ অ্যাকাউন্ট নয়" };

function Filter(props: {
  label: Words;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}) {
  const { t } = useLang();
  return (
    <div className="flex flex-col gap-y-1">
      <Label>{t(props.label)}</Label>
      <Select value={props.value || ALL} onValueChange={(v) => props.onChange(v === ALL ? "" : v)}>
        <Select.Trigger aria-label={t(props.label)}>
          <Select.Value />
        </Select.Trigger>
        <Select.Content>
          <Select.Item value={ALL}>{t({ en: "All", bn: "সব" })}</Select.Item>
          {props.options.map((o) => (
            <Select.Item key={o.value} value={o.value}>
              {o.label}
            </Select.Item>
          ))}
        </Select.Content>
      </Select>
    </div>
  );
}

/** The person, with a link to their row in Roles & staff while the account still exists. */
function Who({ row, staff }: { row: SignInRow; staff: StaffRow[] | undefined }) {
  const { t } = useLang();
  if (row.action === LEFT_OUT) return "—";
  if (!row.user_id) return t(NOT_STAFF_WORDS);
  const person = staff?.find((s) => s.id === row.user_id);
  if (person) {
    return (
      <Link className="text-ui-fg-interactive" to={`/settings/staff-roles#${person.id}`}>
        {displayName(person)}
      </Link>
    );
  }
  return staff ? t({ en: "Former staff account", bn: "আগের স্টাফ অ্যাকাউন্ট" }) : "—";
}

/** Sign-in log (issue 1922): who signed in to the admin, and who tried. Read-only. */
const SignInLogPage = () => {
  const { lang, t } = useLang();
  const { can, isLoading } = usePermissions();
  const allowed = can("staff.manage");
  const [action, setAction] = useState("");
  const [user, setUser] = useState("");
  const [offset, setOffset] = useState(0);
  const q = useQuery({
    queryKey: ["sign-in-log", action, user, offset],
    queryFn: () =>
      apiGet<{ entries: SignInRow[]; count: number }>("/admin/sign-in-log", {
        limit: PAGE,
        offset,
        ...(action && { action }),
        ...(user && { user_id: user }),
      }),
    enabled: allowed,
  });
  const staffQ = useQuery({
    queryKey: ["sign-in-log-staff"],
    queryFn: () => apiGet<{ staff: StaffRow[] }>("/admin/staff"),
    enabled: allowed,
  });
  if (isLoading) return null;
  if (!allowed) return <NoAccess />;
  const count = q.data?.count ?? 0;
  const staff = staffQ.data?.staff;
  const choose = (set: (value: string) => void) => (value: string) => {
    set(value);
    setOffset(0);
  };

  return (
    <Container className="divide-y p-0">
      <PageHeader
        title={TITLE}
        help={{
          en: "Who signed in to the admin, and who tried. An entry is deleted after 180 days. The IP address and the device are a hint, not a proof.",
          bn: "কে অ্যাডমিনে লগইন করেছেন, আর কে করার চেষ্টা করেছেন। 180 দিন পর এন্ট্রি মুছে যায়। IP ঠিকানা ও ডিভাইসের তথ্য থেকে শুধু ধারণা পাওয়া যায়, এগুলো প্রমাণ নয়।",
        }}
      />
      <div className="grid grid-cols-1 gap-3 px-6 py-4 md:grid-cols-3">
        <Filter
          label={{ en: "Who", bn: "কে" }}
          value={user}
          onChange={choose(setUser)}
          options={[
            ...(staff ?? []).map((s) => ({ value: s.id, label: displayName(s) })),
            { value: NOT_STAFF, label: t(NOT_STAFF_WORDS) },
          ]}
        />
        <Filter
          label={{ en: "What happened", bn: "কী হয়েছে" }}
          value={action}
          onChange={choose(setAction)}
          options={SIGN_IN_ACTIONS.map((a) => ({ value: a.value, label: t(a.label) }))}
        />
      </div>
      {staffQ.isError && (
        <Text className="text-ui-fg-error px-6 py-4">
          {t({ en: "The staff list did not load.", bn: "স্টাফের তালিকা লোড হয়নি।" })}{" "}
          {t(errorText(staffQ.error))}
        </Text>
      )}
      {q.isError ? (
        <Text className="text-ui-fg-error px-6 py-4">{t(errorText(q.error))}</Text>
      ) : (
        <ScrollTable label={TITLE}>
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>{t({ en: "When", bn: "কখন" })}</Table.HeaderCell>
              <Table.HeaderCell>{t({ en: "Who", bn: "কে" })}</Table.HeaderCell>
              <Table.HeaderCell>{t({ en: "What happened", bn: "কী হয়েছে" })}</Table.HeaderCell>
              <Table.HeaderCell>{t({ en: "From where", bn: "কোথা থেকে" })}</Table.HeaderCell>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {q.data?.entries.map((row) => {
              const { title, detail } = whatHappened(row);
              const device = deviceOf(row.user_agent);
              return (
                <Table.Row key={row.id}>
                  <Table.Cell className="whitespace-nowrap">
                    {shortDate(row.created_at, lang)}
                  </Table.Cell>
                  <Table.Cell>
                    <Who row={row} staff={staff} />
                  </Table.Cell>
                  <Table.Cell>
                    <div className="flex flex-col">
                      <Text size="small">{t(title)}</Text>
                      {detail && (
                        <Text size="xsmall" className="text-ui-fg-subtle">
                          {t(detail)}
                        </Text>
                      )}
                    </div>
                  </Table.Cell>
                  <Table.Cell>
                    <div className="flex flex-col">
                      <Text size="small">{row.ip ?? "—"}</Text>
                      {device && (
                        <Text size="xsmall" className="text-ui-fg-subtle">
                          {device}
                        </Text>
                      )}
                    </div>
                  </Table.Cell>
                </Table.Row>
              );
            })}
          </Table.Body>
        </ScrollTable>
      )}
      {q.data && count === 0 && (
        <Text size="small" className="text-ui-fg-subtle px-6 py-4">
          {t({ en: "Nothing matches these filters.", bn: "এই ফিল্টারে কিছু পাওয়া যায়নি।" })}
        </Text>
      )}
      {count > PAGE && (
        <Table.Pagination
          count={count}
          pageSize={PAGE}
          pageIndex={offset / PAGE}
          pageCount={Math.ceil(count / PAGE)}
          canPreviousPage={offset > 0}
          canNextPage={offset + PAGE < count}
          previousPage={() => setOffset(offset - PAGE)}
          nextPage={() => setOffset(offset + PAGE)}
        />
      )}
    </Container>
  );
};

export const config = defineRouteConfig({ label: "Sign-in log", icon: Key });

export default SignInLogPage;
