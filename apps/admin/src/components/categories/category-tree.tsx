"use client";

import { cx, formatNumber } from "@technova/ui";
import { IconChevronDown, IconChevronRight } from "@technova/ui/icons";
import { useState } from "react";
import {
  childrenOf,
  isShown,
  newParents,
  type Counts,
  type TreeCategory,
} from "../../lib/categories.ts";
import { CATEGORIES } from "../../lib/messages.ts";
import { Grip, IconButton } from "./icon-button.tsx";

const T = CATEGORIES.tree;

/** The id of a row's arrow, which gets the focus back after its row moved. */
export const arrowId = (id: string, way: "up" | "down") => `category-${way}-${id}`;

/** The id of a row's "Move", which gets the focus after its category went to another place. */
export const moveId = (id: string) => `category-move-${id}`;

type Props = {
  tree: readonly TreeCategory[];
  counts: Counts | undefined;
  /** The open category. */
  openId: string | null;
  onOpen: (id: string) => void;
  /** Reorder is on: each row has a grip, arrows and "Move". */
  reordering: boolean;
  /** A move is being saved: no second one meanwhile. */
  busy: boolean;
  onPlace: (id: string, position: number, focus?: string) => void;
  onMoveAway: (id: string) => void;
};

/** A06's category tree: every category with its product count, main ones in bold. */
export function CategoryTree(props: Props) {
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const toggle = (id: string) =>
    setClosed((now) => {
      const next = new Set(now);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const drop = () => {
    setDrag(null);
    setOver(null);
  };
  return (
    <Level {...props} parent={null} {...{ closed, toggle, drag, setDrag, over, setOver, drop }} />
  );
}

function Level({
  parent,
  ...p
}: Props & {
  parent: string | null;
  closed: ReadonlySet<string>;
  toggle: (id: string) => void;
  drag: string | null;
  setDrag: (id: string) => void;
  over: string | null;
  setOver: (id: string | null) => void;
  drop: () => void;
}) {
  const rows = childrenOf(p.tree, parent);
  const top = parent === null;
  return (
    <ul
      className={cx("flex flex-col gap-0.5", !top && "ml-4 border-l border-line-default pl-2")}
      aria-label={top ? T.title : undefined}
    >
      {rows.map((c, i) => {
        const below = childrenOf(p.tree, c.id).length > 0;
        const isClosed = p.closed.has(c.id);
        const isOpen = p.openId === c.id;
        // Dropping works among the same siblings; another parent is a move with a question.
        const takes = p.drag !== null && p.drag !== c.id && rows.some((r) => r.id === p.drag);
        const count = p.counts?.[c.id]?.total;
        return (
          <li key={c.id}>
            <div
              data-testid={`category-${c.handle}`}
              draggable={p.reordering && !p.busy}
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = "move";
                p.setDrag(c.id);
              }}
              onDragEnd={p.drop}
              onDragOver={(e) => {
                if (!takes) return;
                e.preventDefault();
                if (p.over !== c.id) p.setOver(c.id);
              }}
              onDrop={(e) => {
                if (!takes) return;
                e.preventDefault();
                p.onPlace(p.drag!, i);
                p.drop();
              }}
              className={cx(
                "flex min-h-10 items-center gap-1 rounded-xl pr-2 pl-1",
                isOpen ? "bg-brand-primary-soft" : "hover:bg-surface-page",
                takes && p.over === c.id && "outline-2 outline-brand-primary",
                p.drag === c.id && "opacity-50",
              )}
            >
              {p.reordering ? <Grip /> : null}
              {below ? (
                <button
                  type="button"
                  aria-expanded={!isClosed}
                  aria-label={T.toggle(c.name)}
                  onClick={() => p.toggle(c.id)}
                  className="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-fg-secondary hover:text-fg-primary focus-visible:outline-2 focus-visible:outline-focus-ring"
                >
                  {isClosed ? <IconChevronRight size={16} /> : <IconChevronDown size={16} />}
                </button>
              ) : (
                <span aria-hidden className="w-6 shrink-0" />
              )}
              <button
                type="button"
                aria-current={isOpen ? "true" : undefined}
                onClick={() => p.onOpen(c.id)}
                className="flex min-w-0 flex-1 items-center gap-2 self-stretch rounded-lg text-left text-body text-fg-primary focus-visible:outline-2 focus-visible:outline-focus-ring"
              >
                <span className={cx("min-w-0 break-words", top && "font-semibold")}>{c.name}</span>
                {isShown(p.tree, c.id) ? null : (
                  <span className="shrink-0 rounded-full bg-surface-tile px-2 py-0.5 text-caption text-fg-secondary">
                    {T.hidden}
                  </span>
                )}
                {count === undefined || p.reordering ? null : (
                  <span
                    title={T.countHelp}
                    className="ml-auto shrink-0 text-body-sm text-fg-secondary tabular-nums"
                  >
                    <span aria-hidden>{formatNumber(count)}</span>
                    <span className="sr-only">{T.products(formatNumber(count))}</span>
                  </span>
                )}
              </button>
              {p.reordering ? (
                <span className="flex shrink-0 items-center">
                  <IconButton
                    id={arrowId(c.id, "up")}
                    label={T.up(c.name)}
                    off={p.busy || i === 0}
                    onClick={() => p.onPlace(c.id, i - 1, arrowId(c.id, "up"))}
                  >
                    <IconChevronDown size={16} className="rotate-180" />
                  </IconButton>
                  <IconButton
                    id={arrowId(c.id, "down")}
                    label={T.down(c.name)}
                    off={p.busy || i === rows.length - 1}
                    onClick={() => p.onPlace(c.id, i + 1, arrowId(c.id, "down"))}
                  >
                    <IconChevronDown size={16} />
                  </IconButton>
                  {newParents(p.tree, c.id).length ? (
                    <button
                      type="button"
                      id={moveId(c.id)}
                      aria-label={T.moveLabel(c.name)}
                      aria-disabled={p.busy || undefined}
                      onClick={() => !p.busy && p.onMoveAway(c.id)}
                      className="rounded-full px-2 py-1 text-body-sm font-semibold text-brand-primary-text hover:bg-brand-primary-soft focus-visible:outline-2 focus-visible:outline-focus-ring"
                    >
                      {T.move}
                    </button>
                  ) : null}
                </span>
              ) : null}
            </div>
            {below && !isClosed ? <Level {...p} parent={c.id} /> : null}
          </li>
        );
      })}
    </ul>
  );
}
