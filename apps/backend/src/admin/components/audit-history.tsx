import { Badge, Button, Container, Table, Text } from "@medusajs/ui";
import { useQuery, type QueryKey } from "@tanstack/react-query";
import { activityLogUrl, HISTORY_LIMIT } from "../lib/audit";
import { shortDate } from "../lib/dates";
import { useLang } from "../lib/i18n";
import { usePermissions } from "../lib/permissions";
import { apiGet, errorText } from "../lib/sdk";
import { PageHeader } from "./notices";
import { ScrollTable } from "./scroll-table";

export type AuditHistoryEntry = {
  id: string;
  actor_user_id: string | null;
  actor_email?: string | null;
  actor_role: string | null;
  breakglass: boolean;
  action: string;
  entity_type: string;
  entity_id: string | null;
  created_at: string;
};

/**
 * Shared History widget (#732) for product, order and inventory pages: shows the last 20 audit
 * entries for the record (who, what, when, link to the full entry), gated by `audit.view`.
 */
export function AuditHistoryWidget({
  entityId,
  matchPrefix = false,
  queryKey = ["audit-history", entityId, matchPrefix],
}: {
  entityId: string;
  /** True for inventory items whose `stock.adjust` entries use `<item_id>:<location_id>`. */
  matchPrefix?: boolean;
  /** Another key, for a page whose own actions refresh it (`orderCardKey`). */
  queryKey?: QueryKey;
}) {
  const { lang, t } = useLang();
  const { can, isLoading } = usePermissions();
  const allowed = can("audit.view");

  const q = useQuery({
    queryKey,
    queryFn: () =>
      apiGet<{ entries: AuditHistoryEntry[]; count: number }>(
        "/admin/audit",
        matchPrefix
          ? { entity_id_prefix: entityId, limit: HISTORY_LIMIT, offset: 0 }
          : { entity_id: entityId, limit: HISTORY_LIMIT, offset: 0 },
      ),
    enabled: allowed && Boolean(entityId),
  });

  if (isLoading || !allowed) return null;

  const entries = q.data?.entries ?? [];
  const viewAllHref = activityLogUrl({ entity_id: entityId });

  return (
    <Container className="divide-y p-0">
      <PageHeader
        level="h2"
        langSwitch={false}
        title={{ en: "History", bn: "ইতিহাস" }}
        help={{
          en: "Last 20 changes recorded for this record.",
          bn: "এই রেকর্ডের সর্বশেষ 20টি পরিবর্তন।",
        }}
        actions={
          !matchPrefix && entries.length > 0 ? (
            <Button size="small" variant="secondary" asChild>
              <a href={viewAllHref} lang={lang}>
                {t({ en: "Open in Activity log", bn: "অ্যাক্টিভিটি লগে দেখুন" })}
              </a>
            </Button>
          ) : null
        }
      />
      {q.isError ? (
        <Text size="small" className="text-ui-fg-error px-6 py-4" lang={lang}>
          {t(errorText(q.error))}
        </Text>
      ) : q.isLoading ? (
        <Text size="small" className="text-ui-fg-subtle px-6 py-4" lang={lang}>
          {t({ en: "Loading history…", bn: "ইতিহাস লোড হচ্ছে…" })}
        </Text>
      ) : entries.length === 0 ? (
        <Text size="small" className="text-ui-fg-subtle px-6 py-4" lang={lang}>
          {t({ en: "No history recorded yet.", bn: "এখনও কোনো ইতিহাস নেই।" })}
        </Text>
      ) : (
        <ScrollTable label={{ en: "History", bn: "ইতিহাস" }}>
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>{t({ en: "When", bn: "কখন" })}</Table.HeaderCell>
              <Table.HeaderCell>{t({ en: "Who", bn: "কে" })}</Table.HeaderCell>
              <Table.HeaderCell>{t({ en: "What", bn: "কী" })}</Table.HeaderCell>
              <Table.HeaderCell className="text-right">
                {t({ en: "Entry", bn: "এন্ট্রি" })}
              </Table.HeaderCell>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {entries.map((e) => (
              <Table.Row key={e.id}>
                <Table.Cell>{shortDate(e.created_at, lang)}</Table.Cell>
                <Table.Cell>
                  <div className="flex flex-col">
                    <Text size="small">
                      {e.actor_email ?? e.actor_user_id ?? t({ en: "System", bn: "সিস্টেম" })}
                    </Text>
                    {e.actor_role && (
                      <Text size="xsmall" className="text-ui-fg-muted">
                        {e.actor_role}
                      </Text>
                    )}
                  </div>
                </Table.Cell>
                <Table.Cell>
                  <span className="font-mono">{e.action}</span>
                  {e.breakglass && (
                    <Badge size="2xsmall" color="red" className="ml-2">
                      {t({ en: "Support access", bn: "সাপোর্ট অ্যাক্সেস" })}
                    </Badge>
                  )}
                </Table.Cell>
                <Table.Cell className="text-right">
                  <Button size="small" variant="transparent" asChild>
                    <a
                      href={activityLogUrl({
                        entity_id: e.entity_id ?? entityId,
                        entry: e.id,
                      })}
                      lang={lang}
                    >
                      {t({ en: "View", bn: "দেখুন" })}
                    </a>
                  </Button>
                </Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </ScrollTable>
      )}
    </Container>
  );
}
