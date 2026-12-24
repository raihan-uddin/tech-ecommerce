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
import { container as appContainer } from "@medusajs/framework";
import { currentAuditActor } from "../audit/actor";
import { recordAudit } from "../audit/record";
import { gatewayConfig, type GatewayConfig } from "./gateway-config";
import {
  markRefund,
  RefundBusy,
  refundRequestId,
  refundRows,
  withRefundLock,
  type GatewayRefund,
} from "./gateway-refunds";
import { GatewayError, GatewayNoAnswer, money, sameAmount, type GatewaySlug } from "./gateways";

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

/** One request to a gateway's refund API. */
export type RefundAttempt = {
  /** "150.00" */
  amount: string;
  /** Ours, unique per refund; on a retry the id of the request whose outcome is unknown. */
  request_id: string;
  /** An earlier request with this id and amount got no answer. */
  retry: boolean;
  /** The refunds of this payment the gateway confirmed to us before. */
  known: GatewayRefund[];
  /** Amounts of the refunds of this payment staff recorded and sent from the merchant panel. */
  by_hand: string[];
};

/** Fields of a refund's record that the copy on the payment leaves out. */
const NOT_SHOWN = new Set(["id", "state", "request_id", "detail"]);

/** Shown to staff in admin, in both languages (the admin has no translation of server errors). */
const refundUnknown = (amount: string) =>
  `The gateway did not answer, so it is not known whether the refund of ${amount} BDT was sent. ` +
  `It is not recorded. Check the merchant panel first. Then refund exactly ${amount} BDT again: ` +
  `the shop asks the gateway what happened before it sends anything. / ` +
  `গেটওয়ে উত্তর দেয়নি, তাই ${amount} টাকার রিফান্ড পাঠানো হয়েছে কি না জানা যায়নি। এটি রেকর্ড করা হয়নি। ` +
  `আগে মার্চেন্ট প্যানেল দেখুন। এরপর ঠিক ${amount} টাকা আবার রিফান্ড করুন: কিছু পাঠানোর আগে শপ গেটওয়ের কাছে জেনে নেবে কী হয়েছিল।`;
const refundNotSent = (reason: string) =>
  `The refund was not sent and is not recorded: ${reason}. Check the merchant panel. Then try ` +
  `again, or send it from the merchant panel and switch "Send refunds through the gateway" off. / ` +
  `রিফান্ড পাঠানো হয়নি, রেকর্ডও করা হয়নি (${reason})। মার্চেন্ট প্যানেল দেখুন। এরপর আবার চেষ্টা করুন, ` +
  `অথবা মার্চেন্ট প্যানেল থেকে পাঠিয়ে "গেটওয়ে দিয়ে রিফান্ড পাঠান" বন্ধ করুন।`;
