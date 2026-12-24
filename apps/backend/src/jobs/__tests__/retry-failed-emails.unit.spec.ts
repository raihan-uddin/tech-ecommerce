import type { MedusaContainer } from "@medusajs/framework/types";
import { BACK_IN_STOCK, PRICE_DROP, REVIEW_REQUEST } from "../../lib/email/templates";
import job, { retryFailedEmails } from "../retry-failed-emails";

// Notify me off (#1430): failed back-in-stock and price-drop emails are not retried while the
// switch is off (they are retried once it is on again); every other failed email still is.

function setup(demand: object | null, templates = [BACK_IN_STOCK, PRICE_DROP, "order-placed"]) {
  const failed = templates.map((template, i) => ({
    id: `noti_${i}`,
    status: "failure",
    to: `${i}@example.test`,
    channel: "email",
    template,
    data: {},
    idempotency_key: `key-${i}`,
  }));
  const createNotifications = jest.fn().mockResolvedValue([]);
  const services: Record<string, unknown> = {
    notification: {
      listNotifications: jest.fn().mockResolvedValue(failed),
      retrieveNotification: jest.fn(async (id: string) => failed.find((n) => n.id === id)),
      createNotifications,
      updateNotifications: jest.fn().mockResolvedValue({}),
    },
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
  id: to,
  status: "failure",
  to,
  channel: "email",
  template,
  data: { _attempts: attempts } as Record<string, unknown>,
  idempotency_key: to,
  created_at: new Date(NOW.getTime() - ageMin * 60_000),
});
const many = (count: number, template: string, attempts: number, ageMin: number) =>
  Array.from({ length: count }, (_, i) => row(template, `${template} ${i}`, attempts, ageMin));

