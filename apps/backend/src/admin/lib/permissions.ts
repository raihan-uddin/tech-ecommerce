import { useQuery } from "@tanstack/react-query";
import { apiGet } from "./sdk";

export type MyPermissions = { role: string | null; permissions: string[] };

/** True when every key is granted. Hiding only: the server enforces every route (#284). */
export function hasAll(me: MyPermissions | undefined, ...keys: string[]): boolean {
  if (!me) return false;
  const granted = new Set(me.permissions);
  return keys.every((k) => granted.has(k));
}

export function hasAny(me: MyPermissions | undefined, ...keys: string[]): boolean {
  return !!me && keys.some((k) => me.permissions.includes(k));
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
