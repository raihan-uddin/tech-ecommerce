// A guides listing page the proxy does not know, rendered per request (lib/query-route.ts
// `contentRoutePath`, issue 1484): a made-up page number is never an ISR entry. The cached route
// is app/[locale]/guides/page/[page].
export const dynamic = "force-dynamic";

export { default, generateMetadata } from "../../../../guides/page/[page]/page.tsx";
