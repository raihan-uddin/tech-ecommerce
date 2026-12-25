import "server-only";
import { serverEnv } from "./env.ts";

/** Never part of a Store API path the storefront builds: ids are checked, text is encoded. */
const ODD = /\.\.|\/\/|\\|%2e|%2f|%5c|[\s#]|\/\.(?:\/|$)/i;

/** The backend path as it was meant, or an error: the last check of every request. */
export function backendPath(path: string): string {
  if (!path.startsWith("/") || ODD.test(path.split("?")[0]!)) {
    throw new Error("Not a backend path");
  }
  return path;
}

/** The address of a backend path, for the calls that do not go through the SDK. */
export const backendUrl = (path: string) =>
  serverEnv().MEDUSA_BACKEND_URL.replace(/\/$/, "") + backendPath(path);
