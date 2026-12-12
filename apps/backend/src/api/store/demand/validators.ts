import { z } from "@medusajs/framework/zod";
import { normalizeBdMobile } from "../../../lib/bd-mobile";

// Store demand forms (#185, #186). `website` is a honeypot: the storefront never fills it.

const email = z.string().trim().toLowerCase().max(254).email();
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
const locale = z.enum(["en", "bn"]).default("en");
const honeypot = z.string().max(500).optional();
const id = z.string().trim().min(1).max(100);

export const StoreCreateAlert = z
  .object({ variant_id: id, email, phone: bdMobile.optional(), locale, website: honeypot })
  .strict();

/** Price alert (issue 905): `target_amount` in whole taka. */
export const StoreCreatePriceAlert = z
  .object({
    variant_id: id,
    email,
    target_amount: z.number().int().min(1).max(100_000_000),
    locale,
    website: honeypot,
  })
  .strict();

export const StoreCreateRequest = z
  .object({
    variant_id: id.optional(),
    product_id: id.optional(),
    product_text: z.string().trim().min(2).max(300).optional(),
    quantity: z.number().int().min(1).max(9999).default(1),
    name: z.string().trim().min(1).max(120),
    phone: bdMobile,
    email: email.optional(),
    note: z.string().trim().max(1000).optional(),
    locale,
    website: honeypot,
  })
  .strict()
  .refine((b) => b.variant_id || b.product_id || b.product_text, {
    message: "Name the product (variant_id, product_id or product_text)",
  });
