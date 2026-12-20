// A guide type's listing the proxy does not know, rendered per request (lib/query-route.ts
// `contentRoutePath`, issue 1484): a made-up type is never an ISR entry. The cached route is
// app/[locale]/guides/type/[type]/(hub).
export const dynamic = "force-dynamic";

export { default, generateMetadata } from "../../../../../guides/type/[type]/(hub)/page.tsx";
