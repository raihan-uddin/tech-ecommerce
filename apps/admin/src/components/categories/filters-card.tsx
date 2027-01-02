"use client";

import { Button, cx, Modal, Select, Toggle } from "@technova/ui";
import { IconChevronDown, IconTrash } from "@technova/ui/icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import {
  DISPLAYS,
  filterName,
  filtersPath,
  filterWritePath,
  reordered,
  type Attribute,
  type CategoryFilter,
  type Display,
} from "../../lib/categories.ts";
import { CATEGORIES } from "../../lib/messages.ts";
import { pressedTwice } from "../../lib/one-click.ts";
import { readAgain } from "../../lib/read-again.ts";
import { QueryView } from "../screen-state.tsx";
import { Card } from "../ui/index.ts";
import { Grip, IconButton } from "./icon-button.tsx";
import { SaveError } from "./save-error.tsx";
import { useFocusAfter } from "./use-focus-after.ts";

const T = CATEGORIES.filters;

type Change =
  | { attribute_id: string; is_facet?: boolean; display?: Display }
  | { order: string[]; expected_order: string[] }
  | { add: string }
  | { remove: string };

/** The category's filters in their order; each change is saved at once (A06 "Filter attributes"). */
export function FiltersCard({ id, canEdit }: { id: string; canEdit: boolean }) {
  const key = ["category-filters", id];
  const query = useQuery({
    queryKey: key,
    queryFn: () => adminFetch<{ attributes: CategoryFilter[] }>(filtersPath(id)),
  });
  return (
    <Card title={T.title}>
      <p className="text-body-sm text-fg-secondary">{T.help}</p>
      <QueryView query={query}>
        {(data) => <Filters id={id} queryKey={key} read={data} canEdit={canEdit} />}
      </QueryView>
    </Card>
  );
}

const arrowId = (id: string, way: "up" | "down") => `filter-${way}-${id}`;
const removeId = (id: string) => `filter-remove-${id}`;
const ADD_ID = "filter-add";

