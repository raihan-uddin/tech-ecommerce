import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { loadClient } from "../client";
import type { PackageResult } from "./kinds";
import type { SecurityQuoteBody } from "./security";
import { createShare, shareLink } from "./share";
import {
  inRenderSlot,
  loadColors,
  loadLogo,
  quoteData,
  renderQuote,
  staffQuoteData,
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

type Business = Parameters<typeof quoteData>[2];

/** Draws `build`'s quote with the shop's business details, logo and colours (null when busy). */
async function render(
  container: MedusaContainer,
  locale: "en" | "bn",
  build: (business: Business, storefront: string) => QuoteData,
): Promise<{ data: QuoteData; pdf: Buffer | null }> {
  const settings = container.resolve<{ getSetting(key: string): Promise<unknown> }>(
    "shop_settings",
  );
  const [business, theme] = await Promise.all([
    settings.getSetting("business"),
    settings.getSetting("theme"),
  ]);
  const storefront = process.env.STOREFRONT_URL || "http://localhost:3000";
  const data = build(business as Business, storefront);
  const [logoNow, colors] = await Promise.all([clientLogo(), colours(theme)]);
  const pdf = await inRenderSlot(() => renderQuote(data, locale, logoNow, colors));
  return { data, pdf };
}

/**
 * The quote PDF for a package the engine priced as `ok` (#597). `stored` = a quotation saved to
 * the account (#607): its number and expiry. `pdf` is null when the render slots are busy (the
 * caller answers 503).
 */
export async function quotePdf(
  container: MedusaContainer,
  result: PackageResult,
  body: QuoteBody | SecurityQuoteBody,
  stored?: { number: string; expires_at: Date },
) {
  // The QR code opens the read-only shared link (issue 600), a stored quotation its own link that
  // staff can withdraw (issue 1786); if it cannot be stored, the builder.
  const code = await createShare(container, body.request, result, stored?.number).then(
    (s) => s.code,
    (e: Error) => {
      container
        .resolve(ContainerRegistrationKeys.LOGGER)
        .warn(`quote PDF: no shared link, QR opens the builder: ${e.message}`);
      return null;
    },
  );
  const drawn = await render(container, body.locale, (business, storefront) =>
    quoteData(
      result,
      body,
      business,
      storefront,
      stored,
      code ? shareLink(storefront, body.locale, code) : undefined,
    ),
  );
  // The code the QR opens (null: the builder link), for a stored quotation to keep (issue 1589).
  return { ...drawn, share_code: code };
}

/** A staff quotation's PDF (#607): products and quantities priced live. */
export function staffQuotePdf(
  container: MedusaContainer,
  input: Parameters<typeof staffQuoteData>[0],
  locale: "en" | "bn",
  stored: Parameters<typeof staffQuoteData>[4],
) {
  return render(container, locale, (business, storefront) =>
    staffQuoteData(input, locale, business, storefront, stored),
  );
}
