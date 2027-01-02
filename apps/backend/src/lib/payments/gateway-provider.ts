import { startCheck } from "./payment-checks";
import { tellRefundNeeded } from "./refund-needed";
import { SENT_NOT_RECORDED } from "./section-titles";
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
import { dropKeptDiscounts, keepDiscounts } from "./kept-discount";
import { gatewayConfig, type GatewayConfig } from "./gateway-config";
import {
  approvedWithoutExactAmount,
  hasCapturedPayment,
  markRefund,
  RefundBusy,
  refundRequestId,
  refundRows,
  takeRefundApproval,
  withRefundLock,
  type GatewayRefund,
} from "./gateway-refunds";
import {
  GATEWAY_UNAVAILABLE,
  GatewayError,
  GatewayKeysRefused,
  GatewayNoAnswer,
  GatewayUnclear,
  money,
  panelReference,
  type FailedReason,
  type GatewaySlug,
} from "./gateways";

export type SessionData = Record<string, unknown>;

/** What the gateway itself says about one payment, asked server to server. */
export type Verdict =
  | { state: "paid"; data: SessionData }
  /** Paid, but not the amount or currency of our session: never captured, staff must look. */
  | { state: "mismatch" }
  | { state: "failed"; reason?: FailedReason | undefined }
  /** Not paid yet, or the gateway could not tell us: the session stays open for another check. */
  | { state: "pending" };

/**
 * The answer to `look`. `mismatch`: paid, but another amount or currency. `unclear`: the gateway
 * answered about this one payment with something we cannot read as paid or not paid. `keys`: they are
 * missing or refused, so no payment of this gateway can be asked about.
 */
export type GatewayDetail =
  | { said: "paid"; data: SessionData }
  | { said: "mismatch" | "not_paid" }
  | { said: "unknown"; reason: "no_answer" | "keys" | "unclear" };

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
  /** Ours, unique per refund; when looking, the id of the request whose outcome is unknown. */
  request_id: string;
  /** The refunds of this payment the gateway confirmed to us before. */
  known: GatewayRefund[];
  /** Amounts of the refunds of this payment staff recorded and sent from the merchant panel. */
  by_hand: string[];
};

/** The gateway gave no clear answer. Staff close it in one place: the list on the order queue. */
const refundUnknown = (amount: string, reason: string) =>
  `The gateway did not confirm it (${reason}), so it is not known whether the refund of ${amount} BDT ` +
  `was sent. It is not recorded, and no other refund of this payment is sent until this is clear. ` +
  `Check the merchant panel first. Then answer on the order queue page: it was sent, or it was not sent. Do not send or enter another refund before that. / ` +
  `গেটওয়ে নিশ্চিত করেনি (${reason}), তাই ${amount} টাকার রিফান্ড পাঠানো হয়েছে কি না জানা যায়নি। এটি রেকর্ড করা হয়নি, ` +
  `আর বিষয়টি পরিষ্কার না হওয়া পর্যন্ত এই পেমেন্টের অন্য কোনো রিফান্ড পাঠানো হবে না। আগে মার্চেন্ট প্যানেল দেখুন। ` +
  `তারপর অর্ডার কিউ পেজে উত্তর দিন: পাঠানো হয়েছে, নাকি পাঠানো হয়নি। তার আগে আর কোনো রিফান্ড পাঠাবেন না বা লিখবেন না।`;
const refundNotSent = (reason: string) =>
  `The refund was not sent and is not recorded: ${reason}. Check the merchant panel. Then either try again, or send it by hand: ` +
  `first set “Send approved refunds through …” to Off for this gateway (Settings → Business & legal → Integrations) and save, ` +
  `then send the money from the merchant panel, then press Refund, which then only records it. / ` +
  `রিফান্ড পাঠানো হয়নি, রেকর্ডও করা হয়নি (${reason})। মার্চেন্ট প্যানেল দেখুন। এরপর আবার চেষ্টা করুন, অথবা নিজে পাঠান: ` +
  `আগে Settings → Business & legal → ইন্টিগ্রেশন ট্যাবে এই গেটওয়ের “অনুমোদিত রিফান্ড … পাঠান” বন্ধ করে সেভ করুন, ` +
  `তারপর মার্চেন্ট প্যানেল থেকে টাকা পাঠান, তারপর Refund চাপুন: তখন শুধু রেকর্ড হবে।`;
const NOT_APPROVED =
  "Refunds need a staff member's approval: nothing was sent or recorded. / " +
  "রিফান্ডের জন্য স্টাফের অনুমোদন লাগে: কিছু পাঠানো বা রেকর্ড করা হয়নি।";
