import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { engine, engineInput } from "../../../../../../lib/builder";
import { OPTION_STEPS, OptionsQuery } from "../../../../../../lib/builder/validators";

/** GET /store/builder/cctv/options/:step (#551): choosable products, disabled ones explained. */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const step = (req.params as { step: string }).step as (typeof OPTION_STEPS)[number];
  if (!OPTION_STEPS.includes(step)) {
    res.status(404).json({ type: "not_found", message: `Unknown step: ${step}` });
    return;
  }
  const parsed = OptionsQuery.safeParse(req.query);
  if (!parsed.success) {
    res
      .status(400)
      .json({ type: "invalid_data", message: parsed.error.issues[0]?.message ?? "Invalid query" });
    return;
  }
  const q = parsed.data;
  const { catalogue, ctx } = await engineInput(req.scope);
  res.json(
    engine.options(
      step,
      { answers: q.answers, ...(q.picks ? { picks: q.picks } : {}) },
      catalogue,
      ctx,
    ),
  );
}
