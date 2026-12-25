import orderEditedEmail from "../../../subscribers/order-edited-email";
import { orderEdit } from "../order-edit";
import { buildOrderEmailData, queueEmail } from "../order-emails";

jest.mock("../order-emails", () => ({ buildOrderEmailData: jest.fn(), queueEmail: jest.fn() }));
jest.mock("../order-edit", () => ({ orderEdit: jest.fn() }));
jest.mock("../../order-metadata", () => ({ withOrderMetadataLock: async () => {} }));

const container = {
  resolve: () => ({ listOrderChangeActions: async () => [{ id: "a1", version: 2 }] }),
};
const data = { order_id: "order_1", actions: [{ id: "a1" }] };

/** The addresses the "order changed" email is queued for. */
async function queuedFor(order: object | null, edit: object = { changes: [{}] }) {
  jest.mocked(queueEmail).mockClear();
  jest.mocked(orderEdit).mockResolvedValue({ changes: [], total_changed: false, ...edit } as never);
  jest.mocked(buildOrderEmailData).mockResolvedValue(order && ({ locale: "en", order } as never));
  await orderEditedEmail({ event: { name: "event", data }, container } as never);
  return jest.mocked(queueEmail).mock.calls.map(([, e]) => e.to);
}

describe("order changed email (issue 2089)", () => {
  const order = { email: "shopper@example.test" };

  it("goes to the customer when a product or the total changed", async () => {
    expect(await queuedFor(order)).toEqual([order.email]);
    expect(await queuedFor(order, { total_changed: true })).toEqual([order.email]);
    expect(await queuedFor(order, {})).toEqual([]);
  });

  it("is not sent when the order has no email address", async () => {
    expect(await queuedFor({ email: null })).toEqual([]);
    expect(await queuedFor(null)).toEqual([]);
  });
});
