import { PaymentActions } from "@medusajs/framework/utils";
import type { WebhookActionResult } from "@medusajs/framework/types";
import {
  createPayment,
  findRefund,
  refundPayment,
  settlePayment,
  type BkashConfig,
  type BkashRefund,
} from "../../lib/payments/bkash";
import { EXECUTE_NOTE, noteExecute } from "../../lib/payments/execute-note";
import type { GatewayConfig } from "../../lib/payments/gateway-config";
import {
  GatewayPaymentProvider,
  type RefundAttempt,
  type SessionData,
  type StartInput,
  type Verdict,
} from "../../lib/payments/gateway-provider";
import { GatewayError, storefrontUrl, whole } from "../../lib/payments/gateways";

const bkashConfig = (cfg: GatewayConfig): BkashConfig => ({
  mode: cfg.mode,
  username: cfg.values.username!,
  password: cfg.values.password!,
  app_key: cfg.values.app_key!,
  app_secret: cfg.values.app_secret!,
});

/**
 * bKash tokenised checkout (#500), registered as `pp_bkash_default`. bKash's payment id is
 * stored with the session when the payment is created; the id in the callback URL is ignored,
 * so a shopper cannot point their cart at somebody else's payment.
 */
class BkashPaymentProvider extends GatewayPaymentProvider {
  static identifier = "bkash";
  protected readonly slug = "bkash";

  protected async start(cfg: GatewayConfig, input: StartInput): Promise<SessionData> {
    const { phone } = input.shopper;
    const payment = await createPayment(bkashConfig(cfg), {
      ref: input.ref,
      amount: input.amount,
      callback_url: storefrontUrl(input.locale, "return"),
      // bKash allows anything but < > & here.
      payer: whole(
        typeof phone === "string" ? phone.replace(/[<>&]/g, "") : "",
        20,
        input.ref.slice(0, 20),
      ),
    });
    // Medusa copies the old data into a session it starts again: a new payment has no note.
    return { ...payment, [EXECUTE_NOTE]: null };
  }

  /** Settling executes the payment (takes the money); looking only queries it. */
  protected async check(cfg: GatewayConfig, data: SessionData, settle: boolean): Promise<Verdict> {
    const note = async () => {
      try {
        // In `data` too: what this check returns is saved as the session's data.
        data[EXECUTE_NOTE] = await noteExecute(String(data.ref));
      } catch (err) {
        throw new GatewayError(
          `not confirmed at bKash, its note could not be saved: ${(err as Error).message}`,
        );
      }
    };
    return settlePayment(
      bkashConfig(cfg),
      String(data.payment_id),
      String(data.amount),
      settle ? note : null,
    );
  }

  /** The payment and transaction ids are the ones kept when it was paid. */
  private bkashRefund(data: SessionData, attempt: RefundAttempt): BkashRefund {
    if (typeof data.payment_id !== "string" || typeof data.trx_id !== "string") {
      throw new GatewayError("this payment has no bKash transaction id");
    }
    return {
      payment_id: data.payment_id,
      trx_id: data.trx_id,
      amount: attempt.amount,
      sku: String(data.ref),
      reason: "Order refund",
      known: attempt.known.map((r) => String(r.refund_trx_id)),
      by_hand: attempt.by_hand,
    };
  }

  /** bKash's Refund API. */
  protected async refund(
    cfg: GatewayConfig,
    data: SessionData,
    attempt: RefundAttempt,
  ): Promise<SessionData> {
    return refundPayment(bkashConfig(cfg), this.bkashRefund(data, attempt));
  }

  /** bKash's Refund Status API. */
  protected async findRefund(
    cfg: GatewayConfig,
    data: SessionData,
    attempt: RefundAttempt,
  ): Promise<SessionData> {
    return findRefund(bkashConfig(cfg), this.bkashRefund(data, attempt));
  }

  /** bKash's checkout has no server notification: the shopper's return starts the check. */
  async getWebhookActionAndData(): Promise<WebhookActionResult> {
    return { action: PaymentActions.NOT_SUPPORTED };
  }
}

export default BkashPaymentProvider;
