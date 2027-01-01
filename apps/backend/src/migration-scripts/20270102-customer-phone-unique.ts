import type { MedusaContainer } from "@medusajs/framework/types";
import { createPhoneIndex } from "../lib/customer-phone-index";

/** One live account per mobile number: the partial unique index (issue 2387). */
export default async function run({ container }: { container: MedusaContainer }) {
  await createPhoneIndex(container);
}
