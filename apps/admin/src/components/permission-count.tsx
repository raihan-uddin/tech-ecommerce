"use client";

import { useQuery } from "@tanstack/react-query";
import { adminFetch } from "../lib/admin-fetch.ts";
import { NO_PERMISSIONS } from "../lib/messages.ts";
import { QueryView } from "./screen-state.tsx";

type Me = { permissions: string[] };

export function PermissionCount() {
  const query = useQuery({
    queryKey: ["me"],
    queryFn: () => adminFetch<Me>("/admin/me/permissions"),
  });
  return (
    <QueryView query={query} isEmpty={(me) => me.permissions.length === 0} empty={NO_PERMISSIONS}>
      {(me) => (
        <p className="text-body text-fg-primary">
          Permissions <span>{me.permissions.length}</span>
        </p>
      )}
    </QueryView>
  );
}
