// A guide type's listing page the proxy does not know, rendered per request (lib/query-route.ts
// `contentRoutePath`, issue 1484): a made-up type or page is never an ISR entry. The cached route
// is app/[locale]/guides/type/[type]/page/[page].
export const dynamic = "force-dynamic";

export {
  default,
  generateMetadata,
} from "../../../../../../guides/type/[type]/page/[page]/page.tsx";
