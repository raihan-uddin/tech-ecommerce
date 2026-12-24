import { PaymentActions } from "@medusajs/framework/utils";
import type { ProviderWebhookPayload, WebhookActionResult } from "@medusajs/framework/types";
import type { GatewayConfig } from "../../lib/payments/gateway-config";
import {
  GatewayPaymentProvider,
  sessionIdOf,
  type SessionData,
  type StartInput,
  type Verdict,
} from "../../lib/payments/gateway-provider";
import { storefrontUrl, text, webhookUrl, whole } from "../../lib/payments/gateways";
import { checkPayment, createSession, type SslConfig } from "../../lib/payments/sslcommerz";

const sslConfig = (cfg: GatewayConfig): SslConfig => ({
  mode: cfg.mode,
  store_id: cfg.values.store_id!,
  store_password: cfg.values.store_password!,
});

/**
 * SSLCOMMERZ hosted checkout (#506), registered as `pp_sslcommerz_default`. The transaction id
 * we give SSLCOMMERZ is the payment session's own id, so every later question is asked about
 * exactly that session and nothing the browser brings back is needed.
 */
class SslcommerzPaymentProvider extends GatewayPaymentProvider {
  static identifier = "sslcommerz";
  protected readonly slug = "sslcommerz";

  protected async start(cfg: GatewayConfig, input: StartInput): Promise<SessionData> {
    const host = new URL(storefrontUrl(input.locale, "return")).hostname;
    const redirect_url = await createSession(sslConfig(cfg), {
      tran_id: input.ref,
      amount: input.amount,
      // SSLCOMMERZ returns the shopper with a form POST; the storefront forwards it to the page.
      return_url: storefrontUrl(input.locale, "callback"),
      ipn_url: webhookUrl("pp_sslcommerz_default"),
      customer: {
        name: text(input.shopper.name, 50, "Customer"),
        // Required by SSLCOMMERZ; a shopper may check out with a mobile number only.
        email: whole(input.shopper.email, 50, `customer@${host}`),
        phone: whole(input.shopper.phone, 20, "00000000000"),
        address: text(input.shopper.address, 50, "Bangladesh"),
        city: text(input.shopper.city, 50, "Dhaka"),
      },
    });
    return { redirect_url };
  }

  protected async check(cfg: GatewayConfig, data: SessionData): Promise<Verdict> {
    return checkPayment(sslConfig(cfg), String(data.ref), String(data.amount));
  }

  /**
   * IPN (`POST /hooks/payment/sslcommerz_default`, form encoded). Anyone can post here, so the
   * body is used for one thing only: which session to look at. Medusa then completes that
   * session's cart, which calls `authorizePayment`, which asks SSLCOMMERZ. A forged or replayed
   * IPN therefore cannot mark anything paid, and one for an unknown session is dropped.
   */
  async getWebhookActionAndData(
    payload: ProviderWebhookPayload["payload"],
  ): Promise<WebhookActionResult> {
    const { status, tran_id: ref } = (payload.data ?? {}) as Record<string, unknown>;
    if (status !== "VALID" || typeof ref !== "string" || !/^[0-9A-Z]{26}$/.test(ref)) {
      return { action: PaymentActions.NOT_SUPPORTED };
    }
    return { action: PaymentActions.AUTHORIZED, data: { session_id: sessionIdOf(ref), amount: 0 } };
  }
}

export default SslcommerzPaymentProvider;
