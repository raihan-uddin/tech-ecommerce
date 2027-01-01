"use client";

import { Alert, Button, Modal, Select } from "@technova/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError } from "../../lib/api-state.ts";
import {
  addressAfter,
  addressOf,
  CATEGORIES_KEY,
  childrenOf,
  countBelow,
  COUNTS_PATH,
  detailsErrors,
  moveBody,
  movePath,
  newParents,
  TREE_KEY,
  TREE_PATH,
  type CategoryDetail,
  type CategoryRights,
  type Counts,
  type DetailsErrors,
  type TreeCategory,
} from "../../lib/categories.ts";
import { CATEGORIES as T } from "../../lib/messages.ts";
import { readAgain } from "../../lib/read-again.ts";
import { confirmLeave } from "../product/use-leave-warning.ts";
import { EmptyState, QueryView } from "../screen-state.tsx";
import { Card, PageHeader, pillClass, TextField, useToast } from "../ui/index.ts";
import { AddressChange } from "./address-change.tsx";
import { CategoryPanel } from "./category-panel.tsx";
import { arrowId, CategoryTree, moveId } from "./category-tree.tsx";
import { SaveError } from "./save-error.tsx";

const BASE = "/catalogue/categories";

/**
 * Catalogue → Categories & filters (issue 391, A06 143:775): the tree with its counts on the
 * left, the open category's cards beside it. The open category is in the address (`?category=`).
 */
export function CategoriesScreen({
  rights,
  storeHost,
}: {
  rights: CategoryRights;
  storeHost: string;
}) {
  const tree = useQuery({
    queryKey: TREE_KEY,
    queryFn: () => adminFetch<{ product_categories: TreeCategory[] }>(TREE_PATH),
  });
  const [reordering, setReordering] = useState(false);
  const [adding, setAdding] = useState(false);
  return (
    <main className="flex flex-col gap-4.5">
      <PageHeader
        title={T.title}
        meta={rights.edit || rights.text ? T.meta : T.readOnly}
        back={{ href: "/catalogue", label: T.back }}
        actions={
          rights.edit ? (
            <>
              <button
                type="button"
                aria-pressed={reordering}
                className={pillClass("secondary")}
                onClick={() => setReordering((on) => !on)}
              >
                {reordering ? T.reorderDone : T.reorder}
              </button>
              <button
                type="button"
                className={pillClass("primary")}
                onClick={() => setAdding(true)}
              >
                {T.add}
              </button>
            </>
          ) : null
        }
      />
      {tree.data?.product_categories.length ? (
        // Kept when a later read fails: the cards beside the tree may hold unsaved text.
        <>
          {tree.isError ? (
            <Alert
              variant="warning"
              live
              action={
                <Button variant="secondary" onClick={() => void tree.refetch()}>
                  {T.tree.oldAction}
                </Button>
              }
            >
              {T.tree.old}
            </Alert>
          ) : null}
          <Loaded
            tree={tree.data.product_categories}
            rights={rights}
            storeHost={storeHost}
            reordering={reordering}
          />
        </>
      ) : (
        <QueryView query={tree} isEmpty={() => true} empty={T.tree.empty}>
          {() => null}
        </QueryView>
      )}
      {adding ? (
        <AddCategory tree={tree.data?.product_categories ?? []} onClose={() => setAdding(false)} />
      ) : null}
    </main>
  );
}

/**
 * Opens another category. What is typed in a card is not carried over, so the usual question comes
 * first. The address is replaced, not pushed: Back leaves the screen, and asks there.
 */
function openCategory(id: string): boolean {
  if (!confirmLeave()) return false;
  window.history.replaceState(null, "", `${BASE}?category=${id}`);
  return true;
}