const NOT_EXACT =
  "Enter the exact amount to refund, in taka and whole paisa (for example 100.50). Nothing was sent or recorded. / " +
  "রিফান্ডের সঠিক অঙ্ক লিখুন, দশমিকের পরে সর্বোচ্চ দুই ঘর (যেমন 100.50)। কিছু পাঠানো বা রেকর্ড করা হয়নি।";
const refundBlocked = (unknown: string) =>
  `It is not known whether an earlier refund of ${unknown} BDT on this payment was sent, so nothing was sent or recorded now. ` +
  `Check the merchant panel, then answer on the order queue page: it was sent, or it was not sent. / ` +
  `এই পেমেন্টের আগের ${unknown} টাকার একটি রিফান্ড পাঠানো হয়েছে কি না জানা যায়নি, তাই এখন কিছু পাঠানো বা রেকর্ড করা হয়নি। ` +
  `মার্চেন্ট প্যানেল দেখুন, তারপর অর্ডার কিউ পেজে উত্তর দিন: পাঠানো হয়েছে, নাকি পাঠানো হয়নি।`;

const refundUnrecorded = (sent: string) =>
  `The gateway already sent an earlier refund of ${sent} BDT on this payment, but the shop could not record it. ` +
  `Nothing was sent or recorded now. Do not send that refund again: record it on the order queue page under “${SENT_NOT_RECORDED.en}”. / ` +
  `গেটওয়ে এই পেমেন্টের ${sent} টাকার একটি রিফান্ড আগেই পাঠিয়েছে, কিন্তু শপ তা রেকর্ড করতে পারেনি। ` +
  `এখন কিছু পাঠানো বা রেকর্ড করা হয়নি। সেই রিফান্ড আবার পাঠাবেন না: অর্ডার কিউ পেজে “${SENT_NOT_RECORDED.bn}” অংশে সেটি রেকর্ড করুন।`;

/** The gateway was asked and what became of it is not known. */
const isOpen = (g: GatewayRefund | null): g is GatewayRefund =>
  g?.state === "unknown" || g?.state === "sending";

/**
 * The page of a shopper who waits asks every few seconds, so one slow payment would fill the log
 * with the same line (issue 2270). The same line is written at most once a minute per process.
 */