/** Failed rows as stored, oldest first; answered page by page like the module. */
function withRows(rows: ReturnType<typeof row>[]) {
  const { container } = setup(null, []);
  const { listNotifications, retrieveNotification, createNotifications, updateNotifications } =
    container.resolve("notification") as unknown as Record<string, jest.Mock>;
  listNotifications!.mockImplementation((_f, { skip, take }) =>
    Promise.resolve(rows.slice(skip, skip + take)),
  );
  retrieveNotification!.mockImplementation(async (id: string) => rows.find((n) => n.id === id));
  const sentTo = () => createNotifications!.mock.calls.map(([n]) => (n as { to: string }).to);
  return {
    container,
    createNotifications: createNotifications!,
    updateNotifications: updateNotifications!,
    sentTo,
  };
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

  it("reads each email again at its turn: sent or erased meanwhile, it is left alone", async () => {
    const rows = ["first", "sent", "erased", "corrected"].map((to) =>
      row("order-placed", to, 1, 20),
    );
    const { container, createNotifications, updateNotifications, sentTo } = withRows(rows);
    const change = (id: string, over: object) => {
      const i = rows.findIndex((n) => n.id === id);
      rows[i] = { ...rows[i]!, ...over };
    };
    createNotifications.mockImplementationOnce(async () => {
      change("sent", { status: "success" });
      change("erased", { to: "erased" });
      change("corrected", { to: "new address" });
    });
    await retryFailedEmails(container, NOW);
    expect(sentTo()).toEqual(["first", "new address"]);
    expect(updateNotifications.mock.calls.map(([n]) => (n as { id: string }).id)).toEqual([
      "first",
      "corrected",
    ]);
    await retryFailedEmails(container, NOW); // erased before the run
    expect(sentTo()).not.toContain("erased");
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

describe("retryFailedEmails: emails cut off while sending", () => {
  const min = (n: number) => new Date(NOW.getTime() - n * 60_000).toISOString();
  const cut = (template: string, to: string, attempts: number, sendingMin: number) => ({
    ...row(template, to, attempts, 200),
    data: { _attempts: attempts, _sending: min(sendingMin) },
  });
  const pending = (template: string, to: string, ageMin: number) => ({
    ...row(template, to, 1, ageMin),
    status: "pending",
    data: {},
  });

  it("first of all, the same try again; not while someone may still be sending", async () => {
    const { container, createNotifications, updateNotifications, sentTo } = withRows([
      row("order-placed", "failed", 1, 20),
      cut("order-placed", "last try", 6, 10),
      cut("order-placed", "busy", 2, 3),
      pending(REVIEW_REQUEST, "never finished", 24),
      pending("order-placed", "just queued", 3),
    ]);
    await retryFailedEmails(container, NOW);
    expect(sentTo()).toEqual(["last try", "never finished", "failed"]);
    // The same number of tries is the same key at Brevo; the first time it was used stays.
    expect(createNotifications.mock.calls[0]![0].data).toEqual({
      _attempts: 6,
      _sending: min(10),
    });
    expect(createNotifications.mock.calls[1]![0].data).toEqual({ _sending: min(24) });
    expect(createNotifications.mock.calls[2]![0].data).toEqual({ _attempts: 2, _sending: null });
    // Each is marked before it is sent, and made "failed" so that Medusa sends it.
    expect(updateNotifications.mock.calls.map(([n]) => n)).toEqual([
      { id: "last try", status: "failure", data: { _attempts: 6, _sending: min(10) } },
      { id: "never finished", status: "failure", data: { _sending: min(24) } },
      {
        id: "failed",
        status: "failure",
        data: { _attempts: 2, _sending: expect.stringMatching(/^2026-12-24T06:00/) },
      },
    ]);
  });

  it("once Brevo forgot the key: an order email or alert goes again, a review request never", async () => {
    const { container, createNotifications, updateNotifications, sentTo } = withRows([
      pending("order-placed", "order", 26),
      pending(PRICE_DROP, "alert", 26),
      cut(REVIEW_REQUEST, "review", 2, 26),
      cut(BACK_IN_STOCK, "next step at 4 hours", 4, 26),
    ]);
    await retryFailedEmails(container, NOW);
    expect(sentTo()).toEqual(["order", "alert"]);
    for (const [call] of createNotifications.mock.calls) {
      expect(call.data).toEqual({ _attempts: 2, _sending: null });
    }
    expect(updateNotifications).toHaveBeenCalledWith({
      id: "review",
      status: "failure",
      data: { _attempts: 6, _sending: null },
    });
  });

  it("asks again just before each send: a slow run does not send a review request Brevo forgot", async () => {
    const { container, createNotifications, sentTo } = withRows([
      cut("order-placed", "slow", 2, 20),
      cut(REVIEW_REQUEST, "review", 2, 24),
    ]);
    let clock = NOW.getTime();
    const spy = jest.spyOn(Date, "now").mockImplementation(() => clock);
    createNotifications.mockImplementation(async () => void (clock += 2 * 60_000));
    await retryFailedEmails(container, NOW);
    spy.mockRestore();
    expect(sentTo()).toEqual(["slow"]);
  });
});

describe("the job's lock", () => {
  const withLock = (execute: jest.Mock) => {
    const { container, sent } = setup(null);
    const info = jest.fn();
    const resolve = (key: string) =>
      key === "locking" ? { execute } : key === "logger" ? { info } : container.resolve(key);
    return { container: { resolve } as unknown as MedusaContainer, sent, info };
  };

  it("another worker has it: nothing is sent; a dead worker's lock ends after a minute", async () => {
    const execute = jest.fn().mockRejectedValue(new Error("Timed-out acquiring lock."));
    const { container, sent, info } = withLock(execute);
    await job(container);
    expect(sent()).toEqual([]);
    expect(info).toHaveBeenCalledWith(expect.stringContaining("retry run skipped"));
    expect(execute).toHaveBeenCalledWith("retry-failed-emails", expect.any(Function), {
      timeout: 1,
      expire: 60,
    });
  });

  it("a lock that is lost while running stops the run", async () => {
    const lost = new Error("Lost the lock");
    const { container, sent } = withLock(
      jest.fn(async (_key, run) => {
        await run(AbortSignal.abort(lost));
        throw lost;
      }),
    );
    await expect(job(container)).rejects.toThrow("Lost the lock");
    expect(sent()).toEqual([]);
  });
});
