import type { IPaymentModuleService } from "@medusajs/framework/types";
import { cashOutBefore, closeSession, openByHand, type Cash } from "../cash-payment";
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

describe("cashOutBefore: a booking cancelled before its parcel left (issue 1925)", () => {
  const at = (day: number) => `2026-12-0${day}T05:00:00.000Z`;
  const sent = {
    id: "b",
    created_at: at(2),
    shipped_at: at(4),
    metadata: { courier: "Pathao", cod_amount: 5080 },
  };
  const cancelled = {
    id: "a",
    created_at: at(1),
    metadata: {
      cod_amount: 5080,
      courier_booking: {
        courier: "pathao",
        consignment_id: "C1",
        tracking_number: "T1",
        status: "cancelled",
        status_at: at(3),
      },
    },
  };
  /** An order that an edit left without its payment. */
  const out = (...fulfillments: object[]) =>
    cashOutBefore({
      order: { fulfillments },
      provider: COD_PROVIDER,
      open: [],
      openTotal: 0,
      owed: 4000,
    } as unknown as Cash);

  it("does not count the old amount of the parcel that is still in the shop", () => {
    expect(out(sent)).toBe(5080);
    expect(out(cancelled, sent)).toBeNull();
  });
});