const REPEAT_MS = 60_000;
const written = new Map<string, number>();
function warnOnce(logger: Logger, line: string, now = Date.now()) {
  for (const [old, at] of written) if (now - at >= REPEAT_MS) written.delete(old);
  if (written.has(line)) return;
  written.set(line, now);
  logger.warn(line);
}
/** Test helper: forget the lines written. */
export const resetWrittenLines = () => written.clear();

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
  /**
   * The shopper pays on the gateway's own page and the gateway sends no notification: a payment
   * still open when its cart moves on can be paid later without the shop hearing of it.
   */
  protected readonly paidUnheard: boolean = false;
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
      throw new MedusaError(MedusaError.Types.NOT_ALLOWED, GATEWAY_UNAVAILABLE);
    }
    const sessionId = input.data?.session_id;
    if (input.currency_code.toLowerCase() !== "bdt" || typeof sessionId !== "string") {
      throw new MedusaError(MedusaError.Types.INVALID_DATA, "This payment cannot be started.");
    }
    const ref = sessionRef(sessionId);
    const amount = money(input.amount);
    const shopper = input.data?.shopper;
    // Before the gateway is asked: from here on the shopper may pay this amount.
    await keepDiscounts(appContainer, sessionId);
    try {
      const data = await this.start(cfg, {
        ref,
        amount,
        locale: input.data?.locale,
        shopper: shopper && typeof shopper === "object" ? (shopper as SessionData) : {},
      });
      await this.writeDown(cfg, ref, amount, data);
      // `shopper` went to the gateway only: it is not kept with the session.
      return { id: sessionId, data: { ...data, ref, amount, shopper: null } };
    } catch (err) {
      await this.dropDiscounts(ref);
      if (!(err instanceof GatewayError)) throw err;
      this.logger.warn(`[payments] ${this.slug}: could not start a payment: ${err.message}`);
      throw new MedusaError(
        MedusaError.Types.UNEXPECTED_STATE,
        "The payment provider did not answer. Try again or choose another method.",
      );
    }
  }

  /**
   * Before the shopper gets the gateway's page: from then on they can pay, whatever becomes of the
   * session (issue 521). Not written: no page, so nothing can have been paid.
   */
  private async writeDown(cfg: GatewayConfig, ref: string, amount: string, data: SessionData) {
    try {
      await startCheck({ gateway: this.slug, mode: cfg.mode, reference: ref, amount, data });
    } catch (err) {
      throw new GatewayError(`the payment could not be written down (${(err as Error).name})`);
    }
  }

  /** `settle` false: only look, as in `check`. */
  private async verify(data: SessionData = {}, settle = true) {
    // The keys are needed; the on/off switch is not: a payment already made is still honoured.
    const cfg = await gatewayConfig(this.slug);
    let verdict: Verdict = { state: "pending" };
    /** Kept with an unpaid session: "not paid" and "nobody could tell us" are different things. */
    let no_answer = true;
    let keep: SessionData = {};
    if (!cfg) {
      this.logger.error(`[payments] ${this.slug}: keys are missing, a payment cannot be checked`);
    } else {
      try {
        verdict = await this.check(cfg, data, settle);
        no_answer = false;
      } catch (err) {
        if (!(err instanceof GatewayError)) throw err;
        warnOnce(
          this.logger,
          `[payments] ${this.slug}: payment check failed: ${err.message}, reference ${this.reference(data)}`,
        );
        keep = err.keep ?? {};
      }
    }
    if (verdict.state === "paid") {
      // SSLCOMMERZ flags some payments (risk_level 1): the order is placed, staff look first.
      if (String(verdict.data.risk_level) === "1") {
        this.logger.warn(
          `[payments] ${this.slug}: RISKY PAYMENT, check before shipping, reference ${this.reference(data)}`,
        );
      }
      return {
        status: PaymentSessionStatus.CAPTURED,
        data: { ...data, ...verdict.data, no_answer, mismatch: false },
      };
    }
    if (verdict.state === "mismatch") {
      this.logger.error(
        `[payments] ${this.slug}: PAID WITH A DIFFERENT AMOUNT OR CURRENCY, not accepted. Check ` +
          `the merchant panel for reference ${this.reference(data)} (expected ${String(data.amount)} BDT).`,
      );
    }
    return {
      status:
        verdict.state === "pending" ? PaymentSessionStatus.PENDING : PaymentSessionStatus.ERROR,
      data: {
        ...data,
        ...keep,
        no_answer,
        mismatch: verdict.state === "mismatch",
        // Checkout tells the shopper which one it was (issue 2267).
        failed_reason: (verdict.state === "failed" && verdict.reason) || null,
      },
    };
  }

  /**
   * What the gateway says about a payment, also one whose session is gone: only a question, and
   * nothing is logged or saved (issue 521).
   */
  async look(data: SessionData): Promise<GatewayDetail> {
    const cfg = await gatewayConfig(this.slug);
    if (!cfg) return { said: "unknown", reason: "keys" };
    try {
      const verdict = await this.check(cfg, { ...data }, false);
      if (verdict.state === "paid") return { said: "paid", data: verdict.data };
      return { said: verdict.state === "mismatch" ? "mismatch" : "not_paid" };
    } catch (err) {
      if (err instanceof GatewayUnclear) return { said: "unknown", reason: "unclear" };
      if (err instanceof GatewayKeysRefused) return { said: "unknown", reason: "keys" };
      if (err instanceof GatewayError) return { said: "unknown", reason: "no_answer" };
      throw err;
    }
  }

  async authorizePayment(input: AuthorizePaymentInput): Promise<AuthorizePaymentOutput> {
    return this.verify(input.data);
  }

  /** Only a question (cart-owner.ts asks it for an order that cannot be placed). */
  async getPaymentStatus(input: GetPaymentStatusInput): Promise<GetPaymentStatusOutput> {
    return this.verify(input.data, false);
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
   * know is this refund if the amount is the same, and stops it otherwise.
   */
  protected refund?(
    cfg: GatewayConfig,
    data: SessionData,
    attempt: RefundAttempt,
  ): Promise<SessionData>;
  /**
   * Asks the gateway about a refund request whose outcome is unknown, and never sends anything:
   * what `refund` would have returned when it was carried out, or a `GatewayError` in every other
   * case. A gateway that cannot be asked leaves this out; then only staff can settle it.
   */
  protected findRefund?(
    cfg: GatewayConfig,
    data: SessionData,
    attempt: RefundAttempt,
  ): Promise<SessionData>;

  /**
   * Only for a refund a staff member approved (`takeRefundApproval`). Anything else that ends up
   * here is Medusa undoing something by itself: nothing is sent, staff are told once (log and
   * audit), and the refusal makes Medusa drop its refund, so the payment still shows the money.
   *
   * By default an approved refund is only recorded and staff send the money from the gateway's
   * merchant panel (owner, 3 Dec 2026). With `refund_api` on in the gateway's keys, the
   * gateway's refund API sends it, one refund of a payment at a time:
   *
   * - sent: recorded, with the gateway's reference on the refund;
   * - refused: not recorded, staff see why;
   * - no answer: not recorded, marked "outcome unknown". Every other refund of this payment, of
   *   any amount and also by hand, is refused until staff answer on the order queue page whether
   *   it was sent (`answerUnclearRefund`). Only the same request, resumed, asks the gateway
   *   (`findRefund`); it never sends a second one;
   * - sent, but Medusa could not write it down: every other refund is refused in the same way
   *   until staff record that one on the order queue page.
   */
  async refundPayment(input: RefundPaymentInput): Promise<RefundPaymentOutput> {
    const data = input.data ?? {};
    const amount = money(input.amount);
    const ref = String(data.ref);
    const key = String(input.context?.idempotency_key ?? "");
    const ofThisRequest = (r: { id: string; idempotency_key: string | null }) =>
      r.id === key || r.idempotency_key === key;
    const asked = (await refundRows(ref)).find(ofThisRequest);
    if (approvedWithoutExactAmount(asked?.payment_id)) {
      throw new MedusaError(MedusaError.Types.INVALID_DATA, NOT_EXACT);
    }
    if (!takeRefundApproval(asked?.payment_id, amount)) {
      await this.refundNeeded(data, amount);
      throw new MedusaError(MedusaError.Types.NOT_ALLOWED, NOT_APPROVED);
    }
    const hook = this.refund?.bind(this);
    if (!hook) {
      this.refundByHand(data, amount);
      return { data };
    }
    return withRefundLock(this.slug, ref, async () => {
      // Read here: the keys cannot be removed or swapped before this refund has its outcome.
      const cfg = await gatewayConfig(this.slug);
      const byApi = cfg?.values.refund_api === "on";
      const rows = await refundRows(ref);
      const mine = rows.find(ofThisRequest);
      const others = rows.filter((r) => r !== mine);
      // A colleague may still be looking for it in the merchant panel: nothing else until then.
      const unclear = (byApi ? others : rows).find((r) => isOpen(r.gateway));
      if (unclear) {
        await this.audit("payment.refund_blocked", ref, { amount, unknown: unclear.amount });
        throw new MedusaError(MedusaError.Types.NOT_ALLOWED, refundBlocked(unclear.amount));
      }
      const unrecorded = others.find((r) => r.deleted && r.gateway?.state === "sent");
      if (unrecorded) {
        await this.audit("payment.refund_blocked", ref, { amount, unrecorded: unrecorded.amount });
        throw new MedusaError(MedusaError.Types.NOT_ALLOWED, refundUnrecorded(unrecorded.amount));
      }
      // This very request, resumed after the gateway said yes.
      if (mine?.gateway?.state === "sent") return { data };
      if (!byApi) {
        this.refundByHand(data, amount);
        return { data };
      }
      const refused = (reason: string) =>
        this.audit("payment.refund_failed", ref, { amount, reason });
      if (!mine) {
        await refused("no refund record");
        throw new MedusaError(
          MedusaError.Types.UNEXPECTED_STATE,
          "The refund was not sent: it has no record to keep the gateway's answer on.",
        );
      }
      const byHand = others.filter((r) => !r.gateway && !r.deleted);
      const sent = others.flatMap((r) => (r.gateway?.state === "sent" ? [r.gateway] : []));
      // This very request, resumed: its outcome is not known.
      const resumed = isOpen(mine.gateway);
      const attempt: RefundAttempt = {
        amount,
        request_id: mine.gateway?.request_id ?? refundRequestId(key),
        known: sent,
        by_hand: byHand.map((r) => r.amount),
      };
      const base = { request_id: attempt.request_id };
      // Kept before the gateway is asked to send: if the server stops, the next refund sees it.
      if (!resumed) await markRefund(mine.id, { ...base, state: "sending" });
      try {
        const result = resumed
          ? await this.lookUp(cfg, data, attempt)
          : await hook(cfg, data, attempt);
        await markRefund(mine.id, { ...base, ...result, state: "sent" });
        this.logger.info(
          `[payments] ${this.slug}: refund of ${amount} BDT sent for reference ${this.reference(data)}`,
        );
        return { data };
      } catch (err) {
        if (!(err instanceof GatewayError)) throw err; // stays "sending": treated as unknown
        // Not found is not "not sent": the earlier request may still be carried out.
        if (err instanceof GatewayNoAnswer || resumed) {
          await markRefund(mine.id, { ...base, state: "unknown", detail: err.message });
          this.logger.error(
            `[payments] ${this.slug}: REFUND OUTCOME UNKNOWN for reference ${this.reference(data)} (${amount} BDT): ` +
              `${err.message}. Check the merchant panel before trying again.`,
          );
          await this.audit("payment.refund_unknown", ref, { amount, reason: err.message });
          throw new MedusaError(
            MedusaError.Types.UNEXPECTED_STATE,
            refundUnknown(amount, err.message),
          );
        }
        // The gateway said no.
        await markRefund(mine.id, { ...base, state: "not_sent", detail: err.message });
        this.logger.error(
          `[payments] ${this.slug}: REFUND NOT SENT for reference ${this.reference(data)} (${amount} BDT): ${err.message}`,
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

  private async lookUp(cfg: GatewayConfig, data: SessionData, attempt: RefundAttempt) {
    if (!this.findRefund) throw new GatewayNoAnswer("the gateway cannot be asked about it");
    return this.findRefund(cfg, data, attempt);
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

  private reference(data: SessionData) {
    return panelReference(this.slug, data);
  }

  /** Money the shop holds that no staff member has refunded: told once (`tellRefundNeeded`). */
  private refundNeeded(data: SessionData, amount: string) {
    return tellRefundNeeded({
      gateway: this.slug,
      ref: String(data.ref),
      reference: this.reference(data),
      amount,
    });
  }

  private refundByHand(data: SessionData = {}, amount: string) {
    this.logger.error(
      `[payments] ${this.slug}: REFUND NEEDED BY HAND: send ${amount} BDT from the merchant ` +
        `panel for reference ${this.reference(data)}. Nothing was sent automatically.`,
    );
  }

  /**
   * An unpaid session simply expires at the gateway. For a paid one (`paid_amount`) Medusa calls
   * `refundPayment` next, which tells staff, unless the payment itself could not be saved: then
   * this is the only place that can.
   */
  async cancelPayment(input: CancelPaymentInput): Promise<CancelPaymentOutput> {
    const data = input.data ?? {};
    if (data.paid_amount) {
      try {
        if (!(await hasCapturedPayment(String(data.ref)))) {
          await this.refundNeeded(data, String(data.paid_amount));
        }
      } catch {
        this.logger.error(
          `[payments] ${this.slug}: a paid session was cancelled, reference ${this.reference(data)}: ` +
            `check the merchant panel (check failed)`,
        );
      }
    }
    return { data };
  }
  /**
   * Medusa deletes a session when the shopper picks another method or changes the cart. If they
   * had already paid on the gateway's page (and came back without the payment being confirmed),
   * that money would vanish without a trace, so the gateway is asked once more, briefly and
   * without settling anything. Paid, or no answer: staff are told in the log. A session whose
   * payment was captured is left to `refundPayment` (see `cancelPayment`). Never throws.
   */
  async deletePayment(input: DeletePaymentInput): Promise<DeletePaymentOutput> {
    const data = input.data ?? {};
    if (typeof data.ref === "string" && typeof data.amount === "string") {
      try {
        if (await hasCapturedPayment(data.ref)) return { data };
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
          await this.refundNeeded(
            data,
            verdict.state === "paid" ? String(verdict.data.paid_amount) : "?",
          );
        } else if (verdict.state === "pending" && this.paidUnheard) {
          this.logger.warn(
            `[payments] ${this.slug}: PAYMENT PAGE LEFT OPEN for reference ${this.reference(data)} ` +
              `(${data.amount} BDT): the cart changed while it could still be paid. Check the merchant panel later`,
          );
        }
      } catch (err) {
        this.logger.error(
          `[payments] ${this.slug}: session closed without an order, reference ${this.reference(data)}: ` +
            `check the merchant panel (${err instanceof GatewayError ? err.message : "check failed"})`,
        );
      }
      await this.dropDiscounts(data.ref);
    }
    return { data };
  }

  /** The coupon of a payment that is over. Never throws: `repairKeptDiscounts` does it later. */
  private async dropDiscounts(ref: string) {
    try {
      await dropKeptDiscounts(appContainer, sessionIdOf(ref));
    } catch (err) {
      this.logger.warn(`[payments] ${this.slug}: coupon not freed yet: ${(err as Error).message}`);
    }
  }
  async retrievePayment(input: RetrievePaymentInput): Promise<RetrievePaymentOutput> {
    return { data: input.data ?? {} };
  }
  /** Reached only when a shopper adds `data.client`; the amount cannot change (see above). */
  async updatePayment(input: UpdatePaymentInput): Promise<UpdatePaymentOutput> {
    return { data: input.data ?? {} };
  }
}
