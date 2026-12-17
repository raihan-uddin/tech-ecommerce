import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { engine, engineInput, logUncosted } from "../../../../../lib/builder";
import {
  inRenderSlot,
  loadColors,
  loadLogo,
  quoteData,
  tokensFileFor,
  renderQuote,
  type Logo,
  type QuoteBody,
} from "../../../../../lib/builder/quote";
import { loadClient } from "../../../../../lib/client";
import { sendPdf } from "../../../../../lib/invoice/http";

type ClientLook = { id: string; theme?: { logo?: string; preset?: string } };

const clientsDir = async () => {
  const specifier: string = "@technova/clients";
  return ((await import(specifier)) as { defaultClientsDir: string }).defaultClientsDir;
};

/**
 * The client's logo, read once per process (clients/<CLIENT>/brand). Only the repo's own SVG
 * files are ever drawn (svg-to-pdfkit): nothing a shopper or staff member sends.
 */
let logo: Promise<Logo> | undefined;
function clientLogo(): Promise<Logo> {
  logo ??= (async () => {
    const client = (await loadClient()) as ClientLook;
    return loadLogo(await clientsDir(), client.id, client.theme?.logo ?? "A");
  })();
  return logo;
}

/** The published palette (Theme & layout), else the client's own: its token colours. */
async function colours(theme: unknown) {
  const palette =
    (theme as { palette?: unknown } | null)?.palette ??
    ((await loadClient()) as ClientLook).theme?.preset;
  return typeof palette === "string"
    ? loadColors(palette, tokensFileFor(await clientsDir()))
    : null;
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
  const settings = req.scope.resolve<{ getSetting(key: string): Promise<unknown> }>(
    "shop_settings",
  );
  const [business, theme] = await Promise.all([
    settings.getSetting("business"),
    settings.getSetting("theme"),
  ]);
  const storefront = process.env.STOREFRONT_URL || "http://localhost:3000";
  const data = quoteData(result, body, business as Parameters<typeof quoteData>[2], storefront);
  const [logoNow, colors] = await Promise.all([clientLogo(), colours(theme)]);
  const pdf = await inRenderSlot(() => renderQuote(data, body.locale, logoNow, colors));
  if (!pdf) {
    res.setHeader("Retry-After", "5");
    res.status(503).json({ type: "unexpected_state", message: "Busy: try again in a moment." });
    return;
  }
  sendPdf(res, pdf, `${data.number}.pdf`);
}
