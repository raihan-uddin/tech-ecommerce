import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { GATEWAYS } from "./gateways";

const staysText = (names: string) =>
  `Nothing was changed: ${names} must stay in this region, because a customer may be paying this way right now. Instead, switch off “Show at checkout” in Settings → Business & legal → Integrations. / কিছু বদলানো হয়নি: এই রিজিয়নে ${names} রাখতেই হবে, কারণ কোনো গ্রাহক হয়তো এখনই এভাবে পেমেন্ট করছেন। এর বদলে Settings → Business & legal → ইন্টিগ্রেশন-এ “চেকআউটে দেখান” বন্ধ করুন।`;

/**
 * Core routes POST and DELETE /admin/regions/:id (issue 2174): an online gateway stays in its
 * region. Medusa places a paid order only while the payment's method is in the cart's region, so
 * without it a payment that was already started could not become an order. The gateway's own switch
 * is the way to stop offering it: that leaves the region as it is.
 *
 * Our own code sets regions with workflows, not over HTTP, and never comes through here.
 * Not covered: `POST /admin/workflows-executions/:id/run` (Owner only) can run such a workflow too.
 */
export async function keepGatewaysInRegion(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  try {
    const after = (req.body as { payment_providers?: unknown } | undefined)?.payment_providers;
    // Any other change of the region.
    if (req.method !== "DELETE" && after === undefined) return next();
    const { data } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "region",
      fields: ["payment_providers.id"],
      filters: { id: req.params.id! },
    });
    const now = (data[0] as { payment_providers?: ({ id: string } | null)[] } | undefined)
      ?.payment_providers;
    const kept = req.method !== "DELETE" && Array.isArray(after) ? after : [];
    const gone = GATEWAYS.filter(
      (g) => now?.some((p) => p?.id === g.provider_id) && !kept.includes(g.provider_id),
    );
    if (!gone.length) return next();
    res.status(400).json({
      type: MedusaError.Types.NOT_ALLOWED,
      message: staysText(gone.map((g) => g.name).join(", ")),
    });
  } catch (err) {
    next(err);
  }
}
