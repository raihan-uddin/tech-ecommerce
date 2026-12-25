import { loginPath, safeNext } from "./paths.ts";

export type TokenState = "missing" | "bad" | "stale" | "ok";

export type Gate = {
  /** Call POST /auth/token/refresh before the page runs. */
  refresh: boolean;
  /** Drop a token that is not a staff JWT. */
  clear: boolean;
  redirect: string | null;
};

/**
 * Optimistic gate only. A well-formed cookie is not proof: the page still asks
 * GET /admin/me/permissions, and a refusal clears the cookie.
 */
export function gate(input: { pathname: string; search: string; token: TokenState }): Gate {
  const { pathname, token } = input;
  if (isSessionRoute(pathname)) return { refresh: false, clear: false, redirect: null };

  const api = pathname.startsWith("/api/");
  if (token === "missing" || token === "bad") {
    return {
      refresh: false,
      clear: token === "bad",
      redirect: api
        ? null
        : token === "missing" && pathname === "/login"
          ? null
          : loginTarget(input),
    };
  }

  if (pathname === "/login") {
    return { refresh: false, clear: false, redirect: nextFrom(input.search) };
  }
  return { refresh: token === "stale", clear: false, redirect: null };
}

function isSessionRoute(pathname: string): boolean {
  return (
    pathname === "/api/session" ||
    pathname === "/api/session/logout" ||
    pathname === "/api/session/clear"
  );
}

function loginTarget(input: {
  pathname: string;
  search: string;
  token: TokenState;
}): string | null {
  if (input.pathname === "/login") return null;
  const next = input.pathname + (input.search && input.search !== "?" ? input.search : "");
  return loginPath(next);
}

function nextFrom(search: string): string {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  return safeNext(params.get("next"));
}
