import { headers } from "next/headers";
import { iconResponse } from "../../lib/icon-response.tsx";

// Apple touch icon: the published theme's square mark (issue 1423), else the client's
// favicon.svg, on the card colour. Drawn once per mark and cached (lib/icon-response.tsx).
export const size = { width: 180, height: 180 };
export const contentType = "image/png";
export const dynamic = "force-dynamic";

export default async function AppleIcon() {
  return iconResponse("apple", (await headers()).get("if-none-match"));
}
