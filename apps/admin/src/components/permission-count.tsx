"use client";

import { useQuery } from "@tanstack/react-query";
import { adminFetch } from "../lib/admin-fetch.ts";
import { rightsInWords, roleName } from "../lib/access.ts";
import { HOME, NO_PERMISSIONS } from "../lib/messages.ts";
import { QueryView } from "./screen-state.tsx";
import { Card } from "./ui/card.tsx";
import { StatTile } from "./ui/stat-tile.tsx";

type Me = { role: string; permissions: string[] };

/**
 * Home's "Your access": the role by its name, and "What you can do" opens the list of its rights
 * in plain words (issue 2400), as the API says now. Read-only.
 */
export function PermissionCount() {
  const query = useQuery({
    queryKey: ["me"],
    queryFn: () => adminFetch<Me>("/admin/me/permissions"),
  });
  return (
    <Card title={HOME.access.title}>
      <QueryView query={query} isEmpty={(me) => me.permissions.length === 0} empty={NO_PERMISSIONS}>
        {(me) => (
          <div className="flex flex-col gap-3">
            <StatTile label={HOME.access.role} value={roleName(me.role)} />
            <details>
              <summary className="w-fit cursor-pointer rounded-sm text-body font-medium text-brand-primary-text underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring">
                {HOME.access.rights}
              </summary>
              <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 text-body-sm text-fg-secondary">
                {rightsInWords(me.permissions).map((right) => (
                  <li key={right}>{right}</li>
                ))}
              </ul>
            </details>
          </div>
        )}
      </QueryView>
    </Card>
  );
}
