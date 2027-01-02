import { container as appContainer } from "@medusajs/framework";
import { AbstractNotificationProviderService } from "@medusajs/framework/utils";
import type {
  ProviderSendNotificationDTO,
  ProviderSendNotificationResultsDTO,
} from "@medusajs/framework/types";
import {
  BrevoOutcomeUnknown,
  sendBrevoEmail,
  type BrevoConfig,
  type EmailMessage,
} from "../../lib/email/brevo";
import { backInStockData, settleStockAlert } from "../../lib/email/back-in-stock";
import {
  emailDataFor,
  MAX_EMAIL_ATTEMPTS,
  type EmailRef,
  type PriceAlertRef,
  type StockAlertRef,
} from "../../lib/email/order-emails";
import { OUTDATED_ID, sendKey, SKIPPED_ID, type SendMarks } from "../../lib/email/interrupted";
import { alertEmailState, moveAlert } from "../../lib/alert-emails";
import { EmailStopped, stoppedEmails } from "../../lib/email-opt-out";
import { orderEmailOutdated } from "../../lib/email/outdated";
import { priceDropData, settlePriceAlert } from "../../lib/email/price-drop";
import { stopLink } from "../../lib/email/stop-link";
import { NothingToReview, reviewRequestData } from "../../lib/email/review-request";
import { NothingToTell, STAFF_REQUEST_EMAILS } from "../../lib/email/staff-request-emails";
import {
  BACK_IN_STOCK,
  PRICE_DROP,
  renderBackInStock,
  renderEmail,
  renderPriceDrop,
  renderReviewRequest,
  REVIEW_REQUEST,
  TEMPLATES,
  withStopLink,
  type TemplateId,
} from "../../lib/email/templates";
import {
  ChannelOff,
  emailOverrideNeeded,
  eventForQueuedTemplate,
  loadNotifications,
  resolveEmail,
} from "../../lib/notifications/gate";
import {
  varsForBackInStock,
  varsForOrder,
  varsForPriceDrop,
  varsForReviewRequest,
} from "../../lib/notifications/vars";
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
type Settle = (
  c: typeof appContainer,
  id: string,
  status: "notified" | "failed" | "cancelled",
) => Promise<void>;

/**
 * The alert emails: the alert's letter in a stop link and its id in the row, how to build the
 * message, how to settle it.
 */
const ALERT_EMAILS: Record<
  string,
  {
    kind: "stock" | "price";
    ref: "s" | "p";
    id: (d: AlertData) => string | undefined;
    message: (d: AlertData) => Promise<Pick<EmailMessage, "subject" | "html" | "text">>;
    settle: Settle;
  }
> = {
  [BACK_IN_STOCK]: {
    kind: "stock",
    ref: "s",
    id: (d) => d.stock_alert_id,
    message: async (d) => renderBackInStock(await backInStockData(appContainer, d)),
    settle: settleStockAlert,
  },
  [PRICE_DROP]: {
    kind: "price",
    ref: "p",
    id: (d) => d.price_alert_id,
    message: async (d) => renderPriceDrop(await priceDropData(appContainer, d)),
    settle: settlePriceAlert,
  },
};

/** The address is no longer the one of the account the alert belongs to. */
class AddressMoved extends Error {}

class BrevoNotificationProvider extends AbstractNotificationProviderService {
  static identifier = "brevo";

  /**
   * Keeps `data._sending` right: the module saves `n.data` with the outcome. It stays while
   * nobody knows whether the email went out (lib/email/interrupted.ts), and goes once it did.
   */
  async send(n: ProviderSendNotificationDTO): Promise<ProviderSendNotificationResultsDTO> {
    const started = new Date().toISOString();
    try {
      const result = await this.sendOrSkip(n);
      if ((n.data as SendMarks | null)?._sending) n.data = { ...n.data, _sending: null };
      return result;
    } catch (err) {
      if (err instanceof BrevoOutcomeUnknown) {
        n.data = { ...n.data, _sending: (n.data as SendMarks | null)?._sending ?? started };
      }
      throw err;
    }
  }

  private async sendOrSkip(
    n: ProviderSendNotificationDTO,
  ): Promise<ProviderSendNotificationResultsDTO> {
    const alert = ALERT_EMAILS[n.template];
    // A stock or price alert (#496, issue 905) follows its email: `notified` when it is out,
    // `failed` when the last retry failed, so it never stays in `sending`. A channel that was
    // switched off after the email was queued sends nothing and is not retried.
    const data = (n.data ?? {}) as AlertData & { _attempts?: number };
    const alertId = alert?.id(data);
    // The order moved on while the email waited (cancelled, delivered, collected): done, not sent.
    if (await orderEmailOutdated(appContainer, n.template, n.data as Partial<EmailRef>)) {
      return { id: OUTDATED_ID };
    }
    try {
      const result = await this.sendEmail(n);
      if (alert && alertId) await alert.settle(appContainer, alertId, "notified");
      return result;
    } catch (err) {
      // Nothing left to review (issue 559): cancelled, returned or reviewed since it was queued.
      // Or staff already closed the entry, or it was erased (issue 1831).
      if (
        err instanceof ChannelOff ||
        err instanceof NothingToReview ||
        err instanceof NothingToTell
      ) {
        return { id: SKIPPED_ID };
      }
      // The account's email changed, or the address stopped them, since it was queued (issue
      // 1718): never sent and never retried. A moved alert waits again as a new one (issue 1852).
      if (err instanceof AddressMoved) {
        if (alert && alertId) await moveAlert(appContainer, alert.kind, alertId);
        return { id: SKIPPED_ID };
      }
      if (err instanceof EmailStopped) {
        if (alert && alertId) await alert.settle(appContainer, alertId, "cancelled");
        return { id: SKIPPED_ID };
      }
      if (alert && alertId && Number(data._attempts ?? 1) >= MAX_EMAIL_ATTEMPTS) {
        await alert.settle(appContainer, alertId, "failed");
      }
      throw err;
    }
  }

