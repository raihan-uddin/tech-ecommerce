import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { z } from "@medusajs/framework/zod";
import { engine, engineInput } from "../../../../../lib/builder";
import { createShare, type ShareBody } from "../../../../../lib/builder/share";

/**
 * POST /store/builder/cctv/share (issue 600): a read-only link to this package. The server prices
 * it (never the browser's prices) and keeps the answers, the parts and today's lines and total, so
 * the shared page can show what changed since. Only a package that can be ordered (`ok`) is
 * shared (409 with its checks otherwise). Nothing about the shopper is stored. 201 with `code`;
 * the same package at the same prices answers the code it already has.
 */
export async function POST(req: MedusaRequest<z.infer<typeof ShareBody>>, res: MedusaResponse) {
  const { request } = req.validatedBody;
  const { catalogue, ctx } = await engineInput(req.scope);
  const result = engine.evaluate(request, catalogue, ctx);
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
