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
      expect(sent()).toEqual(["order-placed", BACK_IN_STOCK, PRICE_DROP]);
    }
  });
});

const NOW = new Date("2026-12-24T06:00:00Z"); // 12:00 in Dhaka
const row = (template: string, to: string, attempts: number, ageMin: number) => ({
  to,
  channel: "email",
  template,
  data: { _attempts: attempts },
  idempotency_key: to,
  created_at: new Date(NOW.getTime() - ageMin * 60_000),
});
const many = (count: number, template: string, attempts: number, ageMin: number) =>
  Array.from({ length: count }, (_, i) => row(template, `${template} ${i}`, attempts, ageMin));

/** Failed rows as stored, oldest first; answered page by page like the module. */
function withRows(rows: ReturnType<typeof row>[]) {
  const { container } = setup(null, []);
  const { listNotifications, createNotifications } = container.resolve(
    "notification",
  ) as unknown as { listNotifications: jest.Mock; createNotifications: jest.Mock };
  listNotifications.mockImplementation((_f, { skip, take }) =>
    Promise.resolve(rows.slice(skip, skip + take)),
  );
  const sentTo = () => createNotifications.mock.calls.map(([n]) => (n as { to: string }).to);
  return { container, createNotifications, sentTo };
}

describe("retryFailedEmails: steps and turns", () => {
  it("waits for an email's next step; rows out of tries never block a newer one", async () => {
    const { container, sentTo } = withRows([
      ...many(150, REVIEW_REQUEST, 6, 800),
      row("order-placed", "12 hours", 5, 720),
      row("order-placed", "not yet 12 hours", 5, 719),
      row("order-placed", "10 minutes", 1, 10),
      row("order-placed", "too new", 1, 9),
    ]);
    await retryFailedEmails(container, NOW);
    expect(sentTo()).toEqual(["12 hours", "10 minutes"]);
  });

  it("order emails go before older alerts, and alerts before review requests", async () => {
    const { container, sentTo } = withRows([
      row(REVIEW_REQUEST, "review", 1, 90),
      ...many(60, BACK_IN_STOCK, 1, 80),
      ...many(60, PRICE_DROP, 1, 70),
      row("order-placed", "older order", 1, 20),
      row("order-canceled", "newer order", 1, 10),
    ]);
    await retryFailedEmails(container, NOW);
    expect(sentTo()).toHaveLength(100);
    expect(sentTo().slice(0, 3)).toEqual(["older order", "newer order", `${BACK_IN_STOCK} 0`]);
    expect(sentTo()).not.toContain("review");

    const few = withRows([
      row(REVIEW_REQUEST, "review", 1, 90),
      row(PRICE_DROP, "alert", 1, 80),
      row("order-placed", "order", 1, 20),
    ]);
    await retryFailedEmails(few.container, NOW);
    expect(few.sentTo()).toEqual(["order", "alert", "review"]);
  });

  it("leaves a template it does not know alone", async () => {
    const { container, sentTo } = withRows([row("some-link-email", "unknown", 1, 60)]);
    await retryFailedEmails(container, NOW);
    expect(sentTo()).toEqual([]);
  });

  it("stops after 8 minutes when Brevo hangs; the rest is for the next run", async () => {
    const { container, createNotifications, sentTo } = withRows(many(100, "order-placed", 1, 60));
    let clock = NOW.getTime();
    const spy = jest.spyOn(Date, "now").mockImplementation(() => clock);
    createNotifications.mockImplementation(async () => void (clock += 15_000));
    await retryFailedEmails(container, NOW);
    spy.mockRestore();
    expect(sentTo()).toHaveLength(32);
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
