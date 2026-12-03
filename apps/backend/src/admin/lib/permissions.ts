import { useQuery } from "@tanstack/react-query";
import { apiGet } from "./sdk";

export type MyPermissions = {
  role: string | null;
  permissions: string[];
  /** Menu links this role cannot open; missing from a server older than this screen. */
  hidden_menu?: string[];
};

/** True when every key is granted. Hiding only: the server enforces every route (#284). */
export function hasAll(me: MyPermissions | undefined, ...keys: string[]): boolean {
  if (!me) return false;
  const granted = new Set(me.permissions);
  return keys.every((k) => granted.has(k));
}

export function hasAny(me: MyPermissions | undefined, ...keys: string[]): boolean {
  return !!me && keys.some((k) => me.permissions.includes(k));
}

/**
 * CSS that hides the menu links a role cannot open (`hidden_menu`), so staff are not offered a
 * page that only says "no access". The dashboard has no setting for this, so the links are
 * matched by their address; with a nested menu the whole group goes with its parent link.
 */
export function menuCss(hidden: string[] | undefined): string {
  const safe = (hidden ?? []).filter((h) => /^\/[a-z0-9/-]+$/.test(h));
  if (!safe.length) return "";
  return (
    safe
      .flatMap((h) => {
        const a = `a[href="/app${h}"]`;
        // The dashboard draws each link as <div|li> → <div> → <a>.
        return [a, `:is(div, li):has(> div > ${a})`];
      })
      .join(",") + "{display:none!important}"
  );
}

/** The signed-in staff member's role and keys (`GET /admin/me/permissions`). */
export function usePermissions() {
  const { data, isLoading } = useQuery({
    queryKey: ["me-permissions"],
    queryFn: () => apiGet<MyPermissions>("/admin/me/permissions"),
    staleTime: 60_000,
  });
  return {
    me: data,
    isLoading,
    can: (...keys: string[]) => hasAll(data, ...keys),
    canAny: (...keys: string[]) => hasAny(data, ...keys),
  };
}
