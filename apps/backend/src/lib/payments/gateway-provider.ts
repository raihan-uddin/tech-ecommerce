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
  GatewayNoAnswer,
  money,
  panelReference,
  sameAmount,
  type GatewaySlug,
} from "./gateways";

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
  /** Ours, unique per refund; when looking, the id of the request whose outcome is unknown. */
  request_id: string;
  /** The refunds of this payment the gateway confirmed to us before. */
  known: GatewayRefund[];
  /** Amounts of the refunds of this payment staff recorded and sent from the merchant panel. */
  by_hand: string[];
};

/**
 * Shown to staff in admin, in both languages (the admin has no translation of server errors).
 * `asks`: the gateway can be asked, so refunding the same amount again looks for it.
 */
const refundUnknown = (amount: string, reason: string, asks: boolean) =>
  `The gateway did not confirm it (${reason}), so it is not known whether the refund of ${amount} BDT ` +
  `was sent. It is not recorded, and no other refund of this payment is sent until this is clear. ` +
  `Check the merchant panel first. ` +
  (asks
    ? `If it is there, refund exactly ${amount} BDT again: that looks for it and records it, and sends nothing. If it is not there, send it from the panel. If it still cannot be recorded, `
    : `If it is not there, send it from the panel. Then `) +
  `switch "Send approved refunds through the gateway" off, refund exactly ${amount} BDT to record it, and switch it on again. / ` +
  `গেটওয়ে নিশ্চিত করেনি (${reason}), তাই ${amount} টাকার রিফান্ড পাঠানো হয়েছে কি না জানা যায়নি। এটি রেকর্ড করা হয়নি, ` +
  `আর বিষয়টি পরিষ্কার না হওয়া পর্যন্ত এই পেমেন্টের অন্য কোনো রিফান্ড পাঠানো হবে না। আগে মার্চেন্ট প্যানেল দেখুন। ` +
  (asks
    ? `সেখানে থাকলে ঠিক ${amount} টাকা আবার রিফান্ড করুন: এতে শপ সেটি খুঁজে রেকর্ড করবে, কিছু পাঠাবে না। সেখানে না থাকলে প্যানেল থেকে পাঠান। তারপরও রেকর্ড না হলে `
    : `সেখানে না থাকলে প্যানেল থেকে পাঠান। তারপর `) +
  `"অনুমোদিত রিফান্ড গেটওয়ে দিয়ে পাঠান" বন্ধ করে ঠিক ${amount} টাকা রিফান্ড রেকর্ড করুন, এরপর আবার চালু করুন।`;
const refundNotSent = (reason: string) =>
  `The refund was not sent and is not recorded: ${reason}. Check the merchant panel. Then try ` +
  `again, or send it from the merchant panel and switch "Send approved refunds through the gateway" off. / ` +
  `রিফান্ড পাঠানো হয়নি, রেকর্ডও করা হয়নি (${reason})। মার্চেন্ট প্যানেল দেখুন। এরপর আবার চেষ্টা করুন, ` +
  `অথবা মার্চেন্ট প্যানেল থেকে পাঠিয়ে "অনুমোদিত রিফান্ড গেটওয়ে দিয়ে পাঠান" বন্ধ করুন।`;
const NOT_APPROVED =
  "Refunds need a staff member's approval: nothing was sent or recorded. / " +
  "রিফান্ডের জন্য স্টাফের অনুমোদন লাগে: কিছু পাঠানো বা রেকর্ড করা হয়নি।";
const refundBlocked = (unknown: string) =>
  `An earlier refund of ${unknown} BDT on this payment has an unknown outcome, so no other ` +
  `refund is sent. Check the merchant panel, then refund exactly ${unknown} BDT to settle it. / ` +
  `এই পেমেন্টে আগের ${unknown} টাকার একটি রিফান্ডের ফলাফল অজানা, তাই অন্য কোনো রিফান্ড পাঠানো হচ্ছে না। ` +
  `মার্চেন্ট প্যানেল দেখুন, তারপর বিষয়টি মেটাতে ঠিক ${unknown} টাকা রিফান্ড করুন।`;

