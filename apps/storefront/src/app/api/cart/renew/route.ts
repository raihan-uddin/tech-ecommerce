import { redirect } from "next/navigation";
import type { NextRequest } from "next/server";
import { localePath } from "../../../../i18n/alternates.ts";
import { backendClientHeaders } from "../../../../lib/backend-headers.ts";
import { cartId as cartInBrowser, hasPayment } from "../../../../lib/cart.ts";
import { renewCart } from "../../../../lib/cart-session.ts";
import { withReadLimit } from "../../../../lib/read-limit.ts";
import { routes } from "../../../../lib/routes.ts";

// GET /api/cart/renew?page=cart|checkout&locale=en|bn: the cart and checkout pages send a shopper
// here when the backend refuses this browser's cart because it is another customer's
// (lib/cart.ts pageCart). A page cannot set the cart cookie; this can, and goes back to the page.
// A cart that is the shopper's own is not changed, so calling this again does nothing.

export async function GET(req: NextRequest) {
  const locale = req.nextUrl.searchParams.get("locale") === "bn" ? "bn" : "en";
  const page = req.nextUrl.searchParams.get("page") === "checkout" ? "checkout" : "cart";
  const cartId = await cartInBrowser();
  let to = localePath(routes[page], locale);
  if (cartId) {
    try {
      const headers = await backendClientHeaders();
      const { skipped } = await withReadLimit(null, () => renewCart(cartId, headers));
      // Some products cannot be bought now: the cart page says how many.
      if (skipped) to = `${localePath(routes.cart, locale)}?skipped=${skipped}`;
    } catch (err) {
      if (hasPayment(err)) to = localePath(routes.paymentReturn, locale);
      else {
        // Never back to the page: it would come straight here again.
        console.error("cart renew failed", err);
        to = localePath(routes.home, locale);
      }
    }
  }
  redirect(to);
}
