import { NextResponse } from "next/server";
import { getCart } from "../../../../lib/cart.ts";
import { toCartView } from "../../../../lib/cart-view.ts";

// GET /api/cart/summary (issue 724): the header's cart count and subtotal for this shopper. The
// cart id is an httpOnly cookie the browser script cannot read, and the header sits on cached
// pages that must be the same for everyone, so the header asks here after it loads. Answers
// without a backend call when there is no cart cookie. Never cached.

const NO_STORE = { "Cache-Control": "private, no-store" };

export async function GET() {
  try {
    const cart = await getCart();
    const { count, subtotal } = cart ? toCartView(cart) : { count: 0, subtotal: 0 };
    return NextResponse.json({ count, subtotal }, { headers: NO_STORE });
  } catch (err) {
    // Backend down: the header just shows no count.
    console.error("cart summary failed", err);
    return NextResponse.json({ count: 0, subtotal: 0 }, { status: 503, headers: NO_STORE });
  }
}
