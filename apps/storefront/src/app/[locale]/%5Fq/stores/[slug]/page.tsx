// A showroom whose slug the proxy does not know, rendered per request (lib/query-route.ts
// `contentRoutePath`, issue 1484): a made-up slug is never an ISR entry. The cached route is
// app/[locale]/stores/[slug].
export const dynamic = "force-dynamic";

export { default, generateMetadata } from "../../../stores/[slug]/page.tsx";
