import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { z } from "@medusajs/framework/zod";
import {
  evaluateSecurityPackage,
  type SecurityShareBody,
} from "../../../../../lib/builder/security";
import { createShare } from "../../../../../lib/builder/share";

/**
 * POST /store/builder/security/share (issue 609): a read-only link to a door or attendance
 * package, with the rules of the CCTV one: priced by the server, only a package that can be
 * ordered (`ok`; 409 with its checks otherwise), nothing about the shopper stored. 201 with `code`.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof SecurityShareBody>>,
  res: MedusaResponse,
) {
  const { request } = req.validatedBody;
  const result = await evaluateSecurityPackage(req.scope, request);
  if (result.status !== "ok") {
    res.status(409).json({
      type: "not_allowed",
      code: "package_not_ready",
      message: `The package is ${result.status}.`,
      status: result.status,
      checks: result.checks.filter((c) => c.level === "block"),
    });
    return;
  }
  const { code } = await createShare(req.scope, request, result);
  res.status(201).json({ code });
}
