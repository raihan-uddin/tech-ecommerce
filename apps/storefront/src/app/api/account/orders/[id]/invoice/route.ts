import { getTranslations } from "next-intl/server";
import { NextResponse } from "next/server";
import { routing } from "../../../../../../i18n/routing.ts";
import { backendClientHeaders } from "../../../../../../lib/backend-headers.ts";
import { backendUrl } from "../../../../../../lib/backend-path.ts";
import { serverEnv } from "../../../../../../lib/env.ts";
import { isId } from "../../../../../../lib/id.ts";
import { localePath } from "../../../../../../i18n/alternates.ts";
import { routes } from "../../../../../../lib/routes.ts";
import { SLOW_READ_LIMIT_MS, withReadLimit } from "../../../../../../lib/read-limit.ts";

// GET /api/account/orders/:id/invoice?locale=en|bn (issue 789): the customer's own invoice PDF.
// The session token is an httpOnly cookie the browser cannot send to the backend, so this route
// adds it server-side and streams the PDF back. The backend answers 404 for anyone else's order.
// Never cached: the PDF is personal.
//
// When the PDF cannot be had (issue 2113), the customer goes back to the page the link was on, which
// then says so (a session that ended goes to the account's order page, which asks to sign in):
// `&back=order` is the account's order page, `&back=confirmed` the order
// confirmation. Only these two pages, never an address from the request. Those links carry no
// `download` attribute, which would save that page as a file; the PDF itself still downloads,
// because it is sent as an attachment. A link without `back` gets the status and one sentence
// in the shopper's language.

const NO_STORE = { "Cache-Control": "private, no-store" };

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isId(id)) return new NextResponse(null, { status: 404, headers: NO_STORE });

  const url = new URL(request.url);
  const asked = url.searchParams.get("locale") ?? "";
  const locale = asked === "bn" || asked === "en" ? asked : routing.defaultLocale;

  const from = url.searchParams.get("back");
  const back =
    from === "order"
      ? `${routes.accountOrders}/${id}`
      : from === "confirmed"
        ? routes.orderConfirmed
        : null;
  /** 401 (session ended) and 404 (not this customer's order) pass through; anything else is 502. */
  const failed = async (answered?: number) => {
    const status = answered === 401 || answered === 404 ? answered : 502;
    // Not this customer's order: no page of ours to go back to with it.
    if (back && status !== 404) {
      // A session that ended: the account's order page asks to sign in and then shows the order.
      // The confirmation page would only say that the invoice failed.
      const to =
        status === 401
          ? localePath(`${routes.accountOrders}/${id}`, locale)
          : `${localePath(back, locale)}?invoice=failed`;
      return new NextResponse(null, { status: 303, headers: { ...NO_STORE, Location: to } });
    }
    if (status !== 502) return new NextResponse(null, { status, headers: NO_STORE });
    const t = await getTranslations({ locale, namespace: "account" });
    return new NextResponse(t("invoiceFailed"), {
      status,
      headers: { ...NO_STORE, "Content-Type": "text/plain; charset=utf-8" },
    });
  };

  const headers = await backendClientHeaders();
  if (!headers.authorization) return failed(401);

  const env = serverEnv();
  const upstream = await withReadLimit(SLOW_READ_LIMIT_MS, () =>
    fetch(backendUrl(`/store/orders/${encodeURIComponent(id)}/invoice.pdf?locale=${locale}`), {
      headers: {
        ...headers,
        ...(env.MEDUSA_PUBLISHABLE_KEY
          ? { "x-publishable-api-key": env.MEDUSA_PUBLISHABLE_KEY }
          : {}),
      },
      cache: "no-store",
    }),
  ).catch(() => null);
  if (!upstream?.ok || !upstream.body) {
    return failed(upstream?.status);
  }
  const disposition = upstream.headers.get("content-disposition") ?? "";
  return new NextResponse(upstream.body, {
    headers: {
      ...NO_STORE,
      "Content-Type": "application/pdf",
      // Save the file rather than open it in the tab.
      "Content-Disposition": disposition.replace(/^inline/, "attachment") || "attachment",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
