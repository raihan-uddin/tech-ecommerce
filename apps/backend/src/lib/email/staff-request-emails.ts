import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { DEMAND_MODULE } from "../../modules/demand";
import type DemandModuleService from "../../modules/demand/service";
import { renderLeadEmail, type LeadPackage } from "../builder-lead";
import { renderContactEmail } from "../contact-message";
import { adminAppUrl } from "../staff/invite-email";
import { storeInfo, type TimeWindowRef, type StaffEntryRef } from "./order-emails";
import { unfinishedBetween } from "../unfinished-orders";
import {
  renderProductRequests,
  renderUnfinishedOrders,
  STAFF_BUILDER_LEAD,
  STAFF_CONTACT_MESSAGE,
  STAFF_PRODUCT_REQUESTS,
  STAFF_UNFINISHED_ORDERS,
} from "./templates";

// Staff emails about what a customer asked for (issue 1831). The notification row stores the
// entry's id only, never a name, mobile or message; the email is built from the entry when it is
// sent (first try or a retry), so erasing the entry also ends an email that still waits.

/** Taken up by staff or erased by now, or nothing left to tell: the email is not sent and not retried. */
export class NothingToTell extends Error {}

/** Products named in one product request email; the rest is a number. */
const MAX_LISTED = 10;

type Data = Partial<StaffEntryRef & TimeWindowRef>;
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
      number: `#${o.display_id}`,
      placed: new Date(o.created_at).toLocaleString("en-GB", {
        timeZone: "Asia/Dhaka",
        dateStyle: "medium",
        timeStyle: "short",
      }),
      url: adminAppUrl(process.env, `/orders/${o.id}`),
    })),
  });
}

export const STAFF_REQUEST_EMAILS: Record<
  string,
  (container: MedusaContainer, data: Data) => Promise<Message>
> = {
  [STAFF_CONTACT_MESSAGE]: contactMessage,
  [STAFF_BUILDER_LEAD]: builderLead,
  [STAFF_PRODUCT_REQUESTS]: productRequests,
  [STAFF_UNFINISHED_ORDERS]: unfinishedOrders,
};
