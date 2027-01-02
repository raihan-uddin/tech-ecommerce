"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@technova/ui";
import { useEffect, useState, type RefObject } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { REVIEWS as T } from "../../lib/messages.ts";
import { oneClick } from "../../lib/one-click.ts";
import { readAgain } from "../../lib/read-again.ts";
import { pillClass } from "../ui/index.ts";
import {
  reviewError,
  withHeld,
  type Held,
  type ReviewError,
  type Write,
} from "../../lib/reviews.ts";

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
  /** The refusal that means a colleague did the same already, and what to say then. */
  already?: { kind: ReviewError; text: string };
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
    onError: async (err, { id, already }) => {
      const kind = reviewError(err);
      if (kind === already?.kind) {
        toast({ variant: "warning", message: already.text });
      } else if (kind === "changed" || kind === "gone") {
        toast({ variant: "warning", message: T.errors[kind] });
      } else {
        setProblem({ id, text: T.errors[kind] });
      }
      if (kind !== "forbidden" && kind !== "session") await readAgain(client, REVIEWS_KEY);
    },
  });
  return { run: act.mutate, busy: act.isPending, problem };
}
export type Moderation = ReturnType<typeof useModeration> & {
  /** The cards have just changed (`useSettling`). */
  settling: boolean;
};

/** The card with the pressed button has left the list: the keyboard goes on from the list. */
export function keepPlace(list: RefObject<HTMLElement | null>) {
  setTimeout(() => {
    if (document.activeElement === document.body) list.current?.focus({ preventScroll: true });
  }, 0);
}

/** How long the buttons wait after other cards came on the screen. */
const SETTLE_MS = 500;

/**
 * True while the cards, or what is on them, have just changed: a second click or Enter meant for
 * what was there before must not act on it unread.
 */
export function useSettling(rows: readonly { id: string; updated_at: string }[]): boolean {
  const now = rows.map((r) => `${r.id} ${r.updated_at}`).join();
  const [settled, setSettled] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSettled(now), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [now]);
  return now !== settled;
}

const WAITS = "aria-disabled:cursor-not-allowed aria-disabled:opacity-50";

/**
 * A button that acts at once. While the cards settle it ignores the press, and is not `disabled`:
 * Tab would skip it. Nor does the second click of a double-click act.
 */
export const pressProps = (
  settling: boolean,
  variant: Parameters<typeof pillClass>[0],
  run?: () => void,
) => ({
  className: pillClass(variant, WAITS),
  "aria-disabled": settling || undefined,
  ...(run
    ? {
        onClick: oneClick(() => {
          if (!settling) run();
        }),
      }
    : {}),
});

/** The rows to draw (`withHeld`), and how a card tells that it has unsaved text. */
export function useHeld<Row extends { id: string }>(rows: readonly Row[]) {
  const [held, setHeld] = useState<readonly Held<Row>[]>([]);
  const shown = withHeld(rows, held);
  return {
    shown,
    hold: (id: string, row: Row | null) => {
      const ids = shown.map((s) => s.row.id);
      setHeld((now) => [
        ...now.filter((h) => h.row.id !== id),
        ...(row ? [{ row, before: ids.slice(0, ids.indexOf(id)) }] : []),
      ]);
    },
  };
}
