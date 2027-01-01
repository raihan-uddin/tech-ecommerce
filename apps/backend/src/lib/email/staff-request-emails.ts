import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { DEMAND_MODULE } from "../../modules/demand";
import type DemandModuleService from "../../modules/demand/service";
import { connectorParts } from "../connector-changes";
import { renderLeadEmail, type LeadPackage } from "../builder-lead";
import { renderContactEmail } from "../contact-message";
import { placedAt, realOrderNumber } from "../order-number";
import { activeOwnerIds } from "../rbac/owners";
import { adminAppUrl } from "../staff/admin-url";
import {
  orderAlertRecipients,
  storeInfo,
  type ChangeComing,
  type OwnerEndedRef,
  type PaymentChecksRef,
  type StaffEntryRef,
  type TimeWindowRef,
} from "./order-emails";
import { shownReference } from "../payments/check-payments";
import { GATEWAYS } from "../payments/gateways";
import { stillOpen } from "../payments/payment-checks";
import { emailChangeTold, settingsChange } from "../settings-notice";
import { unfinishedBetween } from "../unfinished-orders";
import {
  renderAlertsStopped,
  renderOwnerEnded,
  renderPaymentChecks,
  renderProductRequests,
  renderSettingsChanged,
  renderUnfinishedOrders,
  STAFF_ALERTS_STOPPED,
  STAFF_BUILDER_LEAD,
  STAFF_CONTACT_MESSAGE,
  STAFF_OWNER_ENDED,
  STAFF_PAYMENT_CHECKS,
  STAFF_PRODUCT_REQUESTS,
  STAFF_SETTINGS_CHANGED,
  STAFF_UNFINISHED_ORDERS,
} from "./templates";

// Staff emails about what a customer asked for (issue 1831). The notification row stores the
// entry's id only, never a name, mobile or message; the email is built from the entry when it is
// sent (first try or a retry), so erasing the entry also ends an email that still waits.

/** Taken up by staff or erased by now, or nothing left to tell: the email is not sent and not retried. */
export class NothingToTell extends Error {}

/** Products named in one product request email; the rest is a number. */
const MAX_LISTED = 10;

type Data = Partial<
  StaffEntryRef & TimeWindowRef & PaymentChecksRef & OwnerEndedRef & { coming: ChangeComing }
>;
type Message = { subject: string; html: string; text: string };

const demandOf = (container: MedusaContainer) =>
  container.resolve<DemandModuleService>(DEMAND_MODULE);

/** New requests staff have not handled yet, made in [since, until). An erase blanks the mobile. */
export const requestsBetween = (since: string, until: string) => ({
  status: "open" as const,
  phone: { $ne: "" },
  created_at: { $gte: new Date(since), $lt: new Date(until) },
});

async function contactMessage(container: MedusaContainer, { entry_id }: Data): Promise<Message> {
  if (!entry_id) throw new Error("Email has no entry_id");
  const [t] = await demandOf(container).listContactTickets({ id: entry_id }, { take: 1 });
  // An erase blanks the message.
  if (!t || t.status !== "open" || !t.message) throw new NothingToTell();
  return renderContactEmail({ ...t, attachment: t.attachment_key }, t.ticket_number);
}

async function builderLead(container: MedusaContainer, { entry_id }: Data): Promise<Message> {
  if (!entry_id) throw new Error("Email has no entry_id");
  const [lead] = await demandOf(container).listBuilderLeads({ id: entry_id }, { take: 1 });
  // An erase blanks the mobile.
  if (!lead || lead.status !== "open" || !lead.phone) throw new NothingToTell();
  return renderLeadEmail(lead, lead.lead_number, lead.package as unknown as LeadPackage | null);
}

async function productRequests(container: MedusaContainer, data: Data): Promise<Message> {
  if (!data.since || !data.until) throw new Error("Email has no time window");
  const [rows, count] = await demandOf(container).listAndCountProductRequests(
    requestsBetween(data.since, data.until),
    { select: ["id", "product_id", "quantity"], take: MAX_LISTED, order: { created_at: "ASC" } },
  );
  if (!count) throw new NothingToTell();
  const ids = [...new Set(rows.flatMap((r) => (r.product_id ? [r.product_id] : [])))];
  const { data: products } = ids.length
    ? await container.resolve(ContainerRegistrationKeys.QUERY).graph({
        entity: "product",
        fields: ["id", "title"],
        filters: { id: ids },
      })
    : { data: [] };
  const titles = new Map(products.map((p) => [p.id, p.title]));
  return renderProductRequests({
    store: await storeInfo(container, "en"),
    count,
    // What a customer typed instead of a product may hold anything, a name or number too.
    products: rows.map((r) => ({
      title: titles.get(r.product_id ?? "") ?? "A product that is not in the catalogue",
      quantity: r.quantity,
    })),
    url: adminAppUrl(process.env, "/demand"),
  });
}

