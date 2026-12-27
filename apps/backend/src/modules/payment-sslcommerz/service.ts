import { container as appContainer } from "@medusajs/framework";
import { Modules, PaymentActions, PaymentSessionStatus } from "@medusajs/framework/utils";
import type {
  AuthorizePaymentInput,
  AuthorizePaymentOutput,
  ProviderWebhookPayload,
  WebhookActionResult,
} from "@medusajs/framework/types";
import type { GatewayConfig } from "../../lib/payments/gateway-config";
import {
  GatewayPaymentProvider,
  sessionIdOf,
  type RefundAttempt,
  type SessionData,
  type StartInput,
  type Verdict,
} from "../../lib/payments/gateway-provider";
import {
  GatewayError,
  money,
  storefrontUrl,
  text,
  webhookUrl,
  whole,
} from "../../lib/payments/gateways";
import { gatewayConfig } from "../../lib/payments/gateway-config";
import {
  closeHandedOver,
  eventOutcome,
  handOver,
  keepGatewayEvent,
  paymentSaved,
  paymentStanding,
} from "../../lib/payments/gateway-events";
import { reopenInTurn } from "../../lib/payments/failed-payment";
import { cartOfPayment, finishPaidOrder } from "../../lib/payments/finish-paid-order";
import { orderedSince } from "../../lib/payments/newer-order";
import { tellRefundNeeded } from "../../lib/payments/refund-needed";
import {
  checkPayment,
  createSession,
  initiateRefund,
  ipnIsGenuine,
  signedFields,
  type SslConfig,
} from "../../lib/payments/sslcommerz";

const sslConfig = (cfg: GatewayConfig): SslConfig => ({
  mode: cfg.mode,
  store_id: cfg.values.store_id!,
  store_password: cfg.values.store_password!,
});

/** All that is kept of an IPN: ids, amount, status, time. No card, wallet, bank or name. */
const IPN_KEPT = [
  "tran_id",
  "val_id",
  "bank_tran_id",
  "status",
  "amount",
  "currency",
  "tran_date",
  "risk_level",
];

/** Unsigned notifications dropped since the last warning line (see `warnUnsigned`). */
let unsigned = { warnedAt: 0, dropped: 0 };
/** For tests: the next unsigned notification is logged again. */
export const resetUnsignedIpnWarning = () => {
  unsigned = { warnedAt: 0, dropped: 0 };
};

/**
 * SSLCOMMERZ hosted checkout (#506), registered as `pp_sslcommerz_default`. The transaction id
 * we give SSLCOMMERZ is the payment session's own id, so every later question is asked about
 * exactly that session and nothing the browser brings back is needed.
 */
class SslcommerzPaymentProvider extends GatewayPaymentProvider {
  static identifier = "sslcommerz";
  protected readonly slug = "sslcommerz";
  // No `findRefund`: SSLCOMMERZ cannot be asked about a refund by our own id. One whose outcome
  // is unclear is never sent again; staff look in the merchant panel.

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
   * SSLCOMMERZ's refund API. It sends the money later (cards take days); what is kept is its
   * reference for the request. Each refund has its own id, made from Medusa's id for it; an
   * unknown one cannot be looked up by that id (so there is no `findRefund`), and is not resent.
   */
  protected async refund(
    cfg: GatewayConfig,
    data: SessionData,
    attempt: RefundAttempt,
  ): Promise<SessionData> {
    if (typeof data.bank_tran_id !== "string" || !data.bank_tran_id) {
      throw new GatewayError("this payment has no bank transaction id");
    }
    return initiateRefund(sslConfig(cfg), {
      bank_tran_id: data.bank_tran_id,
      tran_id: String(data.ref),
      refund_trans_id: attempt.request_id,
      amount: attempt.amount,
      remarks: "Order refund",
      known: attempt.known.map((r) => String(r.refund_ref_id)),
    });
  }

  /**
   * Anyone can post unsigned notifications, so they must not flood the log: at most one line a
   * minute, with how many were dropped since the last line.
   */
  private warnUnsigned(ref: string) {
    unsigned.dropped += 1;
    if (Date.now() - unsigned.warnedAt < 60_000) return;
    this.logger.warn(
      `[payments] sslcommerz: a payment notification without a valid signature was dropped, ` +
        `reference ${ref} (${unsigned.dropped} dropped since the last such line)`,
    );
    unsigned = { warnedAt: Date.now(), dropped: 0 };
  }

