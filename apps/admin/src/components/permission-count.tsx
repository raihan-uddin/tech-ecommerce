"use client";

import { useQuery } from "@tanstack/react-query";

type Me = { permissions: string[] };

export function PermissionCount() {
  const query = useQuery({
    queryKey: ["me"],
    queryFn: async (): Promise<Me> => {
      const res = await fetch("/api/me", { headers: { accept: "application/json" } });
      if (!res.ok) throw new Error(String(res.status));
      return (await res.json()) as Me;
    },
  });
  if (query.isPending) return <p className="text-body-sm text-fg-muted">Checking permissions…</p>;
  if (query.isError || !query.data) {
    return (
      <p role="alert" className="text-body-sm text-status-danger-text">
        Permissions could not be loaded.
      </p>
    );
  }
  return (
    <p className="text-body text-fg-primary">
      Permissions <span>{query.data.permissions.length}</span>
    </p>
  );
}
