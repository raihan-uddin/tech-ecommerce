import type { MedusaContainer } from "@medusajs/framework/types";
import type { BuildResult } from "@technova/clients/builder" with { "resolution-mode": "import" };
import { loadClient } from "../client";
import {
  inRenderSlot,
  loadColors,
  loadLogo,
  quoteData,
  renderQuote,
  tokensFileFor,
  type Logo,
  type QuoteBody,
  type QuoteData,
} from "./quote";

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
 * The quote PDF for a package the engine priced as `ok` (#597), with the shop's business details,
 * logo and colours. `stored` = a quotation saved to the account (#607): its number and expiry.
 * `pdf` is null when the render slots are busy (the caller answers 503).
 */
export async function quotePdf(
  container: MedusaContainer,
  result: BuildResult,
  body: QuoteBody,
  stored?: { number: string; expires_at: Date },
): Promise<{ data: QuoteData; pdf: Buffer | null }> {
  const settings = container.resolve<{ getSetting(key: string): Promise<unknown> }>(
    "shop_settings",
  );
  const [business, theme] = await Promise.all([
    settings.getSetting("business"),
    settings.getSetting("theme"),
  ]);
  const storefront = process.env.STOREFRONT_URL || "http://localhost:3000";
  const data = quoteData(
    result,
    body,
    business as Parameters<typeof quoteData>[2],
    storefront,
    stored,
  );
  const [logoNow, colors] = await Promise.all([clientLogo(), colours(theme)]);
  const pdf = await inRenderSlot(() => renderQuote(data, body.locale, logoNow, colors));
  return { data, pdf };
}
