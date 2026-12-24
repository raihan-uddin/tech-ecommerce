import { Badge, Text } from "@medusajs/ui";
import { useQuery } from "@tanstack/react-query";
import { useLang } from "../lib/i18n";
import { apiGet } from "../lib/sdk";
import type { StockByLocation, StockRow } from "../lib/stock-by-location";

/**
 * The "Reorder at" cell of Stock by location (issue 316): the point over all locations, then one
 * line per location that has its own point. A dash when the product has none.
 */
export function ReorderAt({
  row,
  locations,
}: {
  row: StockRow;
  locations: StockByLocation["locations"];
}) {
  const own = locations.filter((l) => row.reorder_at_by_location?.[l.id] !== undefined);
  if ((row.reorder_at ?? null) === null && !own.length) {
    return <span className="text-ui-fg-muted">–</span>;
  }
  return (
    <div>
      {row.reorder_at !== null && row.reorder_at}
      {own.map((l) => (
        <Text key={l.id} size="xsmall" className="text-ui-fg-subtle">
          {l.name}: {row.reorder_at_by_location[l.id]}
        </Text>
      ))}
    </div>
  );
}

type Report = { generated_at: string | null; count: number };

/**
 * The daily reorder list as a badge (job `reorder-report`): how many reorder points were reached
 * when it last ran. Nothing until the job has run once.
 */
export function ReorderBadge() {
  const { t, lang } = useLang();
  const q = useQuery({
    queryKey: ["reorder-report"],
    queryFn: () => apiGet<Report>("/admin/reorder-points/report"),
  });
  const at = q.data?.generated_at;
  if (!q.data || !at) return null;
  const when = new Date(at).toLocaleString(lang === "bn" ? "bn-BD-u-nu-latn" : "en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
  });
  return (
    <div className="flex items-center gap-x-2" lang={lang}>
      <Badge size="2xsmall" color={q.data.count > 0 ? "orange" : "green"}>
        {q.data.count} {t({ en: "to reorder", bn: "টি রিঅর্ডার করতে হবে" })}
      </Badge>
      <Text size="xsmall" className="text-ui-fg-subtle">
        {t({ en: "Daily list", bn: "দৈনিক তালিকা" })}: {when}
      </Text>
    </div>
  );
}