function Loaded({
  tree,
  rights,
  storeHost,
  reordering,
}: {
  tree: TreeCategory[];
  rights: CategoryRights;
  storeHost: string;
  reordering: boolean;
}) {
  const qc = useQueryClient();
  const counts = useQuery({
    queryKey: [...CATEGORIES_KEY, "counts"],
    queryFn: () => adminFetch<{ counts: Counts }>(COUNTS_PATH),
  });
  const asked = useSearchParams().get("category");
  const openId = asked ?? childrenOf(tree, null)[0]?.id ?? null;
  const current = tree.find((c) => c.id === openId);
  // Opened by a click here: the panel's heading gets the focus, which also brings it into view
  // where the panel is below the tree.
  const focusPanel = useRef(false);
  const heading = (el: HTMLHeadingElement | null) => {
    if (el && focusPanel.current) {
      focusPanel.current = false;
      el.focus();
    }
  };

  const [moving, setMoving] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const focusAfter = useRef<string[]>([]);
  const nameOf = (id: string | null) => tree.find((c) => c.id === id)?.name ?? "";

  const move = useMutation({
    mutationFn: ({ id, ...to }: { id: string; parent: string | null; position?: number }) =>
      adminFetch<{ siblings: string[] }>(movePath(id), {
        method: "POST",
        body: moveBody(tree, id, to),
      }),
    onSuccess: async ({ siblings }, { id, parent, position }) => {
      // Read before it is said: the row is then in its new place.
      await readAgain(qc, CATEGORIES_KEY);
      void qc.invalidateQueries({ queryKey: ["filter-pages"] });
      setSaid(
        position !== undefined
          ? T.tree.moved(nameOf(id), siblings.indexOf(id) + 1, siblings.length)
          : parent
            ? T.tree.movedTo(nameOf(id), nameOf(parent))
            : T.tree.movedTop(nameOf(id)),
      );
      setMoving(null);
    },
    // Refused because of a colleague, or the answer was lost: show the tree as it is.
    onError: async () => {
      setMoving(null);
      await readAgain(qc, CATEGORIES_KEY);
    },
  });
  // The row moved in the page, and its arrow or "Move" lost the focus with it: the first of these
  // ids that is there gets it.
  useEffect(() => {
    if (!focusAfter.current.length || move.isPending) return;
    const ids = focusAfter.current;
    ids
      .map((id) => document.getElementById(id))
      .find((el) => el !== null)
      ?.focus();
    focusAfter.current = [];
  }, [tree, move.isPending]);

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[--spacing(80)_minmax(0,1fr)] xl:grid-cols-[--spacing(90)_minmax(0,1fr)]">
      <Card title={T.tree.title}>
        {reordering ? <p className="text-body-sm text-fg-secondary">{T.reorderHelp}</p> : null}
        {counts.isError ? (
          <p role="alert" className="text-body-sm text-status-danger-text">
            {T.tree.noCounts}
          </p>
        ) : null}
        {move.error instanceof ApiError && move.error.status === 400 ? (
          <Alert variant="error" live>
            {T.errors.place}
          </Alert>
        ) : (
          <SaveError error={move.error} />
        )}
        <CategoryTree
          tree={tree}
          counts={counts.data?.counts}
          openId={openId}
          onOpen={(id) => {
            if (id === openId) return;
            focusPanel.current = true;
            if (!openCategory(id)) focusPanel.current = false;
          }}
          reordering={reordering && rights.edit}
          busy={move.isPending}
          onPlace={(id, position, focus) => {
            focusAfter.current = focus ? [focus] : [];
            const parent = tree.find((c) => c.id === id)?.parent_category_id ?? null;
            move.mutate({ id, parent, position });
          }}
          onMoveAway={(id) => {
            move.reset();
            setMoving(id);
          }}
        />
        <p role="status" className="sr-only">
          {said}
        </p>
      </Card>
      {current ? (
        <CategoryPanel
          key={current.id}
          id={current.id}
          tree={tree}
          rights={rights}
          storeHost={storeHost}
          headingRef={heading}
        />
      ) : (
        <EmptyState {...T.notFound} />
      )}
      {moving ? (
        <MoveCategory
          tree={tree}
          id={moving}
          pending={move.isPending}
          onMove={(parent) => {
            // The new main category's sub-categories can be closed: then its own arrow.
            focusAfter.current = [moveId(moving), ...(parent ? [arrowId(parent, "up")] : [])];
            move.mutate({ id: moving, parent });
          }}
          onClose={() => setMoving(null)}
        />
      ) : null}
    </div>
  );
}

