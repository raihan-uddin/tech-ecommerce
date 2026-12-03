import { container as appContainer } from "@medusajs/framework";
import { AbstractNotificationProviderService } from "@medusajs/framework/utils";
import type {
  ProviderSendNotificationDTO,
  ProviderSendNotificationResultsDTO,
} from "@medusajs/framework/types";
import { sendBrevoEmail, type BrevoConfig } from "../../lib/email/brevo";
import { backInStockData, settleStockAlert } from "../../lib/email/back-in-stock";
import {
  emailDataFor,
  MAX_EMAIL_ATTEMPTS,
  type EmailRef,
  type StockAlertRef,
} from "../../lib/email/order-emails";
import {
  BACK_IN_STOCK,
  renderBackInStock,
  renderEmail,
  TEMPLATES,
  type TemplateId,
} from "../../lib/email/templates";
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
    if (n.template !== BACK_IN_STOCK) return this.sendEmail(n);
    // A "notify me" alert (#496) follows its email: `notified` when it is out, `failed` when
    // the last retry failed, so it never stays in `sending`.
    const { stock_alert_id: alertId, _attempts } = (n.data ?? {}) as Partial<StockAlertRef> & {
      _attempts?: number;
    };
    try {
      const result = await this.sendEmail(n);
      if (alertId) await settleStockAlert(appContainer, alertId, "notified");
      return result;
    } catch (err) {
      if (alertId && Number(_attempts ?? 1) >= MAX_EMAIL_ATTEMPTS) {
        await settleStockAlert(appContainer, alertId, "failed");
      }
      throw err;
    }
  }

  private async sendEmail(
    n: ProviderSendNotificationDTO,
  ): Promise<ProviderSendNotificationResultsDTO> {
    const stockAlert = n.template === BACK_IN_STOCK;
    if (!stockAlert && !(TEMPLATES as readonly string[]).includes(n.template)) {
      throw new Error(`Unknown email template: ${n.template}`);
    }
    const config = await appContainer
      .resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE)
      .getConfig("email");
    if (!config) throw new Error("The email connector is not configured in admin");

    // The row stores ids only (no PII); the email is rebuilt from the order or alert now.
    const message = stockAlert
      ? renderBackInStock(await backInStockData(appContainer, n.data as Partial<StockAlertRef>))
      : renderEmail(
          n.template as TemplateId,
          await emailDataFor(appContainer, n.data as Partial<EmailRef>),
        );
    const { messageId } = await sendBrevoEmail(config.values as unknown as BrevoConfig, {
      to: [{ email: n.to }],
      ...message,
      tags: [n.template],
    });
    return { id: messageId };
  }
}

export default BrevoNotificationProvider;
