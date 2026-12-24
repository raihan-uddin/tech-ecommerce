import type { MedusaContainer } from "@medusajs/framework/types";
import { BACK_IN_STOCK, PRICE_DROP } from "../../lib/email/templates";
import { retryFailedEmails } from "../retry-failed-emails";

// Notify me off (#1430): failed back-in-stock and price-drop emails are not retried while the
// switch is off (they are retried once it is on again); every other failed email still is.

function setup(demand: object | null) {
  const failed = [BACK_IN_STOCK, PRICE_DROP, "order-placed"].map((template, i) => ({
    to: `${i}@example.test`,
    channel: "email",
    template,
    data: {},
    idempotency_key: `key-${i}`,
  }));
  const createNotifications = jest.fn().mockResolvedValue([]);
  const services: Record<string, unknown> = {
    notification: { listNotifications: jest.fn().mockResolvedValue(failed), createNotifications },
    shop_settings: { getSetting: jest.fn().mockResolvedValue(demand) },
    logger: { info: jest.fn() },
  };
  const container = { resolve: (key: string) => services[key] } as unknown as MedusaContainer;
  const sent = () =>
    createNotifications.mock.calls.map(([n]) => (n as { template: string }).template);
  return { container, sent };
}

describe("retryFailedEmails and the Notify me switch (#1430)", () => {
  it("off: back-in-stock and price-drop emails wait; other emails are retried", async () => {
    const { container, sent } = setup({ notify_me: false, product_requests: true });
    await retryFailedEmails(container);
    expect(sent()).toEqual(["order-placed"]);
  });

  it("on (or never set): every failed email is retried", async () => {
    for (const demand of [{ notify_me: true, product_requests: true }, null]) {
      const { container, sent } = setup(demand);
      await retryFailedEmails(container);
      expect(sent()).toEqual([BACK_IN_STOCK, PRICE_DROP, "order-placed"]);
    }
  });
});

describe("retryFailedEmails in steps", () => {
  it("waits for an email's next step; rows out of tries never block a newer one", async () => {
    const { container, sent } = setup(null);
    const now = new Date("2026-12-24T12:00:00Z");
    const row = (to: string, attempts: number, ageMin: number) => ({
      to,
      channel: "email",
      template: to,
      data: { _attempts: attempts },
      idempotency_key: to,
      created_at: new Date(now.getTime() - ageMin * 60_000),
    });
    const all = [
      ...Array.from({ length: 150 }, () => row("out of tries", 6, 800)),
      row("12 hours", 5, 720),
      row("not yet 12 hours", 5, 719),
      row("10 minutes", 1, 10),
      row("too new", 1, 9),
    ];
    const { listNotifications } = container.resolve("notification") as unknown as {
      listNotifications: jest.Mock;
    };
    listNotifications.mockImplementation((_f, { skip, take }) =>
      Promise.resolve(all.slice(skip, skip + take)),
    );
    await retryFailedEmails(container, now);
    expect(sent()).toEqual(["12 hours", "10 minutes"]);
  });
});