/** Another parent: the page's address changes, so the dialog shows the old and the new one. */
function MoveCategory({
  tree,
  id,
  pending,
  onMove,
  onClose,
}: {
  tree: readonly TreeCategory[];
  id: string;
  pending: boolean;
  onMove: (parent: string | null) => void;
  onClose: () => void;
}) {
  const TOP = "top";
  const M = T.moveAsk;
  const places = newParents(tree, id);
  const onlyTop = places.length === 1 && places[0] === null;
  const [to, setTo] = useState(onlyTop ? TOP : "");
  const name = tree.find((c) => c.id === id)?.name ?? "";
  const parent = to === TOP ? null : to;
  return (
    <Modal
      open
      onClose={onClose}
      title={M.title(name)}
      closeLabel={M.close}
      size="lg"
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            {M.cancel}
          </Button>
          <Button disabled={!to || pending} onClick={() => onMove(parent)}>
            {M.confirm}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <Select
          label={M.to}
          value={to}
          {...(onlyTop ? {} : { placeholder: M.choose })}
          helper={onlyTop && childrenOf(tree, id).length ? M.onlyTop : undefined}
          onChange={(e) => setTo(e.target.value)}
          options={places.map((p) => ({
            value: p ?? TOP,
            label: p ? (tree.find((c) => c.id === p)?.name ?? p) : M.top,
          }))}
        />
        {to ? (
          <AddressChange
            from={addressOf(tree, id)}
            to={addressAfter(tree, id, { parent })}
            below={countBelow(tree, id)}
          />
        ) : null}
      </div>
    </Modal>
  );
}

/** A new category starts hidden, so its page is not in the shop before it is written. */
function AddCategory({ tree, onClose }: { tree: readonly TreeCategory[]; onClose: () => void }) {
  const A = T.adding;
  const qc = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState({ name: "", handle: "", parent: "" });
  const [errors, setErrors] = useState<DetailsErrors>({});
  const add = useMutation({
    mutationFn: () =>
      adminFetch<{ product_category: CategoryDetail }>("/admin/product-categories", {
        method: "POST",
        body: {
          name: form.name.trim(),
          ...(form.handle.trim() ? { handle: form.handle.trim() } : {}),
          parent_category_id: form.parent || null,
          is_active: false,
        },
      }),
    onSuccess: async ({ product_category: made }) => {
      await readAgain(qc, CATEGORIES_KEY);
      toast({ variant: "success", message: A.done(made.name) });
      onClose();
      openCategory(made.id);
    },
  });
  const submit = () => {
    if (add.isPending) return;
    // An empty address is fine here: the API makes one from the name.
    const found = detailsErrors({ name: "", handle: "", shown: false }, { ...form, shown: false });
    setErrors(found);
    if (!found.name && !found.handle) add.mutate();
  };
  const change = (next: Partial<typeof form>) => {
    setForm((f) => ({ ...f, ...next }));
    setErrors({});
    if (add.isError) add.reset();
  };
  const refused = add.error instanceof ApiError && add.error.status === 400;
  return (
    <Modal
      open
      onClose={onClose}
      title={T.add}
      closeLabel={T.moveAsk.close}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            {T.moveAsk.cancel}
          </Button>
          <Button type="submit" form="add-category" disabled={add.isPending}>
            {A.confirm}
          </Button>
        </div>
      }
    >
      <form
        id="add-category"
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <p className="text-body text-fg-secondary">{A.help}</p>
        <TextField
          label={T.details.name}
          value={form.name}
          onValueChange={(name) => change({ name })}
          error={errors.name ? T.details.nameRequired : null}
        />
        <Select
          label={A.parent}
          value={form.parent}
          onChange={(e) => change({ parent: e.target.value })}
          options={[
            { value: "", label: T.moveAsk.top },
            ...childrenOf(tree, null).map((c) => ({ value: c.id, label: c.name })),
          ]}
        />
        <TextField
          label={A.handle}
          helper={A.handleHelp}
          value={form.handle}
          onValueChange={(handle) => change({ handle })}
          error={errors.handle ? T.details.handleCharacters : null}
        />
        {refused ? (
          <Alert variant="error" live>
            {A.refused}
          </Alert>
        ) : (
          <SaveError error={add.error} />
        )}
      </form>
    </Modal>
  );
}
