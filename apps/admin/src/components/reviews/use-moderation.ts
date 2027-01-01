"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@technova/ui";
import { useCallback, useState, type RefObject } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { REVIEWS as T } from "../../lib/messages.ts";
import { readAgain } from "../../lib/read-again.ts";
import { reviewError, type Write } from "../../lib/reviews.ts";

/** Every read of the screen is under this key: the lists, the tabs' counts, the blocked list. */
export const REVIEWS_KEY = ["reviews"] as const;

export type Action = {
  /** The card it was pressed on. */
  id: string;
  write: Write;
  /** What the toast says once it is saved. */
  done: string;
  /** Saved: the card drops what was typed, before the list is read again. */
  onSaved?: () => void;
};

/**
 * One action at a time: saved, or refused, the lists are read again before the next one starts, so
 * it goes out with the versions of now. A refusal for a change meanwhile is a toast (its card may be
 * gone from the list by then); any other is shown on the card.
 */
export function useModeration(list: RefObject<HTMLElement | null>) {
  const client = useQueryClient();
  const toast = useToast();
  const [problem, setProblem] = useState<{ id: string; text: string } | null>(null);
  const act = useMutation({
    mutationFn: ({ write }: Action) =>
      adminFetch(write.path, { method: write.method, body: write.body }),
    onMutate: () => setProblem(null),
    onSuccess: async (_answer, { done, onSaved }) => {
      toast({ variant: "success", message: done });
      onSaved?.();
      await readAgain(client, REVIEWS_KEY);
      keepPlace(list);
    },
    onError: async (err, { id }) => {
      const kind = reviewError(err);
      if (kind === "changed" || kind === "gone") {
        toast({ variant: "warning", message: T.errors[kind] });
      } else {
        setProblem({ id, text: T.errors[kind] });
      }
      if (kind !== "forbidden") await readAgain(client, REVIEWS_KEY);
    },
  });
  return { run: act.mutate, busy: act.isPending, problem };
}
export type Moderation = ReturnType<typeof useModeration>;

/** The card with the pressed button has left the list: the keyboard goes on from the list. */
export function keepPlace(list: RefObject<HTMLElement | null>) {
  setTimeout(() => {
    if (document.activeElement === document.body) list.current?.focus({ preventScroll: true });
  }, 0);
}

/**
 * The rows to show: the list's, and before them those with unsaved text that left it meanwhile (a
 * colleague dealt with them), so what was typed is not lost with the card.
 */
export function useHeld<Row extends { id: string }>(rows: readonly Row[]) {
  const [held, setHeld] = useState<ReadonlyMap<string, Row>>(new Map());
  const hold = useCallback((id: string, row: Row | null) => {
    setHeld((now) => {
      const next = new Map(now);
      if (row) next.set(id, row);
      else next.delete(id);
      return next;
    });
  }, []);
  const left = [...held.values()].filter((h) => !rows.some((r) => r.id === h.id));
  return {
    hold,
    shown: [
      ...left.map((row) => ({ row, gone: true })),
      ...rows.map((row) => ({ row, gone: false })),
    ],
  };
}
