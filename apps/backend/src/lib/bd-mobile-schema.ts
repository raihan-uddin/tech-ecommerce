import { z } from "@medusajs/framework/zod";
import { normalizeBdMobile } from "./bd-mobile";

/** A Bangladesh mobile in a store form, stored as "01XXXXXXXXX"; anything else is a 400. */
export const bdMobile = z
  .string()
  .max(40)
  .transform((v, ctx) => {
    const phone = normalizeBdMobile(v);
    if (!phone) {
      ctx.addIssue({ code: "custom", message: "Enter a Bangladesh mobile number (01XXXXXXXXX)" });
      return z.NEVER;
    }
    return phone;
  });
