import type { MedusaContainer } from "@medusajs/framework/types";
import { BACK_IN_STOCK, PRICE_DROP, REVIEW_REQUEST } from "../../lib/email/templates";
import { retryFailedEmails } from "../retry-failed-emails";

// Notify me off (#1430): failed back-in-stock and price-drop emails are not retried while the
// switch is off (they are retried once it is on again); every other failed email still is.

function setup(demand: object | null, templates = [BACK_IN_STOCK, PRICE_DROP, "order-placed"]) {
  const failed = templates.map((template, i) => ({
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

describe("retryFailedEmails and review requests (issue 559)", () => {
  it("rows that used all their tries never block another email; review requests go last", async () => {
    const { container, sent } = setup(null, []);
    const row = (template: string, i: number, attempts: number) => ({
      to: `${i}@example.test`,
      channel: "email",
      template,
      data: { _attempts: attempts },
      idempotency_key: `${template}-${i}`,
    });
    const all = [
      ...Array.from({ length: 150 }, (_, i) => row(REVIEW_REQUEST, i, 6)),
      row(REVIEW_REQUEST, 900, 1),
      row("order-placed", 901, 5),
    ];
    const { listNotifications } = container.resolve("notification") as unknown as {
      listNotifications: jest.Mock;
    };
    listNotifications.mockImplementation((_f, { skip, take }) =>
      Promise.resolve(all.slice(skip, skip + take)),
    );
    await retryFailedEmails(container, new Date("2026-12-24T06:00:00Z"));
    expect(sent()).toEqual(["order-placed", REVIEW_REQUEST]);
  });

  it("retries a review request only from 09:00 to 21:00 in Dhaka; other emails at any hour", async () => {
    const retried = async (utc: string) => {
      const { container, sent } = setup(null, [REVIEW_REQUEST, "order-placed"]);
      await retryFailedEmails(container, new Date(`2026-12-24T${utc}:00Z`));
      return sent();
    };
    expect(await retried("02:59")).toEqual(["order-placed"]);
    expect(await retried("03:00")).toEqual(["order-placed", REVIEW_REQUEST]);
    expect(await retried("14:59")).toEqual(["order-placed", REVIEW_REQUEST]);
    expect(await retried("15:00")).toEqual(["order-placed"]);
  });
});
