import { MAX_ORDERS } from "../../admin/lib/cod-cash";
import { MAX_COD_BATCH } from "../cod-cash";

it("the Cash on delivery screen sends at most what the server takes (issue 499)", () => {
  expect(MAX_ORDERS).toBe(MAX_COD_BATCH);
});
