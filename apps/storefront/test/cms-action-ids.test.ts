import { describe, expect, it } from "vitest";
import { payloadActionIds } from "../src/payload/action-ids.ts";

// The CMS container runs Payload's own server actions only (security review of #1308).
describe("payloadActionIds", () => {
  it("keeps the (payload) route group's and @payloadcms/* actions, nothing of the shop", () => {
    const ids = payloadActionIds({
      node: {
        a1: { filename: "apps/storefront/src/app/(payload)/layout.tsx" },
        a2: {
          filename:
            "node_modules/.pnpm/@payloadcms+next@3.96.0_x/node_modules/@payloadcms/next/dist/layouts/Root/index.js",
        },
        s1: { filename: "apps/storefront/src/lib/actions/cart.ts" },
        s2: { filename: "apps/storefront/src/app/[locale]/account/actions.ts" },
        s3: { filename: "apps/storefront/src/app/payload-lookalike/actions.ts" },
        s4: {},
      },
    });
    expect([...ids].sort()).toEqual(["a1", "a2"]);
  });

  it("is empty for an empty or odd manifest", () => {
    expect(payloadActionIds({}).size).toBe(0);
    expect(payloadActionIds({ node: {} }).size).toBe(0);
  });
});
