import type { MedusaContainer } from "@medusajs/framework/types";
import { MedusaError } from "@medusajs/framework/utils";
import { OUTDATED_ID } from "../interrupted";
import { queuedAgain, queueEmail } from "../order-emails";

describe("queueEmail when the email cannot be stored or sent", () => {
  const queue = async (error: Error, stored: object[] = []) => {
    const updateNotifications = jest.fn().mockResolvedValue({});
    const graph = jest.fn().mockResolvedValue({ data: [] });
    const logger = { info: jest.fn(), warn: jest.fn() };
    const services: Record<string, unknown> = {
      notification: {
        listNotifications: jest.fn().mockResolvedValue(stored),
        updateNotifications,
        createNotifications: jest.fn().mockRejectedValue(error),
      },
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
    return {
      info: lines(logger.info),
      warn: lines(logger.warn),
      sides: graph.mock.calls.length,
      updated: updateNotifications.mock.calls.map(([row]) => row as object),
    };
  };

  it("another run queued it at the same moment: says so, and leaves SMS and push to it", async () => {
    const { info, warn, sides } = await queue(
      new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Notification with idempotency_key: order-shipped:ful_1, already exists.",
      ),
    );
    expect(info).toEqual(["[email] order-shipped: another run already has it"]);
    expect(warn).toEqual([]);
    expect(sides).toBe(0);
  });

  it("queued again under its key: marked as being sent first; a warning names the row, not the key", async () => {
    const stored = { id: "noti_1", status: "success", external_id: OUTDATED_ID, created_at: "" };
    const { warn, updated } = await queue(new Error("Failed to send"), [stored]);
    expect(updated).toEqual([
      { id: "noti_1", status: "failure", data: { _attempts: 2, _sending: expect.any(String) } },
    ]);
    expect(warn[0]).toBe("[email] order-shipped noti_1 not sent yet, will retry: Failed to send");
  });

  it("the email service refused it: retried later, and SMS and push go on", async () => {
    const { warn, sides } = await queue(
      new MedusaError(MedusaError.Types.UNEXPECTED_STATE, "Failed to send: already exists"),
    );
    expect(warn[0]).toMatch(/not sent yet, will retry/);
    expect(sides).toBeGreaterThan(0);
  });
});

describe("queuedAgain: an email queued a second time under its key", () => {
  const NOW = new Date("2026-12-24T06:00:00Z");
  const ask = (row: object, ageMin = 60) =>
    queuedAgain(
      { status: "failure", created_at: new Date(NOW.getTime() - ageMin * 60_000), ...row },
      NOW,
    );

  it("sent, or still with the retry job: left alone", () => {
    expect(ask({ status: "success", external_id: "<m@brevo>" })).toBeNull();
    expect(ask({ status: "success", external_id: "skipped" })).toBeNull(); // email switched off
    expect(ask({ status: "pending" })).toBeNull();
    expect(ask({ data: { _attempts: 5 } })).toBeNull();
    const cut = new Date(NOW.getTime() - 60_000).toISOString();
    expect(ask({ data: { _attempts: 6, _sending: cut } })).toBeNull();
  });

  it("was not true at its turn, or given up: sent, as a new try", () => {
    const outdated = { status: "success", external_id: OUTDATED_ID };
    expect(ask(outdated)).toEqual({ _attempts: 2, _sending: null });
    expect(ask({ data: { _attempts: 6 } })).toEqual({ _attempts: 7, _sending: null });
    expect(ask({}, 25 * 60)).toEqual({ _attempts: 2, _sending: null });
  });
});
