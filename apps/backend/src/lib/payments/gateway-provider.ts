import {
  AbstractPaymentProvider,
  MedusaError,
  PaymentSessionStatus,
} from "@medusajs/framework/utils";
import type {
  AuthorizePaymentInput,
  AuthorizePaymentOutput,
  CancelPaymentInput,
  CancelPaymentOutput,
  CapturePaymentInput,
  CapturePaymentOutput,
  DeletePaymentInput,
  DeletePaymentOutput,
  GetPaymentStatusInput,
  GetPaymentStatusOutput,
  InitiatePaymentInput,
  InitiatePaymentOutput,
  Logger,
  RefundPaymentInput,
  RefundPaymentOutput,
  RetrievePaymentInput,
  RetrievePaymentOutput,
  UpdatePaymentInput,
  UpdatePaymentOutput,
} from "@medusajs/framework/types";
import { gatewayConfig, type GatewayConfig } from "./gateway-config";
import { GatewayError, money, type GatewaySlug } from "./gateways";

export type SessionData = Record<string, unknown>;

/** What the gateway itself says about one payment, asked server to server. */
export type Verdict =
  | { state: "paid"; data: SessionData }
  /** Paid, but not the amount or currency of our session: never captured, staff must look. */
  | { state: "mismatch" }
  | { state: "failed" }
  /** Not paid yet, or the gateway could not tell us: the session stays open for another check. */
  | { state: "pending" };

export type StartInput = {
  /** The payment session's own id without its prefix: unique, ours, 26 characters. */
  ref: string;
  /** "5120.00": the session amount Medusa worked out from the cart. */
  amount: string;
  /** From the storefront's checkout form: display values for the gateway page, never trusted. */
  locale: unknown;
  shopper: Record<string, unknown>;
};

/** How long deleting a session waits for the gateway: the shopper is waiting on the cart. */
const DELETE_CHECK_MS = 5_000;

const SESSION_PREFIX = "payses_";
export const sessionRef = (sessionId: string) => sessionId.replace(SESSION_PREFIX, "");
export const sessionIdOf = (ref: string) => SESSION_PREFIX + ref;

/**
 * What every redirect gateway shares (#491). The rules that keep an order honest live here:
 *
 * - A session starts only while the gateway is switched on in admin with every key saved.
 * - The amount is Medusa's session amount (the cart total); nothing from the browser is used.
 * - `authorizePayment` is the only way to "paid", and it always asks the gateway. The shopper's
 *   return, a webhook and a retry all end up here, so repeating any of them changes nothing.
 * - Session data the checks read (`ref`, `amount` and the gateway's own id) is written by
 *   `initiatePayment` only. Medusa lets a shopper add `data.client`; that key is never read.
 * - The money is taken at the gateway (a sale), so a verified payment is reported as captured.
 */
export abstract class GatewayPaymentProvider extends AbstractPaymentProvider {
  protected abstract readonly slug: GatewaySlug;
  protected readonly logger: Logger;

  constructor(container: Record<string, unknown>, options: Record<string, unknown> = {}) {
    super(container, options);
    this.logger = container.logger as Logger;
  }

  /** Opens the payment at the gateway; returns session data with `redirect_url`. */
  protected abstract start(cfg: GatewayConfig, input: StartInput): Promise<SessionData>;
  /**
   * Asks the gateway about the session's payment. Throws GatewayError when it cannot answer.
   * `settle` false = only look: never do anything that could take the shopper's money.
   */
  protected abstract check(
    cfg: GatewayConfig,
    data: SessionData,
    settle: boolean,
  ): Promise<Verdict>;

  async initiatePayment(input: InitiatePaymentInput): Promise<InitiatePaymentOutput> {
    const cfg = await gatewayConfig(this.slug);
    if (!cfg?.enabled) {
      throw new MedusaError(MedusaError.Types.NOT_ALLOWED, "This payment method is not available.");
    }
    const sessionId = input.data?.session_id;
    if (input.currency_code.toLowerCase() !== "bdt" || typeof sessionId !== "string") {
      throw new MedusaError(MedusaError.Types.INVALID_DATA, "This payment cannot be started.");
    }
    const ref = sessionRef(sessionId);
    const amount = money(input.amount);
    const shopper = input.data?.shopper;
    try {
      const data = await this.start(cfg, {
        ref,
        amount,
        locale: input.data?.locale,
        shopper: shopper && typeof shopper === "object" ? (shopper as SessionData) : {},
      });
      // `shopper` went to the gateway only: it is not kept with the session.
      return { id: sessionId, data: { ...data, ref, amount, shopper: null } };
    } catch (err) {
      if (!(err instanceof GatewayError)) throw err;
      this.logger.warn(`[payments] ${this.slug}: could not start a payment: ${err.message}`);
      throw new MedusaError(
        MedusaError.Types.UNEXPECTED_STATE,
        "The payment provider did not answer. Try again or choose another method.",
      );
    }
  }

  private async verify(data: SessionData = {}) {
    // The keys are needed; the on/off switch is not: a payment already made is still honoured.
    const cfg = await gatewayConfig(this.slug);
    let verdict: Verdict = { state: "pending" };
    if (!cfg) {
      this.logger.error(`[payments] ${this.slug}: keys are missing, a payment cannot be checked`);
    } else {
      try {
        verdict = await this.check(cfg, data, true);
      } catch (err) {
        if (!(err instanceof GatewayError)) throw err;
        this.logger.warn(`[payments] ${this.slug}: payment check failed: ${err.message}`);
      }
    }
    if (verdict.state === "paid") {
      // SSLCOMMERZ flags some payments (risk_level 1): the order is placed, staff look first.
      if (String(verdict.data.risk_level) === "1") {
        this.logger.warn(
          `[payments] ${this.slug}: RISKY PAYMENT, check before shipping, reference ${String(data.ref)}`,
        );
      }
      return { status: PaymentSessionStatus.CAPTURED, data: { ...data, ...verdict.data } };
    }
    if (verdict.state === "mismatch") {
      this.logger.error(
        `[payments] ${this.slug}: PAID WITH A DIFFERENT AMOUNT OR CURRENCY, not accepted. Check ` +
          `the merchant panel for reference ${String(data.ref)} (expected ${String(data.amount)} BDT).`,
      );
    }
    return {
      status:
        verdict.state === "pending" ? PaymentSessionStatus.PENDING : PaymentSessionStatus.ERROR,
      data,
    };
  }