const refundBlocked = (unknown: string) =>
  `An earlier refund of ${unknown} BDT on this payment has an unknown outcome, so no other ` +
  `refund is sent. Check the merchant panel, then refund exactly ${unknown} BDT to settle it. / ` +
  `এই পেমেন্টে আগের ${unknown} টাকার একটি রিফান্ডের ফলাফল অজানা, তাই অন্য কোনো রিফান্ড পাঠানো হচ্ছে না। ` +
  `মার্চেন্ট প্যানেল দেখুন, তারপর বিষয়টি মেটাতে ঠিক ${unknown} টাকা রিফান্ড করুন।`;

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
   * reference). A gateway without a refund API leaves this out.
   *
   * It must throw `GatewayNoAnswer` whenever the money may have moved without the gateway
   * confirming it, and a plain `GatewayError` only when it is certain nothing was sent. A
   * gateway that can list a payment's refunds is asked before anything is sent: one we do not
   * know is this refund if the amount is the same, and stops it otherwise. With
   * `attempt.retry`, an earlier request with the same `request_id` and amount has an unknown
   * outcome, and not being able to find out about it is `GatewayNoAnswer`.
   */
  protected refund?(
    cfg: GatewayConfig,
    data: SessionData,
    attempt: RefundAttempt,
  ): Promise<SessionData>;

  /**
   * By default a refund is only recorded here and staff send the money from the gateway's
   * merchant panel (owner, 3 Dec 2026). With "Send refunds through the gateway" on in the
   * gateway's keys, the gateway's refund API sends it, one refund of a payment at a time:
   *
   * - sent: recorded, with the gateway's reference on the refund;
   * - refused: not recorded, staff see why;
   * - no answer: not recorded, marked "outcome unknown", and no other refund of this payment
   *   is sent until a refund of the same amount finds out from the gateway what happened.
   *
   * Also reached when Medusa undoes a paid cart whose order could not be created, so every
   * failure, and every refund nobody on staff asked for, is logged and audited.
   */
  async refundPayment(input: RefundPaymentInput): Promise<RefundPaymentOutput> {
    const data = input.data ?? {};
    const amount = money(input.amount);
    const ref = String(data.ref);
    const cfg = this.refund ? await gatewayConfig(this.slug) : null;
    const hook = this.refund?.bind(this);
    if (!hook || !cfg || cfg.values.refund_api !== "on") {
      if (hook) await this.settleByHand(ref, amount);
      this.refundByHand(data, amount);
      if (!currentAuditActor().user_id) await this.audit("payment.refund_needed", ref, { amount });
      return { data };
    }
    const key = String(input.context?.idempotency_key ?? "");
    return withRefundLock(ref, async () => {
      const refused = (reason: string) =>
        this.audit("payment.refund_failed", ref, { amount, reason });
      const rows = await refundRows(ref);
      const mine = rows.find((r) => r.id === key || r.idempotency_key === key);
      if (!mine) {
        await refused("no refund record");
        throw new MedusaError(
          MedusaError.Types.UNEXPECTED_STATE,
          "The refund was not sent: it has no record to keep the gateway's answer on.",
        );
      }
      const others = rows.filter((r) => r !== mine).map((r) => ({ id: r.id, ...r.gateway }));
      const byHand = rows.filter((r) => r !== mine && !r.gateway && !r.deleted);
      const sent = others.filter((g) => g.state === "sent") as (GatewayRefund & { id: string })[];
      // An attempt whose outcome nobody knows: this one, resumed, or an earlier one.
      const open = [{ id: mine.id, ...mine.gateway }, ...others].find(
        (g) => g.state === "unknown" || g.state === "sending",
      ) as (GatewayRefund & { id: string }) | undefined;
      if (open && !sameAmount(open.amount, amount)) {
        await this.audit("payment.refund_blocked", ref, { amount, unknown: open.amount });
        throw new MedusaError(MedusaError.Types.NOT_ALLOWED, refundBlocked(open.amount));
      }
      const attempt: RefundAttempt = {
        amount,
        request_id: open?.request_id ?? refundRequestId(key),
        retry: !!open,
        known: sent,
        by_hand: byHand.map((r) => r.amount),
      };
      const base = { amount, request_id: attempt.request_id };
      await markRefund(mine.id, { ...base, state: "sending" });
      try {
        const result = await hook(cfg, data, attempt);
        await markRefund(mine.id, { ...base, ...result, state: "sent" });
        if (open && open.id !== mine.id) {
          await markRefund(open.id, {
            ...open,
            state: "settled",
            detail: `recorded as ${mine.id}`,
          });
        }
        this.logger.info(
          `[payments] ${this.slug}: refund of ${amount} BDT sent for reference ${ref}`,
        );
        if (!currentAuditActor().user_id) await this.audit("payment.refund_auto", ref, { amount });
        // A copy for the payment's page in admin; the refund rows are what the checks read.
        const list = [...sent, { ...result, amount, id: mine.id }].map((g) => ({
          ...Object.fromEntries(Object.entries(g).filter(([k]) => !NOT_SHOWN.has(k))),
          key: g.id,
        }));
        return { data: { ...data, refunds: list } };
      } catch (err) {
        if (!(err instanceof GatewayError)) throw err; // stays "sending": treated as unknown
        if (err instanceof GatewayNoAnswer) {
          // With an earlier attempt open, that row keeps tracking the request.
          await markRefund(
            mine.id,
            open && open.id !== mine.id
              ? { ...base, state: "not_sent", detail: `outcome of ${open.id} still unknown` }
              : { ...base, state: "unknown", detail: err.message },
          );
          this.logger.error(
            `[payments] ${this.slug}: REFUND OUTCOME UNKNOWN for reference ${ref} (${amount} BDT): ` +
              `${err.message}. Check the merchant panel before trying again.`,
          );
          await this.audit("payment.refund_unknown", ref, { amount, reason: err.message });
          throw new MedusaError(MedusaError.Types.UNEXPECTED_STATE, refundUnknown(amount));
        }
        // The gateway said no. On a retry that also answers for the earlier attempt.
        await markRefund(mine.id, { ...base, state: "not_sent", detail: err.message });
        if (open && open.id !== mine.id) {
          await markRefund(open.id, {
            ...open,
            state: "not_sent",
            detail: `checked by ${mine.id}`,
          });
        }
        this.logger.error(
          `[payments] ${this.slug}: REFUND NOT SENT for reference ${ref} (${amount} BDT): ${err.message}`,
        );
        await refused(err.message);
        throw new MedusaError(MedusaError.Types.UNEXPECTED_STATE, refundNotSent(err.message));
      }
    }).catch(async (err) => {
      if (err instanceof RefundBusy) {
        await this.audit("payment.refund_failed", ref, { amount, reason: err.message });
      }
      throw err;
    });
  }

  /**
   * Staff looked in the merchant panel and record a refund whose outcome was unknown by hand:
   * that attempt is answered for, or it would be counted (and could be sent) a second time.
   */
  private async settleByHand(ref: string, amount: string) {
    await withRefundLock(ref, async () => {
      for (const { id, gateway } of await refundRows(ref)) {
        if (!gateway || !["unknown", "sending"].includes(gateway.state)) continue;
        if (!sameAmount(gateway.amount, amount)) continue;
        await markRefund(id, { ...gateway, state: "settled", detail: "recorded by hand" });
      }
    });
  }

  /** An audit entry that never stops a refund: a failure to write it is only logged. */
  private async audit(action: string, ref: string, after: Record<string, unknown>) {
    try {
      await recordAudit(appContainer, {
        actor: currentAuditActor(),
        action,
        entity_type: "payment",
        entity_id: sessionIdOf(ref),
        after: { gateway: this.slug, reference: ref, ...after },
        source: currentAuditActor().user_id ? "medusa" : "system",
      });
    } catch (err) {
      this.logger.error(
        `[payments] ${this.slug}: audit of ${action} failed: ${(err as Error).message}`,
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
