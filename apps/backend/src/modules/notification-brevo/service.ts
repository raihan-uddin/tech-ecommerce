import { container as appContainer } from "@medusajs/framework";
import { AbstractNotificationProviderService } from "@medusajs/framework/utils";
import type {
  ProviderSendNotificationDTO,
  ProviderSendNotificationResultsDTO,
} from "@medusajs/framework/types";
import { sendBrevoEmail, type BrevoConfig } from "../../lib/email/brevo";
import { emailDataFor, type EmailRef } from "../../lib/email/order-emails";
import { renderEmail, TEMPLATES, type TemplateId } from "../../lib/email/templates";
import { INTEGRATIONS_MODULE } from "../integrations";
import type IntegrationsModuleService from "../integrations/service";

/**
 * Email channel provider (#487), registered as `brevo`. It reads the API key from the encrypted
 * `email` connector at send time, so a key change in admin applies to the next email. A module
 * provider only sees its own module's container, so the connector store is read from the app
 * container. When the connector is not configured the send fails and the notification is kept
 * as failed, for the retry job.
 */
class BrevoNotificationProvider extends AbstractNotificationProviderService {
  static identifier = "brevo";

  async send(n: ProviderSendNotificationDTO): Promise<ProviderSendNotificationResultsDTO> {
    if (!(TEMPLATES as readonly string[]).includes(n.template)) {
      throw new Error(`Unknown email template: ${n.template}`);
    }
    const config = await appContainer
      .resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE)
      .getConfig("email");
    if (!config) throw new Error("The email connector is not configured in admin");

    // The row stores ids only (no PII); the email is rebuilt from the order now.
    const data = await emailDataFor(appContainer, n.data as Partial<EmailRef>);
    const message = renderEmail(n.template as TemplateId, data);
    const { messageId } = await sendBrevoEmail(config.values as unknown as BrevoConfig, {
      to: [{ email: n.to }],
      ...message,
      tags: [n.template],
    });
    return { id: messageId };
  }
}

export default BrevoNotificationProvider;
