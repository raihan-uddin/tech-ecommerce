import { getTranslations } from "next-intl/server";
import { NextResponse } from "next/server";
import { routing } from "../../../../i18n/routing.ts";
import { backendClientHeaders } from "../../../../lib/backend-headers.ts";
import { decodeState } from "../../../../lib/builder/state.ts";
import { serverEnv } from "../../../../lib/env.ts";

// GET /api/builder/quote?p=<builder state>&locale=en|bn (issue 597): the package's PDF
// quotation. The backend prices the package again from the answers and picks (never prices
// from here) and draws the PDF; this route adds the shopper's IP (the backend's per-IP limits)
// and the package's name in both languages, and streams the PDF back as a download.
// 404 while the builder is off; 409 when the package cannot be ordered as it is.

const NO_STORE = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  const url = new URL(request.url);
  const asked = url.searchParams.get("locale") ?? "";
  const locale = (routing.locales as readonly string[]).includes(asked)
    ? (asked as "en" | "bn")
    : (routing.defaultLocale as "en" | "bn");
  const { answers, picks } = decodeState(url.searchParams.get("p"));

  const n = answers.cameras.indoor + answers.cameras.outdoor;
  const [en, bn] = await Promise.all(
    (["en", "bn"] as const).map(async (l) => {
      const t = await getTranslations({ locale: l, namespace: "builder" });
      return t("quoteLabel", { place: t(`place_${answers.place}`), count: n, n: String(n) });
    }),
  );

  const env = serverEnv();
  const upstream = await fetch(`${env.MEDUSA_BACKEND_URL}/store/builder/cctv/quote`, {
    method: "POST",
    headers: {
      ...(await backendClientHeaders()),
      "content-type": "application/json",
      ...(env.MEDUSA_PUBLISHABLE_KEY
        ? { "x-publishable-api-key": env.MEDUSA_PUBLISHABLE_KEY }
        : {}),
    },
    body: JSON.stringify({
      request: { answers, ...(Object.keys(picks).length ? { picks } : {}) },
      locale,
      label: { en, bn },
    }),
    cache: "no-store",
  });
  if (!upstream.ok || !upstream.body) {
    const status = [404, 409, 429].includes(upstream.status) ? upstream.status : 502;
    return new NextResponse(null, { status, headers: NO_STORE });
  }
  const disposition = upstream.headers.get("content-disposition") ?? "";
  return new NextResponse(upstream.body, {
    headers: {
      ...NO_STORE,
      "Content-Type": "application/pdf",
      "Content-Disposition": disposition.replace(/^inline/, "attachment") || "attachment",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
