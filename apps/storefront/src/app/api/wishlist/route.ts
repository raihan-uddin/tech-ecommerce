import { FetchError } from "@medusajs/js-sdk";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { AUTH_COOKIE, backendClientHeaders } from "../../../lib/backend-headers.ts";
import { medusa } from "../../../lib/medusa.ts";

// GET /api/wishlist (issue 196): the signed-in customer's saved variant ids, for the header count
// and the hearts (the session cookie is httpOnly, and the header sits on cached pages). No
// session: 401 without a backend call, never an empty list: that would count as loaded, and the
// saved products stay away after the next sign-in. Never cached.

const NO_STORE = { "Cache-Control": "private, no-store" };

export async function GET() {
  if (!(await cookies()).has(AUTH_COOKIE)) {
    return NextResponse.json({ variant_ids: [] }, { status: 401, headers: NO_STORE });
  }
  try {
    const { items } = await medusa().client.fetch<{ items: { variant_id: string }[] }>(
      "/store/customers/me/wishlist",
      { method: "GET", headers: await backendClientHeaders() },
    );
    return NextResponse.json(
      { variant_ids: items.map((i) => i.variant_id) },
      { headers: NO_STORE },
    );
  } catch (err) {
    const status = err instanceof FetchError ? err.status : 503;
    if (status !== 401) console.error("wishlist lookup failed", err);
    return NextResponse.json({ variant_ids: [] }, { status, headers: NO_STORE });
  }
}
