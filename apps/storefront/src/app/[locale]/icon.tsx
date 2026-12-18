import { headers } from "next/headers";
import { iconResponse } from "../../lib/icon-response.tsx";

// 48×48 PNG favicon (also /favicon.ico): the published theme's square mark (issue 1423), else the
// client's favicon.svg. Drawn once per mark and cached, served with browser and edge caching; the
// page links carry the mark's version so browsers fetch it again (lib/icon-response.tsx).
export const size = { width: 48, height: 48 };
export const contentType = "image/png";
export const dynamic = "force-dynamic";

export default async function Icon() {
  return iconResponse("favicon", (await headers()).get("if-none-match"));
}
