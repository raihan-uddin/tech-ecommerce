import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { z } from "@medusajs/framework/zod";
import {
  acceptedInOpenCart,
  assertBuilderOn,
  createQuotation,
  customerActor,
  ownPackage,
  PackageChanged,
  PackageDeleted,
  QuotationLimit,
  quotationView,
  RenderBusy,
  sessionCustomer,
  type QuotePackageBody,
} from "../../../../../../../lib/builder/account";
import { PackageNotReady } from "../../../../../../../lib/builder/cart-package";
import { knownBuilder } from "../../../../../../../lib/builder/kinds";
import { SecurityNotReady } from "../../../../../../../lib/builder/security";
import { buildersOn } from "../../../../../../../lib/builder/validators";
import { MAX_QUOTATIONS_PER_DAY } from "../../../../../../../lib/quotation";

type BlockingCheck = { id: string; level: string; message: { en: string } };

/**
 * POST /store/customers/me/packages/:id/quote (#607): the saved package priced now and kept as a
 * quotation (number, 7 days to accept, PDF in the private bucket): 201. The same package at the
 * same prices and with the same answers, with a quotation still open in that language, gets that quotation back (200).
 * A package with doors is asked the fire and escape door question every time (400 without
 * `escape_door`); "yes" is a 409 like any package that is not ready, and cancels its open quotations.
 * With `in_cart` when a quotation of it was accepted before and that cart is not ordered yet.
 * 409 `package_deleted` or `package_changed` when that happened while its quotation was being made.
 * 409 with the engine's checks when the package cannot be ordered as it is; 429
 * `quotation_limit` after 20 new quotations in 24 hours; 503 when the PDF renderer is busy.
 */
export async function POST(
  req: AuthenticatedMedusaRequest<z.infer<typeof QuotePackageBody>>,
  res: MedusaResponse,
) {
  const pkg = await ownPackage(req.scope, sessionCustomer(req), req.params.id!);
  assertBuilderOn(await buildersOn(req), knownBuilder(pkg.builder));
  const { locale, escape_door } = req.validatedBody;
  try {
    const { row, reused } = await createQuotation(
      req.scope,
      pkg,
      locale,
      customerActor(),
      escape_door,
    );
    res.status(reused ? 200 : 201).json({ quotation: quotationView(row) });
  } catch (err) {
    if (err instanceof PackageDeleted) {
      res.status(409).json({
        type: "not_allowed",
        code: "package_deleted",
        message:
          "This package was deleted, so no quotation was made. Build it again in the Package Builder to get a quotation.",
      });
      return;
    }
    if (err instanceof PackageChanged) {
      res.status(409).json({
        type: "not_allowed",
        code: "package_changed",
        message:
          "This package was changed while the quotation was being made, so no quotation was made. Ask for it again.",
      });
      return;
    }
    if (err instanceof PackageNotReady || err instanceof SecurityNotReady) {
      const checks = (err.result.checks as BlockingCheck[]).filter((c) => c.level === "block");
      const door = checks.find((c) => c.id === "escape_door")?.message.en;
      const in_cart = !!door && (await acceptedInOpenCart(req.scope, pkg));
      res.status(409).json({
        type: "not_allowed",
        code: "package_not_ready",
        // About a fire or escape door the message says what to do: ask an engineer first.
        message:
          (in_cart
            ? `${door} You already accepted a quotation for this package: remove the package from your cart.`
            : door) ?? `The package is ${err.result.status}.`,
        status: err.result.status,
        checks,
        ...(in_cart && { in_cart }),
      });
      return;
    }
    if (err instanceof QuotationLimit) {
      res.status(429).json({
        type: "too_many_requests",
        code: "quotation_limit",
        message: `You can ask for up to ${MAX_QUOTATIONS_PER_DAY} new quotations a day. Try again tomorrow.`,
      });
      return;
    }
    if (err instanceof RenderBusy) {
      res.setHeader("Retry-After", "5");
      res.status(503).json({ type: "unexpected_state", message: "Busy: try again in a moment." });
      return;
    }
    throw err;
  }
}
