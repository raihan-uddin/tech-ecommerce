import type { MedusaContainer } from "@medusajs/framework/types";
import { MedusaError } from "@medusajs/framework/utils";
import { queueEmail } from "../order-emails";

describe("queueEmail when the email cannot be stored or sent", () => {
  const queue = async (error: Error) => {
    const graph = jest.fn().mockResolvedValue({ data: [] });
    const logger = { info: jest.fn(), warn: jest.fn() };
    const services: Record<string, unknown> = {
      notification: { createNotifications: jest.fn().mockRejectedValue(error) },
      shop_settings: { getSetting: jest.fn().mockResolvedValue(null) },
      query: { graph },
      logger,
    };
    const container = {
      resolve: (key: string) => services[key],
      hasRegistration: (key: string) => key in services,
    } as unknown as MedusaContainer;
    await queueEmail(container, {
      to: "shopper@example.test",
      template: "order-shipped",
      ref: { order_id: "order_1", locale: "en", fulfillment_id: "ful_1" },
      idempotency_key: "order-shipped:ful_1",
      trigger: "test",
    });
    const lines = (fn: jest.Mock) => fn.mock.calls.map(([line]) => String(line));
    return { info: lines(logger.info), warn: lines(logger.warn), sides: graph.mock.calls.length };
  };

  it("another run queued it at the same moment: says so, and leaves SMS and push to it", async () => {
    const { info, warn, sides } = await queue(
      new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Notification with idempotency_key: order-shipped:ful_1, already exists.",
      ),
    );
    expect(info).toEqual(["[email] order-shipped:ful_1: another run already has it"]);
    expect(warn).toEqual([]);
    expect(sides).toBe(0);
  });

  it("the email service refused it: retried later, and SMS and push go on", async () => {
    const { warn, sides } = await queue(
      new MedusaError(MedusaError.Types.UNEXPECTED_STATE, "Failed to send: already exists"),
    );
    expect(warn[0]).toMatch(/not sent yet, will retry/);
    expect(sides).toBeGreaterThan(0);
  });
});