/** Read again at each try: an order staff cancelled or settled meanwhile is not named. */
async function unfinishedOrders(container: MedusaContainer, data: Data): Promise<Message> {
  if (!data.since || !data.until) throw new Error("Email has no time window");
  const { count, orders } = await unfinishedBetween(container, data.since, data.until, MAX_LISTED);
  if (!count) throw new NothingToTell();
  return renderUnfinishedOrders({
    store: await storeInfo(container, "en"),
    count,
    orders: orders.map((o) => ({
      number: realOrderNumber(o.display_id) ? `#${o.display_id}` : null,
      placed: placedAt(o.created_at),
      url: adminAppUrl(process.env, `/orders/${o.id}`),
    })),
  });
}

/** Read again at each try: a payment staff have dealt with meanwhile is not named. */
async function paymentChecks(container: MedusaContainer, { check_ids }: Data): Promise<Message> {
  if (!check_ids) throw new Error("Email has no check_ids");
  const open = await stillOpen(check_ids);
  if (!open.length) throw new NothingToTell();
  return renderPaymentChecks({
    store: await storeInfo(container, "en"),
    payments: open.map((row) => ({
      gateway: GATEWAYS.find((g) => g.slug === row.gateway)?.name ?? row.gateway,
      reference: shownReference(row),
      amount: row.amount,
      paid: row.state === "paid_without_order",
    })),
    url: adminAppUrl(process.env, "/order-queue"),
  });
}

async function settingsChanged(
  container: MedusaContainer,
  data: Data,
  to: string,
): Promise<Message> {
  if (!data.since || !data.until) throw new Error("Email has no time window");
  const { coming } = data;
  // Up to the change itself. `until` stays a little earlier: a save that was being written then is
  // in the next email.
  const until = new Date(coming?.at ?? data.until);
  const change = await settingsChange(container, new Date(data.since), until);
  if (!change && !coming) throw new NothingToTell();
  const [by] = coming?.by
    ? await container
        .resolve(Modules.USER)
        .listUsers({ id: coming.by }, { select: ["id", "email"], withDeleted: true })
    : [];
  const first = change?.first ?? coming!.at;
  const last = coming?.at ?? change!.last;
  const when = (l: "en" | "bn") =>
    [...new Set([placedAt(first, l), placedAt(last, l)])].join(" – ");
  return renderSettingsChanged({
    store: await storeInfo(container, "en"),
    who: [...new Set([...(change?.who ?? []), ...(by ? [by.email] : [])])],
    when: { en: when("en"), bn: when("bn") },
    parts: [...connectorParts(coming?.changes ?? [], true), ...(change?.parts ?? [])],
    last: !!coming,
    again: !coming && (await emailChangeTold(container, to, new Date(data.since), until)),
    url: adminAppUrl(process.env, "/settings/activity-log"),
  });
}

/** Read again at each try: an address that is back on the list is not told. */
async function alertsStopped(container: MedusaContainer, _: Data, to: string): Promise<Message> {
  const list = await orderAlertRecipients(container);
  if (list.some((e) => e.toLowerCase() === to.toLowerCase())) throw new NothingToTell();
  return renderAlertsStopped({ store: await storeInfo(container, "en") });
}

/** Read again at each try: somebody who is an Owner again is not told. */
async function ownerEnded(container: MedusaContainer, { user_id, how }: Data): Promise<Message> {
  if (!user_id || !how) throw new Error("Email has no user_id");
  if ((await activeOwnerIds(container)).includes(user_id)) throw new NothingToTell();
  return renderOwnerEnded({ store: await storeInfo(container, "en"), how });
}

export const STAFF_REQUEST_EMAILS: Record<
  string,
  (container: MedusaContainer, data: Data, to: string) => Promise<Message>
> = {
  [STAFF_CONTACT_MESSAGE]: contactMessage,
  [STAFF_BUILDER_LEAD]: builderLead,
  [STAFF_PRODUCT_REQUESTS]: productRequests,
  [STAFF_UNFINISHED_ORDERS]: unfinishedOrders,
  [STAFF_PAYMENT_CHECKS]: paymentChecks,
  [STAFF_SETTINGS_CHANGED]: settingsChanged,
  [STAFF_ALERTS_STOPPED]: alertsStopped,
  [STAFF_OWNER_ENDED]: ownerEnded,
};
