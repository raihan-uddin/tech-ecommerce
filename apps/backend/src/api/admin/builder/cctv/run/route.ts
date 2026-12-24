import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { BuildResult } from "@technova/clients/builder" with {
  "resolution-mode": "import",
};
import { z } from "@medusajs/framework/zod";
import { engine, engineInput } from "../../../../../lib/builder";
import { BuilderTestBody } from "../../../../../lib/builder/validators";
import { draftBuilderSettings } from "../../../../../lib/builder-settings";

/**
 * POST /admin/builder/cctv/run (`settings.view` or `builder.edit`, issue 566): runs the real
 * engine on today's catalogue, as the storefront's builder does, with the Builder rules on the
 * screen (checked like a save; nothing is saved). Body `BuilderTestBody` → `{ results:
 * BuildResult[] }`. Works while the customer builder is off, so staff can set it up first.
 * 400 with the first problem otherwise.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const body = BuilderTestBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ type: "invalid_data", message: z.prettifyError(body.error) });
    return;
  }
  const { draft, problem } = await draftBuilderSettings(req.scope, body.data.settings);
  if (problem) {
    res.status(400).json({ type: "invalid_data", message: problem });
    return;
  }
  const { catalogue, ctx } = await engineInput(req.scope, draft);
  const { evaluate, quick } = body.data;
  const results: BuildResult[] = evaluate
    ? [engine.evaluate(evaluate, catalogue, ctx)]
    : quick!.map((q) => engine.quickQuote(q, catalogue, ctx));
  res.json({ results });
}
