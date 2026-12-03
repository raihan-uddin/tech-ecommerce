import type { Instrumentation } from "next";
import { reportError } from "./lib/error-tracking.ts";

// Runs once when the Next.js server starts. Node-only checks live in instrumentation-node.ts.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") await import("./instrumentation-node.ts");
}

// Errors thrown while rendering a page or running a route handler, server action or the proxy
// go to error tracking (issue 30): the route pattern only, never the URL, headers or cookies.
export const onRequestError: Instrumentation.onRequestError = (error, _request, context) => {
  void reportError(error, {
    app: "storefront",
    route: context.routePath,
    kind: context.routeType,
  });
};
