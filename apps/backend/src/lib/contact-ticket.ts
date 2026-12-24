import type { MedusaContainer } from "@medusajs/framework/types";
import { DEMAND_MODULE } from "../modules/demand";
import type DemandModuleService from "../modules/demand/service";
import type { ContactMessageBody } from "../api/store/contact/validators";

/**
 * Saves one contact-form message on the demand module (#851). The demand service does not
 * import this file. Personal data is only what the form collected.
 */
export async function saveContactTicket(
  scope: MedusaContainer,
  body: ContactMessageBody,
  attachment?: { key: string; name: string; mime: string },
): Promise<{ id: string; ticket_number: string }> {
  const demand = scope.resolve<DemandModuleService>(DEMAND_MODULE);
  const ticket_number = await demand.nextTicketNumber();
  const { id } = await demand.createContactTickets({
    ticket_number,
    name: body.name,
    ...(body.phone ? { phone: body.phone } : {}),
    ...(body.email ? { email: body.email } : {}),
    ...(body.topic ? { topic: body.topic } : {}),
    ...(body.order_number ? { order_number: body.order_number } : {}),
    message: body.message,
    locale: body.locale,
    ...(attachment
      ? {
          attachment_key: attachment.key,
          attachment_name: attachment.name,
          attachment_mime: attachment.mime,
        }
      : {}),
  });
  return { id, ticket_number };
}
