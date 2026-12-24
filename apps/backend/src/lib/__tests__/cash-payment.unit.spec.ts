import type { IPaymentModuleService } from "@medusajs/framework/types";
import { closeSession, openByHand } from "../cash-payment";
import { COD_PROVIDER, SHOWROOM_PROVIDER } from "../seed-store";

const taka = { amount: 5080, currency_code: "bdt" };

describe("a payment opened or closed by hand (issue 1845)", () => {
  const payments = {
    createPaymentSession: jest.fn(async () => ({ id: "payses_1" })),
    authorizePaymentSession: jest.fn(),
    updatePaymentSession: jest.fn(),
  };
  const module = payments as unknown as IPaymentModuleService;
  const open = (provider_id: string, earlier?: { id: string }) =>
    openByHand(module, "pay_col_1", { ...taka, provider_id, metadata: {} }, earlier);
  const close = (provider_id: string) =>
    closeSession(module, { ...taka, provider_id, payment_session_id: "payses_0" });
  beforeEach(() => jest.clearAllMocks());

  it("never asks a gateway, whoever calls it", async () => {
    for (const provider of ["pp_bkash_bkash", "pp_sslcommerz_sslcommerz", ""]) {
      await expect(open(provider)).rejects.toThrow("not paid by hand");
      await expect(open(provider, { id: "payses_1" })).rejects.toThrow("not paid by hand");
      await expect(close(provider)).rejects.toThrow("not paid by hand");
    }
    for (const call of Object.values(payments)) expect(call).not.toHaveBeenCalled();
  });

  it("cash on delivery and showroom: opens the amount it is given, once", async () => {
    for (const provider_id of [COD_PROVIDER, SHOWROOM_PROVIDER]) {
      jest.clearAllMocks();
      await open(provider_id);
      expect(payments.createPaymentSession).toHaveBeenCalledWith(
        "pay_col_1",
        expect.objectContaining({ ...taka, provider_id }),
      );
      await open(provider_id, { id: "payses_1" });
      expect(payments.createPaymentSession).toHaveBeenCalledTimes(1);
      expect(payments.authorizePaymentSession).toHaveBeenCalledTimes(2);
      await close(provider_id);
      expect(payments.updatePaymentSession).toHaveBeenCalledTimes(1);
    }
  });
});
