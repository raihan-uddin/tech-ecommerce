"use client";

import { IconChevronDown, IconUser } from "@technova/ui/icons";
import { useEffect, useId, useRef, useState } from "react";
import { SHELL } from "../lib/messages.ts";
import { SignOut } from "./sign-out.tsx";

/** The signed-in person: their role and Sign out, in a small popover (disclosure pattern). */
export function UserMenu({ role }: { role: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointer(e: PointerEvent) {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
    }
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={root} className="relative shrink-0">
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-11 items-center gap-1.5 rounded-full bg-surface-card py-1.5 pr-3 pl-1.5 text-fg-primary shadow-float transition-shadow hover:shadow-dropdown hover:ring-1 hover:ring-line-default focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
      >
        <span className="inline-flex size-8 items-center justify-center rounded-full bg-brand-primary-soft text-brand-primary-text">
          <IconUser size={16} />
        </span>
        <span className="sr-only">{SHELL.user.button}</span>
        <IconChevronDown size={14} className="text-fg-muted" />
      </button>
      <div
        id={id}
        hidden={!open}
        className="absolute top-full right-0 z-40 mt-2 flex w-64 flex-col gap-3 rounded-2xl border border-line-default bg-surface-card p-4 shadow-dropdown"
      >
        <p className="text-body-sm text-fg-secondary">{SHELL.user.role(role)}</p>
        <SignOut />
      </div>
    </div>
  );
}
