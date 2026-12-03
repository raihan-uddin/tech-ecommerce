import { z } from "@medusajs/framework/zod";
import { normalizeBdMobile } from "../../../lib/bd-mobile";

// Contact page form (#248). `website` is a honeypot: the storefront never shows it to people.
// Every field has a length cap, and unknown keys are rejected.

const bdMobile = z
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

export const StoreContactMessage = z
  .object({
    name: z.string().trim().min(1).max(120),
    phone: bdMobile.optional(),
    email: z.string().trim().toLowerCase().max(254).email().optional(),
    order_number: z.string().trim().max(40).optional(),
    message: z.string().trim().min(5).max(2000),
    locale: z.enum(["en", "bn"]).default("en"),
    website: z.string().max(500).optional(),
  })
  .strict()
  .refine((b) => b.phone || b.email, {
    message: "Give a mobile number or an email so we can reply",
  });

export type ContactMessageBody = z.infer<typeof StoreContactMessage>;
