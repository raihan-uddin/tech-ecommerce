import "server-only";
import Medusa from "@medusajs/js-sdk";
import { backendPath } from "./backend-path.ts";
import { serverEnv } from "./env.ts";
import { UNAVAILABLE_DIGEST } from "./unavailable.ts";

let sdk: Medusa | undefined;

/** Medusa Store API client (JS SDK) with the installation's publishable key. Server-side only. */
export function medusa(): Medusa {
  if (!sdk) {
    const env = serverEnv();
    sdk = new Medusa({
      baseUrl: env.MEDUSA_BACKEND_URL,
      publishableKey: env.MEDUSA_PUBLISHABLE_KEY,
      debug: false,
    });
    // Every SDK call, its own `store.*` methods included, sends its request with this function.
    const { client } = sdk;
    const send = client.fetch.bind(client);
    client.fetch = async (input, init) => {
      try {
        return await send(typeof input === "string" ? backendPath(input) : input, init);
      } catch (err) {
        // No answer: the error page then says that the shop is unavailable.
        if (err instanceof TypeError) Object.assign(err, { digest: UNAVAILABLE_DIGEST });
        throw err;
      }
    };
  }
  return sdk;
}