const refundUnrecorded = (sent: string) =>
  `The gateway already sent an earlier refund of ${sent} BDT on this payment, but the shop could ` +
  `not record it. Nothing was sent now. First refund exactly ${sent} BDT: that only records it. / ` +
  `গেটওয়ে এই পেমেন্টে আগের ${sent} টাকার একটি রিফান্ড পাঠিয়েছে, কিন্তু শপ তা রেকর্ড করতে পারেনি। এখন কিছু পাঠানো হয়নি। ` +
  `আগে ঠিক ${sent} টাকা রিফান্ড করুন: এতে শুধু রেকর্ড হবে, টাকা যাবে না।`;

/** The gateway was asked and what became of it is not known. */
const isOpen = (g: GatewayRefund | null): g is GatewayRefund =>
  g?.state === "unknown" || g?.state === "sending";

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

  /** `settle` false: only look, as in `check`. */
  private async verify(data: SessionData = {}, settle = true) {
    // The keys are needed; the on/off switch is not: a payment already made is still honoured.
    const cfg = await gatewayConfig(this.slug);
    let verdict: Verdict = { state: "pending" };
    /** Kept with an unpaid session: "not paid" and "nobody could tell us" are different things. */
    let no_answer = true;
    if (!cfg) {
      this.logger.error(`[payments] ${this.slug}: keys are missing, a payment cannot be checked`);
    } else {
      try {
        verdict = await this.check(cfg, data, settle);
        no_answer = false;
      } catch (err) {
        if (!(err instanceof GatewayError)) throw err;
        this.logger.warn(`[payments] ${this.slug}: payment check failed: ${err.message}`);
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
        data: { ...data, ...verdict.data, no_answer },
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
      data: { ...data, no_answer },
    };
  }

  async authorizePayment(input: AuthorizePaymentInput): Promise<AuthorizePaymentOutput> {
    const result = await this.verify(input.data);
    if (result.status === PaymentSessionStatus.ERROR && typeof input.data?.ref === "string") {
      await this.dropDiscounts(input.data.ref);
    }
    return result;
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
   * - no answer: not recorded, marked "outcome unknown", and no other refund of this payment
   *   is sent until that is clear. A refund of the same amount then only asks the gateway
   *   (`findRefund`); it never sends a second one;
   * - sent, but Medusa could not write it down: the next refund of the same amount records it
   *   and sends nothing, and any other amount is refused until then (`recordSent`).
   */
  async refundPayment(input: RefundPaymentInput): Promise<RefundPaymentOutput> {
    const data = input.data ?? {};
    const amount = money(input.amount);
    const ref = String(data.ref);
    const key = String(input.context?.idempotency_key ?? "");
    const ofThisRequest = (r: { id: string; idempotency_key: string | null }) =>
      r.id === key || r.idempotency_key === key;
    const asked = (await refundRows(ref)).find(ofThisRequest);
    if (!takeRefundApproval(asked?.payment_id, amount)) {
      await this.refundNeeded(data, amount);
      throw new MedusaError(MedusaError.Types.NOT_ALLOWED, NOT_APPROVED);
    }
    if (this.refund && (await this.recordSent(ref, asked!.id, amount))) return { data };
    const cfg = this.refund ? await gatewayConfig(this.slug) : null;
    const hook = this.refund?.bind(this);
    if (!hook || !cfg || cfg.values.refund_api !== "on") {
      if (hook) await this.settleByHand(ref, amount);
      this.refundByHand(data, amount);
      return { data };
    }
    return withRefundLock(ref, async () => {
      const refused = (reason: string) =>
        this.audit("payment.refund_failed", ref, { amount, reason });
      const rows = await refundRows(ref);
      const mine = rows.find(ofThisRequest);
      if (!mine) {
        await refused("no refund record");
        throw new MedusaError(
          MedusaError.Types.UNEXPECTED_STATE,
          "The refund was not sent: it has no record to keep the gateway's answer on.",
        );
      }
      const others = rows.filter((r) => r !== mine);
      const byHand = others.filter((r) => !r.gateway && !r.deleted);
      const sent = others.flatMap((r) => (r.gateway?.state === "sent" ? [r.gateway] : []));
      // An attempt whose outcome nobody knows: this one, resumed, or an earlier one.
      const open = [mine, ...others].find((r) => isOpen(r.gateway));
      if (open && !sameAmount(open.amount, amount)) {
        await this.audit("payment.refund_blocked", ref, { amount, unknown: open.amount });
        throw new MedusaError(MedusaError.Types.NOT_ALLOWED, refundBlocked(open.amount));
      }
      const attempt: RefundAttempt = {
        amount,
        request_id: open?.gateway?.request_id ?? refundRequestId(key),
        known: sent,
        by_hand: byHand.map((r) => r.amount),
      };
      const base = { request_id: attempt.request_id };
      // Kept before the gateway is asked to send: if the server stops, the next refund sees it.
      if (!open) await markRefund(mine.id, { ...base, state: "sending" });
      try {
        const result = open
          ? await this.lookUp(cfg, data, attempt)
          : await hook(cfg, data, attempt);
        await markRefund(mine.id, { ...base, ...result, state: "sent" });
        if (open && open.id !== mine.id) {
          await markRefund(open.id, {
            ...open.gateway!,
            state: "settled",
            detail: `recorded as ${mine.id}`,
          });
        }
        this.logger.info(
          `[payments] ${this.slug}: refund of ${amount} BDT sent for reference ${this.reference(data)}`,
        );
        return { data };
      } catch (err) {
        if (!(err instanceof GatewayError)) throw err; // stays "sending": treated as unknown
        // Not found is not "not sent": the earlier request may still be carried out.
        if (err instanceof GatewayNoAnswer || open) {
          // With an earlier attempt open, that row keeps tracking the request.
          await markRefund(
            mine.id,
            open && open.id !== mine.id
              ? { ...base, state: "not_sent", detail: `outcome of ${open.id} still unknown` }
              : { ...base, state: "unknown", detail: err.message },
          );
          this.logger.error(
            `[payments] ${this.slug}: REFUND OUTCOME UNKNOWN for reference ${this.reference(data)} (${amount} BDT): ` +
              `${err.message}. Check the merchant panel before trying again.`,
          );
          await this.audit("payment.refund_unknown", ref, { amount, reason: err.message });
          throw new MedusaError(
            MedusaError.Types.UNEXPECTED_STATE,
            refundUnknown(amount, err.message, !!this.findRefund),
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

  /**
   * True when the gateway sent this very refund before and only our books miss it: its note says
   * `sent`, and Medusa dropped the row. The row `id` of this request takes the note over.
   */
  private recordSent(ref: string, id: string, amount: string): Promise<boolean> {
    return withRefundLock(ref, async () => {
      const rows = await refundRows(ref);
      const missed = rows.filter((r) => r.id !== id && r.deleted && r.gateway?.state === "sent");
      const same = missed.find((r) => sameAmount(r.amount, amount));
      if (!same) {
        if (!missed[0]) return false;
        await this.audit("payment.refund_blocked", ref, { amount, unrecorded: missed[0].amount });
        throw new MedusaError(MedusaError.Types.NOT_ALLOWED, refundUnrecorded(missed[0].amount));
      }
      await markRefund(id, same.gateway!);
      // The dropped row, and an unanswered request it answers, are closed by this.
      for (const r of rows) {
        if (r.id === id || r.gateway?.request_id !== same.gateway!.request_id) continue;
        await markRefund(r.id, { ...r.gateway, state: "settled", detail: `recorded as ${id}` });
      }
      this.logger.info(
        `[payments] ${this.slug}: refund of ${amount} BDT was sent before and is recorded now, nothing sent`,
      );
      await this.audit("payment.refund_recorded", ref, { amount });
      return true;
    });
  }

  /**
   * Staff looked in the merchant panel and record a refund whose outcome was unknown by hand:
   * that attempt is answered for, or it would be counted (and could be sent) a second time.
   */
  private async settleByHand(ref: string, amount: string) {
    await withRefundLock(ref, async () => {
      for (const { id, gateway, amount: asked } of await refundRows(ref)) {
        if (!isOpen(gateway) || !sameAmount(asked, amount)) continue;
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

  private reference(data: SessionData) {
    return panelReference(this.slug, data);
  }

  /** Money the shop holds that no staff member has refunded: told once, in the log and the audit. */
  private async refundNeeded(data: SessionData, amount: string) {
    this.refundByHand(data, amount);
    await this.audit("payment.refund_needed", String(data.ref), {
      amount,
      reference: this.reference(data),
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
