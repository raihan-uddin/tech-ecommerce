import { FetchError } from "@medusajs/js-sdk";

/**
 * The backend's "try again in a moment" (503 `try_again`, issue 1797): it cannot take cart changes
 * or orders right now, and nothing was changed or ordered. The next call would get the same answer.
 */
export const isTryAgain = (err: unknown) => err instanceof FetchError && err.status === 503;