  /**
   * IPN (`POST /hooks/payment/sslcommerz_default`, form encoded). Anyone can post here, so an
   * IPN is dropped unless it carries SSLCOMMERZ's signature for our store, and even then the
   * body is used for one thing only: which session to look at. Medusa then completes that
   * session's cart, which calls `authorizePayment`, which asks SSLCOMMERZ. A forged or replayed
   * IPN therefore cannot mark anything paid.
   *
   * A signed IPN is kept (once, however often it is sent; issue 438). One for a payment that has
   * its order, was given back, or that we do not have, ends there: nothing is asked and nothing
   * changes. A payment that was taken but has no order goes on: Medusa then completes its cart.
   */
  async getWebhookActionAndData(
    payload: ProviderWebhookPayload["payload"],
  ): Promise<WebhookActionResult> {
    const fields = (payload.data ?? {}) as Record<string, unknown>;
    const { status, tran_id: ref } = fields;
    const nothing = { action: PaymentActions.NOT_SUPPORTED };
    if (typeof ref !== "string" || !/^[0-9A-Z]{26}$/.test(ref)) return nothing;
    const cfg = await gatewayConfig(this.slug);
    if (!cfg || !ipnIsGenuine(sslConfig(cfg), fields)) {
      this.warnUnsigned(ref);
      return nothing;
    }
    const event = await keepGatewayEvent(
      this.slug,
      ref,
      String(fields.verify_sign),
      signedFields(fields),
      IPN_KEPT,
    );
    if (status !== "VALID") {
      await eventOutcome(event, "ignored");
      return nothing;
    }
    const standing = await paymentStanding(ref);
    if (standing === "unknown") {
      await eventOutcome(event, "unmatched");
      // Signed by SSLCOMMERZ, but the shopper's cart no longer has this payment (it was cancelled,
      // or staff dealt with it): if money was taken, only staff can match it. Told once: an entry
      // they closed stays closed, and a saved payment is on their list itself.
      await this.tellUnlessSaved(ref, signedFields(fields).amount);
      this.logger.warn(
        `[payments] sslcommerz: a signed payment notification for a payment the shop no longer ` +
          `has, reference ${ref}: check the merchant panel`,
      );
      return nothing;
    }
    // The checkout stopped between its order and the payment (issue 2119): finished now.
    if (standing === "ordered" && (await this.finishOrder(ref, signedFields(fields).amount))) {
      await eventOutcome(event, "updated");
      return nothing;
    }
    if (standing === "ordered" || standing === "returned" || standing === "odd") {
      await eventOutcome(event, "unchanged");
      if (standing === "odd") {
        this.logger.warn(
          `[payments] sslcommerz: a signed payment notification for a payment that is settled but ` +
            `has no order, reference ${ref}: check the merchant panel`,
        );
      }
      return nothing;
    }
    const cartId = await orderedSince(sessionIdOf(ref));
    if (cartId) {
      await this.tellSecondPayment(ref, cartId, fields);
      await eventOutcome(event, "unchanged");
      return nothing;
    }
    // Paid on a second try: Medusa completes no cart with a payment that is saved as failed.
    if (standing === "open") {
      const cartId = await cartOfPayment(appContainer, sessionIdOf(ref));
      if (cartId) await reopenInTurn(appContainer, cartId);
    }
    await handOver(event);
    if (standing === "taken") {
      // Medusa does not ask the gateway again for a captured payment: this is its outcome.
      await closeHandedOver(this.slug, ref, "updated");
      this.logger.warn(
        `[payments] sslcommerz: payment ${ref} was taken but has no order: placing it now`,
      );
    }
    return { action: PaymentActions.AUTHORIZED, data: { session_id: sessionIdOf(ref), amount: 0 } };
  }

  /**
   * The shopper has ordered with another cart since this payment was started, so it places no second
   * order: staff ask them (issue 521). Under the cart's lock, which Medusa holds while it places an
   * order: never both.
   */
  private async tellSecondPayment(ref: string, cart_id: string, fields: Record<string, unknown>) {
    const { amount } = signedFields(fields);
    await appContainer.resolve(Modules.LOCKING).execute(
      cart_id,
      async () => {
        const standing = await paymentStanding(ref);
        if (standing === "ordered" || standing === "returned") return;
        await tellRefundNeeded({
          gateway: this.slug,
          ref,
          reference: ref,
          amount: Number(amount) > 0 ? money(Number(amount)) : "?",
          cart_id,
        });
      },
      { timeout: 5 },
    );
  }

  private async tellUnlessSaved(ref: string, amount: unknown) {
    if (await paymentSaved(ref)) return;
    await tellRefundNeeded({
      gateway: this.slug,
      ref,
      reference: ref,
      amount: Number(amount) > 0 ? money(Number(amount)) : "?",
    });
  }

  /**
   * True when the order is finished now. Money for an order that is cancelled or paid in another
   * way goes to staff. Never throws: the job for unfinished orders does it later.
   */
  private async finishOrder(ref: string, amount: unknown) {
    try {
      const sessionId = sessionIdOf(ref);
      const cartId = await cartOfPayment(appContainer, sessionId);
      if (!cartId) return false;
      const result = await finishPaidOrder(appContainer, { cartId, sessionId });
      if (result === "not_for_order") await this.tellUnlessSaved(ref, amount);
      return result === "repaired";
    } catch (err) {
      this.logger.warn(
        `[payments] sslcommerz: the order of payment ${ref} is not finished yet: ${(err as Error).name}`,
      );
      return false;
    }
  }

  /** The check a notification led to: what SSLCOMMERZ said is that notification's outcome. */
  async authorizePayment(input: AuthorizePaymentInput): Promise<AuthorizePaymentOutput> {
    const result = await super.authorizePayment(input);
    await closeHandedOver(
      this.slug,
      String(input.data?.ref),
      result.status === PaymentSessionStatus.CAPTURED
        ? "updated"
        : result.status === PaymentSessionStatus.PENDING
          ? "failed" // not confirmed (yet): the next notification or the shopper's return asks again
          : "unchanged",
    );
    return result;
  }
}

export default SslcommerzPaymentProvider;
