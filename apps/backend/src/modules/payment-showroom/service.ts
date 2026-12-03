import crypto from "node:crypto";
import {
  AbstractPaymentProvider,
  PaymentActions,
  PaymentSessionStatus,
} from "@medusajs/framework/utils";
import type {
  AuthorizePaymentOutput,
  CancelPaymentOutput,
  CapturePaymentOutput,
  DeletePaymentOutput,
  GetPaymentStatusOutput,
  InitiatePaymentOutput,
  RefundPaymentOutput,
  RetrievePaymentOutput,
  UpdatePaymentOutput,
  WebhookActionResult,
} from "@medusajs/framework/types";

/**
 * "Pay at showroom" (#625): a manual provider like Medusa's COD (`pp_system_default`), with
 * its own id so the storefront can offer it for store pickup only. Registered as
 * `pp_showroom_default`. The order waits for payment until staff capture it at the counter.
 */
class ShowroomPaymentProvider extends AbstractPaymentProvider {
  static identifier = "showroom";

  constructor(container: Record<string, unknown>, options: Record<string, unknown> = {}) {
    super(container, options);
  }

  async initiatePayment(): Promise<InitiatePaymentOutput> {
    return { id: crypto.randomUUID(), data: {} };
  }
  async authorizePayment(): Promise<AuthorizePaymentOutput> {
    return { data: {}, status: PaymentSessionStatus.AUTHORIZED };
  }
  async getPaymentStatus(): Promise<GetPaymentStatusOutput> {
    return { status: PaymentSessionStatus.AUTHORIZED };
  }
  async capturePayment(): Promise<CapturePaymentOutput> {
    return { data: {} };
  }
  async cancelPayment(): Promise<CancelPaymentOutput> {
    return { data: {} };
  }
  async refundPayment(): Promise<RefundPaymentOutput> {
    return { data: {} };
  }
  async retrievePayment(): Promise<RetrievePaymentOutput> {
    return { data: {} };
  }
  async updatePayment(): Promise<UpdatePaymentOutput> {
    return { data: {} };
  }
  async deletePayment(): Promise<DeletePaymentOutput> {
    return { data: {} };
  }
  async getWebhookActionAndData(): Promise<WebhookActionResult> {
    return { action: PaymentActions.NOT_SUPPORTED };
  }
}

export default ShowroomPaymentProvider;