  private async sendEmail(
    n: ProviderSendNotificationDTO,
  ): Promise<ProviderSendNotificationResultsDTO> {
    const alert = ALERT_EMAILS[n.template];
    const review = n.template === REVIEW_REQUEST;
    const staff = Object.hasOwn(STAFF_REQUEST_EMAILS, n.template)
      ? STAFF_REQUEST_EMAILS[n.template]
      : undefined;
    if (!alert && !review && !staff && !(TEMPLATES as readonly string[]).includes(n.template)) {
      throw new Error(`Unknown email template: ${n.template}`);
    }
    // On every try, before anything that can fail for another reason, so that an email nobody
    // wants any more ends here and is not retried for hours.
    const alertId = alert?.id((n.data ?? {}) as AlertData) ?? "";
    if (alert) {
      const state = await alertEmailState(appContainer, alert.kind, alertId, n.to);
      if (state === "stopped") throw new EmailStopped("alerts");
      if (state === "moved") throw new AddressMoved();
    }
    if (review && (await stoppedEmails(appContainer, [n.to], "reviews")).size) {
      throw new EmailStopped("reviews");
    }
    const config = await appContainer
      .resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE)
      .getConfig("email");
    if (!config) throw new Error("The email connector is not configured in admin");

    // The row stores ids only (no PII); the email is rebuilt from the order or alert now.
    let message = alert
      ? await alert.message((n.data ?? {}) as AlertData)
      : review
        ? renderReviewRequest(await reviewRequestData(appContainer, n.data as Partial<EmailRef>))
        : staff
          ? await staff(appContainer, n.data ?? {}, n.to)
          : renderEmail(
              n.template as TemplateId,
              await emailDataFor(appContainer, n.data as Partial<EmailRef>, n.template),
            );
    message = await applyTemplate(n, message);
    // Last, so that a stop made a moment ago still counts. An error here leaves the email failed
    // for the retry job: it is never sent unchecked or without its link. Only alerts and review
    // requests: every other template belongs to an order and always goes out.
    const locale = (n.data as { locale?: string } | undefined)?.locale === "bn" ? "bn" : "en";
    const about = alert
      ? { ref: alert.ref, id: alertId }
      : review
        ? { ref: "o" as const, id: (n.data as Partial<EmailRef> | null)?.order_id ?? "" }
        : null;
    const stop = about && (await stopLink(appContainer, { ...about, to: n.to, locale }));
    if (stop) message = withStopLink(message, locale, alert ? "alerts" : "reviews", stop.href);
    const { messageId } = await sendBrevoEmail(config.values as unknown as BrevoConfig, {
      to: [{ email: n.to }],
      ...message,
      ...(stop && { unsubscribe: stop.unsubscribe }),
      tags: [n.template],
      idempotency_key: sendKey(n),
    });
    // The Owners hear again once the test mode is over (jobs/settings-notice.ts).
    if (staff && config.values.mode === "sandbox") n.data = { ...n.data, _test: true };
    return { id: messageId };
  }
}

/**
 * A saved template replaces the built-in message for this language. No template, or a blank
 * subject and body: the built-in message, the same object. Email switched off: nothing is sent.
 * Variables are read only when a custom body is actually used.
 */
async function applyTemplate(
  n: ProviderSendNotificationDTO,
  message: { subject: string; html: string; text: string },
) {
  const event = eventForQueuedTemplate(n.template);
  if (!event) return message;
  const locale = (n.data as { locale?: string } | undefined)?.locale === "bn" ? "bn" : "en";
  const saved = await loadNotifications(appContainer);
  const need = emailOverrideNeeded(saved, event, locale);
  if (need === "skip") throw new ChannelOff(event);
  if (need === "builtin") return message;
  const vars =
    n.template === "back-in-stock"
      ? varsForBackInStock(await backInStockData(appContainer, n.data))
      : n.template === "price-drop"
        ? varsForPriceDrop(await priceDropData(appContainer, n.data))
        : n.template === REVIEW_REQUEST
          ? varsForReviewRequest(await reviewRequestData(appContainer, n.data as Partial<EmailRef>))
          : varsForOrder(await emailDataFor(appContainer, n.data as Partial<EmailRef>, n.template));
  return resolveEmail(saved, event, locale, vars, message) ?? message;
}

export default BrevoNotificationProvider;
