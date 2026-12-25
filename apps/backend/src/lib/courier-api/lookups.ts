import type { MedusaContainer } from "@medusajs/framework/types";
import { MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { activeProvider } from "./booking";
import type { Area, Quote } from "./provider";

/** The courier's own query names and values, as short text (each provider reads what it needs). */
const Params = z
  .record(z.string().max(40), z.string().max(100))
  .refine((v) => Object.keys(v).length <= 10, { message: "at most 10 values" });

/**
 * Runs a courier's price or area lookup for the admin (GET /admin/couriers/:code/quote|areas).
 * 400 when the courier is off or its API has no such call; a CourierError is the caller's 422.
 */
export async function courierLookup(
  container: MedusaContainer,
  courier: string,
  action: "quote" | "areas",
  query: unknown,
): Promise<Quote | Area[]> {
  const params = Params.safeParse(query);
  if (!params.success) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, z.prettifyError(params.error));
  }
  const provider = await activeProvider(container, courier);
  if (!provider?.[action]) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "This courier is not switched on, or its API has no such lookup.",
    );
  }
  return action === "quote" ? provider.quote!(params.data) : provider.areas!(params.data);
}
