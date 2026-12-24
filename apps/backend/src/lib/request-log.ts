import { createRequire } from "node:module";

type Req = {
  originalUrl?: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
};
type Morgan = { token(name: string, read: (req: Req) => string | undefined): unknown };

const specifier: string = "@technova/clients/private-paths";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { maskAddress } = require(specifier) as { maskAddress(address: string): string };

/** The logger Medusa writes its request log with: its own copy, not a dependency of ours. */
export const requestLogger = () =>
  createRequire(require.resolve("@medusajs/framework/http"))("morgan") as Morgan;

/**
 * Medusa's request log writes each request's address and referrer. Both are written without the
 * query string and private path parts (`maskAddress`), for every request, the admin's pages too.
 * Only the log changes: `req.originalUrl` stays as sent, because guards read it.
 */
export function maskRequestLog(morgan = requestLogger()) {
  const masked = (address: string | string[] | undefined) =>
    address === undefined ? undefined : maskAddress(String(address));
  morgan.token("url", (req) => masked(req.originalUrl || req.url));
  morgan.token("referrer", (req) => masked(req.headers.referer ?? req.headers.referrer));
}
