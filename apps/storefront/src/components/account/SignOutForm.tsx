"use client";

import type { ReactNode } from "react";
import { signOut } from "../../lib/actions/auth.ts";
import { clearRecentSearches } from "../../lib/recent-searches.ts";
import { ActionForm } from "../ActionForm.tsx";

/** Sign out: the server ends the session and its cookies; the recent searches are only here. */
export function SignOutForm({
  next,
  className,
  children,
}: {
  next: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <ActionForm action={signOut} onSubmit={clearRecentSearches} className={className}>
      <input type="hidden" name="next" value={next} />
      {children}
    </ActionForm>
  );
}
