import { NextResponse, type NextRequest } from "next/server";
import { parseCompareIds } from "../../../lib/compare.ts";
import { getCompareSummaries } from "../../../lib/data/products.ts";

// GET /api/compare?ids=a,b (issue 152): name and categories of the products in the browser's
// compare list, for the docked compare tray's chips and its mixed-categories warning. The same
// answer for everyone (nothing reads a cookie), so the edge may keep it a minute.

const HEADERS = { "Cache-Control": "public, max-age=60, s-maxage=60" };

export async function GET(req: NextRequest) {
  const ids = parseCompareIds(req.nextUrl.searchParams.get("ids") ?? undefined);
  try {
    return NextResponse.json({ products: await getCompareSummaries(ids) }, { headers: HEADERS });
  } catch (err) {
    // Backend down: the tray shows the count without chips.
    console.error("compare summary failed", err);
    return NextResponse.json(
      { products: [] },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
