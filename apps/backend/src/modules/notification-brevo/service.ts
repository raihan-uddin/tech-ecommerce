import { container as appContainer } from "@medusajs/framework";
import { AbstractNotificationProviderService } from "@medusajs/framework/utils";
import type {
  ProviderSendNotificationDTO,
  ProviderSendNotificationResultsDTO,
} from "@medusajs/framework/types";
import { sendBrevoEmail, type BrevoConfig, type EmailMessage } from "../../lib/email/brevo";
import { backInStockData, settleStockAlert } from "../../lib/email/back-in-stock";
import {
  emailDataFor,
  MAX_EMAIL_ATTEMPTS,
  type EmailRef,
  type PriceAlertRef,
  type StockAlertRef,
} from "../../lib/email/order-emails";
import { priceDropData, settlePriceAlert } from "../../lib/email/price-drop";
import {
  BACK_IN_STOCK,
  PRICE_DROP,
  renderBackInStock,
  renderEmail,
  renderPriceDrop,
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
type AlertData = Partial<StockAlertRef & PriceAlertRef>;
type Settle = (c: typeof appContainer, id: string, status: "notified" | "failed") => Promise<void>;

/** The alert emails: the alert's id in the row, how to build the message, how to settle it. */
const ALERT_EMAILS: Record<
  string,
  {
    id: (d: AlertData) => string | undefined;
    message: (d: AlertData) => Promise<Pick<EmailMessage, "subject" | "html" | "text">>;
    settle: Settle;
  }
> = {
  [BACK_IN_STOCK]: {
    id: (d) => d.stock_alert_id,
    message: async (d) => renderBackInStock(await backInStockData(appContainer, d)),
    settle: settleStockAlert,
  },
  [PRICE_DROP]: {
    id: (d) => d.price_alert_id,
    message: async (d) => renderPriceDrop(await priceDropData(appContainer, d)),
    settle: settlePriceAlert,
  },
};

class BrevoNotificationProvider extends AbstractNotificationProviderService {
  static identifier = "brevo";

  async send(n: ProviderSendNotificationDTO): Promise<ProviderSendNotificationResultsDTO> {
    const alert = ALERT_EMAILS[n.template];
    if (!alert) return this.sendEmail(n);
    // A stock or price alert (#496, issue 905) follows its email: `notified` when it is out,
    // `failed` when the last retry failed, so it never stays in `sending`.
    const data = (n.data ?? {}) as AlertData & { _attempts?: number };
    const alertId = alert.id(data);
    try {
      const result = await this.sendEmail(n);
      if (alertId) await alert.settle(appContainer, alertId, "notified");
      return result;
    } catch (err) {
      if (alertId && Number(data._attempts ?? 1) >= MAX_EMAIL_ATTEMPTS) {
        await alert.settle(appContainer, alertId, "failed");
      }
      throw err;
    }
  }

  private async sendEmail(
    n: ProviderSendNotificationDTO,
  ): Promise<ProviderSendNotificationResultsDTO> {
    const alert = ALERT_EMAILS[n.template];
    if (!alert && !(TEMPLATES as readonly string[]).includes(n.template)) {
      throw new Error(`Unknown email template: ${n.template}`);
    }
    const config = await appContainer
      .resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE)
      .getConfig("email");
    if (!config) throw new Error("The email connector is not configured in admin");

    // The row stores ids only (no PII); the email is rebuilt from the order or alert now.
    const message = alert
      ? await alert.message((n.data ?? {}) as AlertData)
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
