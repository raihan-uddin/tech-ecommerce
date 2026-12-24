import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { INTEGRATIONS_MODULE } from "../../../modules/integrations";
import { queueEmail } from "../../email/order-emails";
import { dispatchSides } from "../gate";

function box(over: { has?: string[]; notifications?: unknown; sms?: unknown } = {}) {
  const logs: string[] = [];
  const create = jest.fn(async () => ({}));
  const c = {
    hasRegistration: (key: string) => (over.has ?? []).includes(key),
    resolve(key: string) {
      if (key === ContainerRegistrationKeys.LOGGER) {
        return {
          info: (m: string) => logs.push(m),
          warn: (m: string) => logs.push(`warn:${m}`),
          error: (m: string) => logs.push(m),
        };
      }
      if (key === "shop_settings") {
        return { getSetting: async () => over.notifications ?? null };
      }
      if (key === INTEGRATIONS_MODULE) return { getConfig: async () => over.sms ?? null };
      if (key === Modules.NOTIFICATION) {
        return { listNotifications: async () => [], createNotifications: create };
      }
      throw new Error(`unexpected ${key}`);
    },
  };
  return { c: c as unknown as MedusaContainer, logs, create };
}

const queued = {
  to: "buyer@example.test",
  idempotency_key: "order-placed:order_1",
  trigger: "order.placed",
  template: "order-placed" as const,
  ref: { order_id: "order_1", locale: "en" as const },
};

const emailOff = {
  templates: {
    order_placed: {
      email: { enabled: false, subject: { en: "", bn: "" }, body: { en: "", bn: "" } },
    },
  },
};

describe("notification send gate (issue 368)", () => {
  it("does not queue an email when that channel is off", async () => {
    const { c, logs, create } = box({ has: ["shop_settings"], notifications: emailOff });
    await queueEmail(c, queued);
    expect(create).not.toHaveBeenCalled();
    expect(logs.join("\n")).toContain("[notifications] email order_placed: channel off, not sent");
  });

  it("queues the built-in email when no template is saved", async () => {
    const none = box({ has: ["shop_settings"], notifications: null });
    await queueEmail(none.c, queued);
    expect(none.create).toHaveBeenCalledTimes(1);
    const missing = box();
    await queueEmail(missing.c, queued);
    expect(missing.create).toHaveBeenCalledTimes(1);
  });

  it("logs an enabled SMS once and does not log a disabled one", async () => {
    const on = box({
      has: ["shop_settings"],
      notifications: {
        templates: {
          order_placed: {
            sms: { enabled: true, body: { en: "Order {order_no} is {total}", bn: "" } },
          },
        },
      },
    });
    await dispatchSides(on.c, "order_placed", "en", { order_no: "1042", total: "৳12,500" }, null);
    expect(on.logs).toEqual(["[notifications] sms order_placed: no phone number, not sent"]);
    expect(on.logs.join(" ")).not.toContain("1042");

    const phone = box({
      has: ["shop_settings"],
      notifications: {
        templates: {
          order_placed: { sms: { enabled: true, body: { en: "Order {order_no}", bn: "" } } },
        },
      },
    });
    await dispatchSides(phone.c, "order_placed", "en", { order_no: "1042" }, "01700000000");
    expect(phone.logs).toEqual(["[notifications] sms order_placed: no provider, not sent"]);
    expect(phone.logs.join(" ")).not.toContain("01700000000");
    expect(phone.logs.join(" ")).not.toContain("1042");

    const connector = box({
      has: ["shop_settings", INTEGRATIONS_MODULE],
      sms: { values: { api_key: "secret" } },
      notifications: {
        templates: {
          price_drop: { sms: { enabled: true, body: { en: "Now {price}", bn: "" } } },
        },
      },
    });
    await dispatchSides(connector.c, "price_drop", "en", { price: "৳4,500" }, "01700000000");
    expect(connector.logs).toEqual([
      "[notifications] sms price_drop: connector has no sender, not sent",
    ]);
    expect(connector.logs.join(" ")).not.toContain("secret");

    const off = box({
      has: ["shop_settings"],
      notifications: {
        templates: {
          order_placed: { sms: { enabled: false, body: { en: "Order {order_no}", bn: "" } } },
        },
      },
    });
    await dispatchSides(off.c, "order_placed", "en", { order_no: "1042" }, "01700000000");
    expect(off.logs).toEqual([]);

    const push = box({
      has: ["shop_settings"],
      notifications: {
        templates: {
          order_shipped: { push: { enabled: true, body: { en: "Shipped {order_no}", bn: "" } } },
        },
      },
    });
    await dispatchSides(push.c, "order_shipped", "en", { order_no: "1042" }, null);
    expect(push.logs).toEqual(["[notifications] push order_shipped: no provider, not sent"]);
  });
});
