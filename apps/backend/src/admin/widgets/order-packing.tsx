import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminOrder, DetailWidgetProps } from "@medusajs/framework/types";
import { Button, Container, Text, toast } from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Help, PageHeader } from "../components/notices";
import { useLang } from "../lib/i18n";
import {
  ASK_OWNER,
  DELETED_LOCATION,
  mayMoveStock,
  packingGroups,
  shortText,
  splitSetHelp,
  type PackingGroups,
  type PackingLocations,
} from "../lib/packing";
import { usePermissions } from "../lib/permissions";
import { apiGet, apiPost, errorText } from "../lib/sdk";

/**
 * Packing by stock location (issue 1779): Medusa's own "Create fulfillment" form starts with the
 * delivery option's location. Shown only when the order's stock is reserved somewhere else or at
 * several locations; packs each location's products from there. The server refuses any other
 * location.
 */
const OrderPackingWidget = ({ data: order }: DetailWidgetProps<AdminOrder>) => {
  const { lang, t } = useLang();
  const { can } = usePermissions();
  const qc = useQueryClient();
  const q = useQuery({
    // `updated_at` and the status: packed, edited or cancelled elsewhere on the page.
    queryKey: ["order-packing", order.id, order.fulfillment_status, order.updated_at],
    queryFn: () => apiGet<PackingLocations>(`/admin/orders/${order.id}/packing-locations`),
    enabled: can("orders.view"),
  });
  const pack = useMutation({
    mutationFn: (group: PackingGroups["groups"][number]) =>
      apiPost(`/admin/orders/${order.id}/fulfillments`, {
        location_id: group.location.id,
        items: group.lines.map((l) => ({ id: l.id, quantity: l.quantity })),
      }),
    onSuccess: () => toast.success(t({ en: "Marked as packed", bn: "প্যাক হয়েছে বলে মার্ক হয়েছে" })),
    onError: (e) => toast.error(t(errorText(e))),
    // Also after a refusal: the reservations may have changed meanwhile.
    onSettled: () =>
      Promise.all(
        ["order-packing", "orders", "order-helper"].map((key) =>
          qc.invalidateQueries({ queryKey: [key] }),
        ),
      ),
  });
  const open = q.data && order.status !== "canceled" ? q.data : null;
  const found = open && packingGroups(open);
  const short = open?.lines.filter((l) => l.short > 0) ?? [];
  const shortage = short.length > 0 && (
    <Container className="flex flex-col gap-y-1 px-6 py-4" data-testid="not-enough-stock">
      {short.map((l) => (
        <Text key={l.id} lang={lang} size="small" className="break-words text-ui-fg-error">
          {t(shortText(l.title, l.short))}
        </Text>
      ))}
    </Container>
  );
  if (!found) return shortage || null;
  const mayPack = can("orders.fulfil");
  const mayMove = mayMoveStock(can("stock.edit"), q.data!);
  /** The steps to move stock; who cannot do them reads whom to ask. */
  const moveSteps = ({ intro, steps }: ReturnType<typeof splitSetHelp>) => (
    <>
      <Help {...intro} />
      <ol className="flex list-outside list-decimal flex-col gap-y-1 pl-5">
        {steps.map((step) => (
          <li key={step.en} className="txt-small text-ui-fg-subtle">
            <Help {...step} />
          </li>
        ))}
      </ol>
      <Text size="small" className="break-all">
        Order ID: {order.id}
      </Text>
      {!mayMove && <Help {...ASK_OWNER} />}
    </>
  );
  const DELETED = { en: "a deleted location", bn: "মুছে ফেলা একটি লোকেশন" };
  const names = (list: (string | null)[], l: "en" | "bn") => list.map((n) => n ?? DELETED[l]);
  const groups = (
    <Container className="divide-y p-0">
      <PageHeader
        title={{ en: "Pack this order here", bn: "এই অর্ডার এখান থেকে প্যাক করুন" }}
        help={{
          en: 'You see this because the order\'s stock is kept at a different location than the one "Create fulfillment" starts with, or at more than one. Pack each location with its own button.',
          bn: "এই অর্ডারের স্টক “Create fulfillment” যে লোকেশন দিয়ে শুরু হয় সেখানে নেই, বা একাধিক লোকেশনে আছে, তাই এটি দেখছেন। প্রতিটি লোকেশন তার নিজের বাটন দিয়ে প্যাক করুন।",
        }}
        level="h2"
        langSwitch={false}
      />
      {found.groups.map((g) => (
        <div key={g.lines[0]!.id} lang={lang} className="flex flex-col gap-y-2 px-6 py-4">
          <Text weight="plus" className="break-words">
            {g.location.name ?? t({ en: "Deleted location", bn: "মুছে ফেলা লোকেশন" })}
          </Text>
          <ul className="flex flex-col gap-y-1">
            {g.lines.map((l) => (
              <li key={l.id}>
                <Text size="small" className="break-words">
                  {l.quantity} × {l.title}
                </Text>
              </li>
            ))}
          </ul>
          {g.location.name === null ? (
            moveSteps(DELETED_LOCATION)
          ) : !mayPack ? (
            <Help en="Your role cannot pack orders." bn="আপনার রোল থেকে অর্ডার প্যাক করা যায় না।" />
          ) : !g.location.editable ? (
            <Help
              en="Staff of this location pack these products."
              bn="এই লোকেশনের স্টাফ এই পণ্যগুলো প্যাক করবেন।"
            />
          ) : (
            <Button
              size="small"
              className="h-auto max-w-full self-start whitespace-normal break-words text-left"
              disabled={pack.isPending || q.isFetching || g.lines.some((l) => l.short > 0)}
              onClick={() => pack.mutate(g)}
            >
              {t({
                en: `Pack from ${g.location.name}`,
                bn: `${g.location.name} থেকে প্যাক করুন`,
              })}
            </Button>
          )}
        </div>
      ))}
      {found.blocked.map(({ line, names: at }) => (
        <div key={line.id} lang={lang} className="flex flex-col gap-y-2 px-6 py-4">
          <Text weight="plus" className="break-words">
            {line.quantity} × {line.title}
          </Text>
          {moveSteps(splitSetHelp({ en: names(at, "en"), bn: names(at, "bn") }, at.includes(null)))}
        </div>
      ))}
    </Container>
  );
  return (
    <>
      {shortage}
      {groups}
    </>
  );
};

export const config = defineWidgetConfig({ zone: "order.details.before" });

export default OrderPackingWidget;
