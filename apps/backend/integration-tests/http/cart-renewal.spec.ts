import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { cartRenewalSuite } from "../helpers/cart-renewal-suite";

jest.setTimeout(180 * 1000);

medusaIntegrationTestRunner({
  testSuite: ({ api, getContainer }) => {
    describe("renewing a cart while it is checked out, in-memory lock (issue 2156)", () =>
      cartRenewalSuite(api, getContainer));
  },
});
