"use client";

import { Button, Input } from "@technova/ui";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { knownError } from "../lib/messages.ts";
import { safeNext } from "../lib/paths.ts";
import { useReady } from "./use-ready.ts";

export function LoginForm({
  initialError,
  nextPath,
}: {
  initialError: string | null;
  nextPath: string | null;
}) {
  const router = useRouter();
  const ready = useReady();
  const [error, setError] = useState(initialError);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") ?? "");
    const password = String(form.get("password") ?? "");
    setPending(true);
    setError(null);
    try {
      const res = await fetch("/api/session", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ email, password, next: nextPath }),
      });
      const body: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        const message =
          body && typeof body === "object"
            ? knownError((body as { error?: unknown }).error)
            : knownError(null);
        setError(message);
        return;
      }
      const next =
        body && typeof body === "object" && typeof (body as { next?: unknown }).next === "string"
          ? (body as { next: string }).next
          : "/";
      router.push(safeNext(next));
      router.refresh();
    } catch {
      setError(knownError(null));
    } finally {
      setPending(false);
    }
  }

  // method="post" and the button that waits for the script: the fields never go into the address.
  return (
    <form method="post" onSubmit={onSubmit} className="mt-6 flex flex-col gap-4">
      <Input label="Email" name="email" type="email" autoComplete="username" size="lg" required />
      <Input
        label="Password"
        name="password"
        type="password"
        autoComplete="current-password"
        size="lg"
        required
      />
      {error ? (
        <p role="alert" className="text-caption text-status-danger-text">
          {error}
        </p>
      ) : null}
      <Button type="submit" variant="primary" size="xl" block disabled={!ready} loading={pending}>
        Sign in
      </Button>
    </form>
  );
}
