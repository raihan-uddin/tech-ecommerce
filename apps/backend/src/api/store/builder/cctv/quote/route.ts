import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { engine, engineInput, logUncosted } from "../../../../../lib/builder";
import {
  loadLogo,
  quoteData,
  renderQuote,
  type Logo,
  type QuoteBody,
} from "../../../../../lib/builder/quote";
import { loadClient } from "../../../../../lib/client";
import { sendPdf } from "../../../../../lib/invoice/http";

/** The client's logo, read once per process (clients/<CLIENT>/brand). */
let logo: Promise<Logo> | undefined;
function clientLogo(): Promise<Logo> {
  logo ??= (async () => {
    const specifier: string = "@technova/clients";
    const { defaultClientsDir } = (await import(specifier)) as { defaultClientsDir: string };
    const client = (await loadClient()) as { id: string; theme?: { logo?: string } };
    return loadLogo(defaultClientsDir, client.id, client.theme?.logo ?? "A");
  })();
  return logo;
}

/**
 * POST /store/builder/cctv/quote (#597): the package priced again by the engine (never the
 * browser's prices) and returned as an A4 PDF quotation. A package that is not complete, or that
 * a check blocks, gets no quote (409, with its checks), as it cannot be ordered either.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const body = req.validatedBody as QuoteBody;
  const { catalogue, ctx } = await engineInput(req.scope);
  const result = engine.evaluate(body.request, catalogue, ctx);
  logUncosted(req.scope.resolve(ContainerRegistrationKeys.LOGGER), result, catalogue);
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
  const business = await req.scope
    .resolve<{ getSetting(key: string): Promise<unknown> }>("shop_settings")
    .getSetting("business");
  const storefront = process.env.STOREFRONT_URL || "http://localhost:3000";
  const data = quoteData(result, body, business as Parameters<typeof quoteData>[2], storefront);
  const pdf = await renderQuote(data, body.locale, await clientLogo());
  sendPdf(res, pdf, `${data.number}.pdf`);
}