function Filters({
  id,
  queryKey,
  read,
  canEdit,
}: {
  id: string;
  queryKey: string[];
  read: { attributes: CategoryFilter[] };
  canEdit: boolean;
}) {
  const rows = read.attributes;
  const qc = useQueryClient();
  const all = useQuery({
    queryKey: ["attributes"],
    queryFn: () => adminFetch<{ attributes: Attribute[] }>("/admin/attributes"),
    enabled: canEdit,
  });
  const [removing, setRemoving] = useState<CategoryFilter | null>(null);
  const [said, setSaid] = useState("");
  const [drag, setDrag] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const change = useMutation({
    mutationFn: ({ body }: { body: Change; focus?: string[] }) =>
      adminFetch(filterWritePath(id), { method: "POST", body }),
    // Saved or refused: the list as it is now.
    onSettled: async (_data, _error, { focus = [] }) => {
      setRemoving(null);
      await readAgain(qc, queryKey);
      focusAfter.current = focus;
    },
  });
  const busy = change.isPending;
  // Not `disabled` while saving: the switch or list would lose the keyboard's place.
  const save = (body: Change, focus?: string[]) => {
    if (!busy) change.mutate({ body, focus });
  };
  const focusAfter = useFocusAfter(queryKey, read, !busy && !removing);

  const ids = rows.map((r) => r.id);
  const place = (from: number, to: number, arrow?: string) => {
    if (from === to) return;
    const name = filterName(rows[from]!);
    change.mutate(
      {
        body: { order: reordered(ids, from, to), expected_order: ids },
        focus: arrow ? [arrow] : [],
      },
      { onSuccess: () => setSaid(T.moved(name, to + 1, ids.length)) },
    );
  };
  // Its row goes: on at the next one, else the one before it, else where one is added.
  const remove = (gone: string) => {
    const at = ids.indexOf(gone);
    const next = [gone, ids[at + 1], ids[at - 1]].filter((i) => i !== undefined);
    change.mutate({ body: { remove: gone }, focus: [...next.map(removeId), ADD_ID] });
  };
  const unused = (all.data?.attributes ?? []).filter((a) => !ids.includes(a.id));
  return (
    <>
      <SaveError error={change.error} />
      {rows.length ? null : <p className="text-body text-fg-secondary">{T.empty}</p>}
      <ol className="flex flex-col divide-y divide-line-default" aria-label={T.title}>
        {rows.map((row, i) => {
          const name = filterName(row);
          const shown = row.category.is_facet;
          return (
            <li
              key={row.id}
              data-testid={`filter-${row.key}`}
              draggable={canEdit && !busy}
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = "move";
                setDrag(i);
              }}
              onDragEnd={() => {
                setDrag(null);
                setOver(null);
              }}
              onDragOver={(e) => {
                if (drag === null) return;
                e.preventDefault();
                if (over !== i) setOver(i);
              }}
              onDrop={(e) => {
                if (drag === null) return;
                e.preventDefault();
                place(drag, i);
              }}
              className={cx(
                "flex flex-wrap items-center gap-x-3 gap-y-1 py-2",
                drag !== null && over === i && drag !== i && "bg-brand-primary-soft",
                drag === i && "opacity-50",
              )}
            >
              {canEdit ? <Grip /> : null}
              <span className="min-w-24 flex-1 text-body font-medium break-words text-fg-primary">
                {name}
              </span>
              {canEdit ? (
                <>
                  <Toggle
                    label={<span className="sr-only">{T.on(name)}</span>}
                    checked={shown}
                    aria-disabled={busy || undefined}
                    onChange={(e) => {
                      // A checkbox changes with a click, from the keyboard too.
                      if (pressedTwice(e.nativeEvent as MouseEvent, e.currentTarget)) return;
                      save({ attribute_id: row.id, is_facet: e.target.checked });
                    }}
                  />
                  <Select
                    variant="inline"
                    hideLabel
                    label={T.display(name)}
                    value={row.category.display}
                    aria-disabled={busy || undefined}
                    onChange={(e) =>
                      save({ attribute_id: row.id, display: e.target.value as Display })
                    }
                    options={DISPLAYS.map((d) => ({ value: d, label: T.displays[d] }))}
                  />
                  <span className="flex shrink-0 items-center">
                    <IconButton
                      id={arrowId(row.id, "up")}
                      label={T.up(name)}
                      off={busy || i === 0}
                      onClick={() => place(i, i - 1, arrowId(row.id, "up"))}
                    >
                      <IconChevronDown size={16} className="rotate-180" />
                    </IconButton>
                    <IconButton
                      id={arrowId(row.id, "down")}
                      label={T.down(name)}
                      off={busy || i === rows.length - 1}
                      onClick={() => place(i, i + 1, arrowId(row.id, "down"))}
                    >
                      <IconChevronDown size={16} />
                    </IconButton>
                    <IconButton
                      id={removeId(row.id)}
                      label={T.remove(name)}
                      off={busy}
                      onClick={() => setRemoving(row)}
                    >
                      <IconTrash size={16} />
                    </IconButton>
                  </span>
                </>
              ) : (
                <span className="text-body-sm text-fg-secondary">
                  {shown ? T.displays[row.category.display] : T.hidden}
                </span>
              )}
            </li>
          );
        })}
      </ol>
      {canEdit && unused.length ? (
        <Select
          id={ADD_ID}
          label={T.add}
          value=""
          placeholder={T.choose}
          aria-disabled={busy || undefined}
          onChange={(e) =>
            e.target.value && save({ add: e.target.value }, [ADD_ID, removeId(e.target.value)])
          }
          options={unused.map((a) => ({ value: a.id, label: filterName(a) }))}
        />
      ) : null}
      <p role="status" className="sr-only">
        {said}
      </p>
      {removing ? (
        <Modal
          open
          onClose={() => setRemoving(null)}
          title={T.ask.title(filterName(removing))}
          closeLabel={T.ask.close}
          footer={
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="secondary" onClick={() => setRemoving(null)}>
                {T.ask.cancel}
              </Button>
              <Button disabled={busy} onClick={() => remove(removing.id)}>
                {T.ask.confirm}
              </Button>
            </div>
          }
        >
          <p className="text-body text-fg-primary">{T.ask.body}</p>
        </Modal>
      ) : null}
    </>
  );
}
