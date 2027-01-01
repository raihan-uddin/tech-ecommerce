import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { Modules } from "@medusajs/framework/utils";
import { otherAddresses, shopHosts, shopTextRefused } from "./notifications/gate";

// The shop's name and showroom address are in every email: a web address in them is the shop's own.

/** A text that is new and has an address its saved form does not have: the refusal, or null. */
async function problem(next: unknown, saved: unknown): Promise<string | null> {
  if (typeof next !== "string" || next === saved) return null;
  const hosts = await shopHosts();
  const known = otherAddresses(typeof saved === "string" ? saved : "", hosts);
  const other = otherAddresses(next, hosts).find((address) => !known.includes(address));
  return other === undefined ? null : shopTextRefused(other);
}

type Address = Partial<Record<"en" | "bn", Record<string, unknown>>>;

/** The setting `business`. */
export async function businessTextProblem(next: unknown, saved: unknown): Promise<string | null> {
  const address = (value: unknown) => (value as { address?: Address } | null)?.address;
  for (const locale of ["en", "bn"] as const) {
    for (const [field, text] of Object.entries(address(next)?.[locale] ?? {})) {
      const refused = await problem(text, address(saved)?.[locale]?.[field]);
      if (refused) return refused;
    }
  }
  return null;
}

/** POST /admin/stores/:id */
export async function storeNameGuard(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const name = (req.body as { name?: unknown } | undefined)?.name;
  if (typeof name !== "string") return next();
  const [stored] = await req.scope
    .resolve(Modules.STORE)
    .listStores({ id: [req.params.id!] }, { select: ["id", "name"], take: 1 });
  const refused = stored && (await problem(name, stored.name));
  if (refused) {
    res.status(400).json({ type: "invalid_data", message: refused });
    return;
  }
  next();
}
