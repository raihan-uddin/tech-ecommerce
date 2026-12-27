import type { MedusaContainer } from "@medusajs/framework/types";
import { shopChannelId } from "../shop-channel";

const DAY = 24 * 60 * 60_000;
const error = jest.fn();
const shop = (revoked_at: Date | null) => {
  const graph = async ({ entity }: { entity: string }) => ({
    data:
      entity === "api_key"
        ? [{ revoked_at, sales_channels_link: [{ sales_channel_id: "sc_key" }] }]
        : [{ default_sales_channel_id: "sc_default" }],
  });
  return { resolve: () => ({ graph, error }) } as unknown as MedusaContainer;
};

describe("the shop's sales channel (issue 1775)", () => {
  const before = process.env.MEDUSA_PUBLISHABLE_KEY;
  beforeAll(() => {
    process.env.MEDUSA_PUBLISHABLE_KEY = "pk_test";
  });
  afterAll(() => {
    if (before === undefined) delete process.env.MEDUSA_PUBLISHABLE_KEY;
    else process.env.MEDUSA_PUBLISHABLE_KEY = before;
  });

  it("is the key's own, also when the key ends at a later date", async () => {
    expect(await shopChannelId(shop(null))).toBe("sc_key");
    expect(await shopChannelId(shop(new Date(Date.now() + DAY)))).toBe("sc_key");
    expect(error).not.toHaveBeenCalled();
  });

  it("is the default once the key has ended, and that is reported", async () => {
    expect(await shopChannelId(shop(new Date(Date.now() - DAY)))).toBe("sc_default");
    expect(error).toHaveBeenCalledWith(expect.stringContaining("is revoked"));
  });
});
