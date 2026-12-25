import { queueEmail } from "../order-emails";
import orderCanceledEmail from "../../../subscribers/order-canceled-email";

jest.mock("../order-emails", () => ({
  buildOrderEmailData: jest.fn(async () => ({ locale: "bn", order: { email: "a@example.com" } })),
  queueEmail: jest.fn(),
}));

/** Runs the subscriber; `read` is what the check of the order's status gets. */
const run = (read: () => Promise<unknown>) =>
  orderCanceledEmail({
    event: { name: "order.canceled", data: { id: "order_1" } },
    container: { resolve: () => ({ graph: read }) },
  } as never);

describe("order.canceled email", () => {
  beforeEach(() => jest.mocked(queueEmail).mockClear());

  it("is queued while the order is cancelled, not when it is open again", async () => {
    await run(async () => ({ data: [{ status: "canceled" }] }));
    expect(queueEmail).toHaveBeenCalledTimes(1);
    await run(async () => ({ data: [{ status: "pending" }] }));
    expect(queueEmail).toHaveBeenCalledTimes(1);
  });

  it("is queued when the status cannot be read: it is asked again before every try", async () => {
    await run(() => Promise.reject(new Error("database is away")));
    expect(queueEmail).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        template: "order-canceled",
        idempotency_key: "order-canceled:order_1",
        ref: { order_id: "order_1", locale: "bn" },
      }),
    );
  });
});