  async authorizePayment(input: AuthorizePaymentInput): Promise<AuthorizePaymentOutput> {
    return this.verify(input.data);
  }

  async getPaymentStatus(input: GetPaymentStatusInput): Promise<GetPaymentStatusOutput> {
    return this.verify(input.data);
  }

  async capturePayment(input: CapturePaymentInput): Promise<CapturePaymentOutput> {
    return { data: input.data ?? {} };
  }

  /**
   * Sends a refund through the gateway's own API; returns what to keep about it (the gateway's
   * reference). Throws GatewayError when the gateway refuses or cannot say whether it went
   * through. `key` is Medusa's id for this refund: the same on a retry. A gateway without a
   * refund API leaves this out.
   */
  protected refund?(
    cfg: GatewayConfig,
    data: SessionData,
    refund: { amount: string; key: string },
  ): Promise<SessionData>;

  /**
   * By default a refund is only recorded here and staff send the money from the gateway's
   * merchant panel (owner, 3 Dec 2026). With "Send refunds through the gateway" on in the gateway's keys, the
   * gateway's refund API sends it; if that fails the refund is not recorded and staff see why.
   * Also reached when Medusa undoes a paid cart whose order could not be created, so it is
   * always logged.
   */
  async refundPayment(input: RefundPaymentInput): Promise<RefundPaymentOutput> {
    const data = input.data ?? {};
    const amount = money(input.amount);
    const cfg = this.refund ? await gatewayConfig(this.slug) : null;
    if (!this.refund || cfg?.values.refund_api !== "on") {
      this.refundByHand(data, amount);
      return { data };
    }
    try {
      const key = String(input.context?.idempotency_key ?? "");
      const sent = await this.refund(cfg, data, { amount, key });
      this.logger.info(
        `[payments] ${this.slug}: refund of ${amount} BDT sent for reference ${String(data.ref)}`,
      );
      const earlier = Array.isArray(data.refunds) ? (data.refunds as unknown[]) : [];
      return { data: { ...data, refunds: [...earlier, { ...sent, amount, key }] } };
    } catch (err) {
      if (!(err instanceof GatewayError)) throw err;
      this.logger.error(
        `[payments] ${this.slug}: REFUND NOT SENT for reference ${String(data.ref)} ` +
          `(${amount} BDT): ${err.message}`,
      );
      throw new MedusaError(
        MedusaError.Types.UNEXPECTED_STATE,
        `The refund was not sent and is not recorded: ${err.message}. Try again, or send it ` +
          `from the merchant panel and switch "Send refunds through the gateway" off.`,
      );
    }
  }

  private refundByHand(data: SessionData = {}, amount: string) {
    this.logger.error(
      `[payments] ${this.slug}: REFUND NEEDED BY HAND: send ${amount} BDT from the merchant ` +
        `panel for reference ${String(data.ref)}. Nothing was sent automatically.`,
    );
  }

  /** An unpaid session simply expires at the gateway; a paid one (`paid_amount`) needs staff. */
  async cancelPayment(input: CancelPaymentInput): Promise<CancelPaymentOutput> {
    if (input.data?.paid_amount) this.refundByHand(input.data, String(input.data.paid_amount));
    return { data: input.data ?? {} };
  }
  /**
   * Medusa deletes a session when the shopper picks another method or changes the cart. If they
   * had already paid on the gateway's page (and came back without the payment being confirmed),
   * that money would vanish without a trace, so the gateway is asked once more, briefly and
   * without settling anything. Paid, or no answer: staff are told in the log. Never throws.
   */
  async deletePayment(input: DeletePaymentInput): Promise<DeletePaymentOutput> {
    const data = input.data ?? {};
    if (typeof data.ref === "string" && typeof data.amount === "string") {
      try {
        const cfg = await gatewayConfig(this.slug);
        if (!cfg) throw new GatewayError("keys are missing");
        const verdict = await Promise.race([
          this.check(cfg, data, false),
          new Promise<never>((_, reject) =>
            setTimeout(
              () => reject(new GatewayError("no answer in time")),
              DELETE_CHECK_MS,
            ).unref(),
          ),
        ]);
        if (verdict.state === "paid" || verdict.state === "mismatch") {
          this.refundByHand(
            data,
            verdict.state === "paid" ? String(verdict.data.paid_amount) : "?",
          );
        }
      } catch (err) {
        this.logger.error(
          `[payments] ${this.slug}: session closed without an order, reference ${data.ref}: ` +
            `check the merchant panel (${err instanceof GatewayError ? err.message : "check failed"})`,
        );
      }
    }
    return { data };
  }
  async retrievePayment(input: RetrievePaymentInput): Promise<RetrievePaymentOutput> {
    return { data: input.data ?? {} };
  }
  /** Reached only when a shopper adds `data.client`; the amount cannot change (see above). */
  async updatePayment(input: UpdatePaymentInput): Promise<UpdatePaymentOutput> {
    return { data: input.data ?? {} };
  }
}
