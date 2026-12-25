import orderCanceledEmail from "../../../subscribers/order-canceled-email";
import orderPlacedEmail from "../../../subscribers/order-placed-email";
import pickupReadyEmail from "../../../subscribers/pickup-ready-email";
import shipmentCreatedEmail from "../../../subscribers/shipment-created-email";
import { queueParcelStatusEmail } from "../delivery-status-emails";
import { buildOrderEmailData, queueEmail } from "../order-emails";

// Email is optional at checkout (issue 2135): a customer email is then not queued, the staff's is.
jest.mock("../order-emails", () => ({
  buildOrderEmailData: jest.fn(),
  orderAlertRecipients: async () => ["one@example.test", "two@example.test"],
  queueEmail: jest.fn(),
}));
jest.mock("../outdated", () => ({ orderEmailOutdated: async () => false }));
jest.mock("../../shipments", () => ({
  readShipment: async () => ({ orderId: "order_1", shipment: { tracking_number: "T1" } }),
}));

const args = { event: { name: "event", data: { id: "order_1" } }, container: {} } as never;
const parcel = (status: string) => () =>
  queueParcelStatusEmail({} as never, "ful_1", status, "event");

describe("order without a customer email", () => {
  it.each<[string, "delivery" | "pickup", () => Promise<void>, number]>([
    ["order-placed", "delivery", () => orderPlacedEmail(args), 2],
    ["order-canceled", "delivery", () => orderCanceledEmail(args), 0],
    ["order-ready-for-pickup", "pickup", () => pickupReadyEmail(args), 0],
    ["order-shipped", "delivery", () => shipmentCreatedEmail(args), 0],
    ["order-out-for-delivery", "delivery", parcel("out_for_delivery"), 0],
    ["order-delivered", "delivery", parcel("delivered"), 0],
    ["order-delivery-failed", "delivery", parcel("failed_attempt"), 0],
  ])("%s goes only to a customer with an email", async (template, fulfilment, run, staff) => {
    const queued = async (email: string | null) => {
      jest.mocked(queueEmail).mockClear();
      const order = { email, fulfilment, pickup_ready: true };
      jest.mocked(buildOrderEmailData).mockResolvedValue({ locale: "en", order } as never);
      await run();
      return jest.mocked(queueEmail).mock.calls.map(([, e]) => [e.template, e.to]);
    };
    const alerts = ["one", "two"]
      .slice(0, staff)
      .map((n) => ["staff-new-order", `${n}@example.test`]);
    expect(await queued("shopper@example.test")).toEqual([
      [template, "shopper@example.test"],
      ...alerts,
    ]);
    expect(await queued(null)).toEqual(alerts);
  });
});
