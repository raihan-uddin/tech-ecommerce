import { localePath } from "../../../../../../i18n/alternates.ts";
import { routes } from "../../../../../../lib/routes.ts";

// A payment gateway sends the shopper's browser back with a form POST (SSLCOMMERZ: success, fail
// and cancel alike). A page cannot take a POST, and a cross-site POST carries no cookies, so this
// only forwards to the return page with a GET. The posted fields are never read: the payment is
// checked by the backend with the gateway itself (lib/actions/checkout.ts confirmPayment).

type Context = { params: Promise<{ locale: string }> };

async function forward(_request: Request, { params }: Context) {
  const { locale } = await params;
  return new Response(null, {
    status: 303,
    headers: {
      Location: localePath(routes.paymentReturn, locale === "bn" ? "bn" : "en"),
      "Cache-Control": "no-store",
    },
  });
}

export { forward as GET, forward as POST };
