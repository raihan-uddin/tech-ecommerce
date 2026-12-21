import { NextResponse, type NextRequest } from "next/server";
import { parseCompareIds } from "../../../lib/compare.ts";
import { getCompareSummaries } from "../../../lib/data/products.ts";
import { themeFlags } from "../../../lib/theme-preview.ts";

// GET /api/compare?ids=a,b (issue 152): name and categories of the products in the browser's
// compare list, for the docked compare tray's chips and its mixed-categories warning. The same
// answer for everyone (nothing reads a cookie), so the edge may keep it a minute. 404 while the
// shop has compare switched off, like /compare (Theme & layout, issue 1426).

const HEADERS = { "Cache-Control": "public, max-age=60, s-maxage=60" };
const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(req: NextRequest) {
  if (!(await themeFlags()).compare) {
    return NextResponse.json({ products: [] }, { status: 404, headers: NO_STORE });
  }
  const ids = parseCompareIds(req.nextUrl.searchParams.get("ids") ?? undefined);
  try {
    return NextResponse.json({ products: await getCompareSummaries(ids) }, { headers: HEADERS });
  } catch (err) {
    // Backend down or slow: the tray shows the count without chips.
    console.error("compare summary failed", err);
    return NextResponse.json({ products: [] }, { status: 503, headers: NO_STORE });
  }
}
