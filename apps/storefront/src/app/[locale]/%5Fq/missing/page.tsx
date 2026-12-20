import { notFound } from "next/navigation";

// A dotted path no file answers (/wp-login.php, /.env, /en/guides/x.php), rewritten here by
// next.config.ts (lib/dotted-paths.ts, issue 1486): the shop's 404, rendered per request, so a
// scanner's probe is never an ISR entry.
export const dynamic = "force-dynamic";

export default function Missing(): never {
  notFound();
}
