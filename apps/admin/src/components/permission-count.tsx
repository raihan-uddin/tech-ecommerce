"use client";

import { useQuery } from "@tanstack/react-query";
import { adminFetch } from "../lib/admin-fetch.ts";
import { HOME, NO_PERMISSIONS } from "../lib/messages.ts";
import { QueryView } from "./screen-state.tsx";
import { Card } from "./ui/card.tsx";
import { StatTile } from "./ui/stat-tile.tsx";

type Me = { role: string; permissions: string[] };

/** Home's "Your access": the role and how many rights it has, as the API says now. */
export function PermissionCount() {
  const query = useQuery({
    queryKey: ["me"],
    queryFn: () => adminFetch<Me>("/admin/me/permissions"),
  });
  return (
    <Card title={HOME.access.title}>
      <QueryView query={query} isEmpty={(me) => me.permissions.length === 0} empty={NO_PERMISSIONS}>
        {(me) => (
          <div className="grid grid-cols-2 gap-3">
            <StatTile label={HOME.access.role} value={me.role} />
            <StatTile label={HOME.access.permissions} value={me.permissions.length} />
          </div>
        )}
      </QueryView>
    </Card>
  );
}
