"use client";

import { Alert, Button, Modal, Toggle } from "@technova/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useRef, useState, type Ref } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError } from "../../lib/api-state.ts";
import {
  addressAfter,
  addressOf,
  CATEGORIES_KEY,
  categoryPath,
  countBelow,
  detailsErrors,
  detailsOf,
  detailsPatch,
  isShown,
  shopHref,
  type CategoryAnswer,
  type CategoryRights,
  type Details,
  type DetailsErrors,
  type TreeCategory,
} from "../../lib/categories.ts";
import { CATEGORIES as T } from "../../lib/messages.ts";
import { oldAdminPage } from "../../lib/nav.ts";
import { readAgain } from "../../lib/read-again.ts";
import { useLeaveWarning } from "../product/use-leave-warning.ts";
import { QueryView } from "../screen-state.tsx";
import { Card, pillClass, TextField } from "../ui/index.ts";
import { AddressChange } from "./address-change.tsx";
import { ContentCards } from "./content-cards.tsx";
import { FilterPagesCard } from "./filter-pages-card.tsx";
import { FiltersCard } from "./filters-card.tsx";
import { SaveError } from "./save-error.tsx";

type Editing = {
  /**
   * One save after the other, each with the version this screen last saw: the API refuses it when
   * somebody else changed the category since (409 `category_changed`).
   */
  save: <T>(path: `/admin/${string}`, body: object) => Promise<T>;
  /** Reads the category again; what was typed is gone. */
  reload: () => void;
};
const EditingContext = createContext<Editing | null>(null);
export function useEditing(): Editing {
  const editing = useContext(EditingContext);
  if (!editing) throw new Error("useEditing outside the category panel");
  return editing;
}

/** The open category: its name and address, its page's text, its filters and filter pages. */
export function CategoryPanel({
  id,
  tree,
  rights,
  storeHost,
  headingRef,
}: {
  id: string;
  tree: readonly TreeCategory[];
  rights: CategoryRights;
  storeHost: string;
  headingRef: Ref<HTMLHeadingElement>;
}) {
  // Not under the tree's key, and not read again in the background: a newer version without the
  // newer text on screen would let an old text through.
  const query = useQuery({
    queryKey: ["category", id],
    queryFn: () => adminFetch<CategoryAnswer>(categoryPath(id)),
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const [round, setRound] = useState(0);
  const name = tree.find((c) => c.id === id)?.name ?? "";
  const address = addressOf(tree, id);
  const shown = isShown(tree, id);
  const deep = address.split("/").length > 3;
  const href = shown && !deep ? shopHref(storeHost, address) : null;
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <h2
          ref={headingRef}
          tabIndex={-1}
          className="min-w-0 flex-1 text-h3 break-words text-fg-primary outline-none"
        >
          {name}
        </h2>
        {href ? (
          <a href={href} target="_blank" rel="noopener" className={pillClass("secondary")}>
            {T.page.open}
            <span className="sr-only"> {T.page.newTab}</span>
          </a>
        ) : null}
        {shown && !deep ? null : (
          <p className="w-full text-body-sm text-fg-secondary">
            {shown ? T.page.deep : T.page.hidden}
          </p>
        )}
      </div>
      {query.error instanceof ApiError && query.error.status === 404 ? (
        <Alert variant="warning" live title={T.notFound.title}>
          {T.notFound.description}
        </Alert>
      ) : (
        <QueryView query={query}>
          {(data) => (
            <Editor
              key={round}
              data={data}
              tree={tree}
              rights={rights}
              reload={() => void query.refetch().then(() => setRound((n) => n + 1))}
            />
          )}
        </QueryView>
      )}
      <FilterPagesCard
        id={id}
        canEdit={rights.text}
        oldAdmin={oldAdminPage(storeHost, `/categories/${id}`)}
      />
      <FiltersCard id={id} canEdit={rights.edit} />
    </div>
  );
}

function Editor({
  data,
  tree,
  rights,
  reload,
}: {
  data: CategoryAnswer;
  tree: readonly TreeCategory[];
  rights: CategoryRights;
  reload: () => void;
}) {
  const [category] = useState(data.product_category);
  const version = useRef(data.version);
  const last = useRef<Promise<unknown>>(Promise.resolve());
  const [editing] = useState<Omit<Editing, "reload">>(() => ({
    save: <T,>(path: `/admin/${string}`, body: object) => {
      const run = async () => {
        const answer = await adminFetch<T & { version?: string }>(path, {
          method: "POST",
          body: { ...body, expected_version: version.current },
        });
        version.current = answer.version ?? version.current;
        return answer as T;
      };
      const next = last.current.then(run, run);
      last.current = next;
      return next;
    },
  }));
  return (
    <EditingContext value={{ ...editing, reload }}>
      <DetailsCard id={category.id} first={detailsOf(category)} tree={tree} canEdit={rights.edit} />
      <ContentCards category={category} canEdit={rights.text} />
    </EditingContext>
  );
}

/** "Changed meanwhile" with Load again, or why the save failed. */
export function CategorySaveError({ error }: { error: unknown }) {
  const { reload } = useEditing();
  if (error instanceof ApiError && error.code === "category_changed") {
    return (
      <Alert
        variant="warning"
        live
        title={T.conflict.title}
        action={
          <Button variant="secondary" onClick={reload}>
            {T.conflict.action}
          </Button>
        }
      >
        {T.conflict.body}
      </Alert>
    );
  }
  return <SaveError error={error} />;
}

/** Name, page address, and whether the shop shows it. A new address or hiding it asks first. */
function DetailsCard({
  id,
  first,
  tree,
  canEdit,
}: {
  id: string;
  first: Details;
  tree: readonly TreeCategory[];
  canEdit: boolean;
}) {
  const D = T.details;
  const qc = useQueryClient();
  const { save } = useEditing();
  const [saved, setSaved] = useState(first);
  const [form, setForm] = useState(first);
  const [errors, setErrors] = useState<DetailsErrors>({});
  const [asking, setAsking] = useState(false);
  const patch = detailsPatch(saved, form);
  const dirty = Object.keys(patch).length > 0;
  useLeaveWarning(dirty);
  const mutation = useMutation({
    mutationFn: () => save<CategoryAnswer>(categoryPath(id), patch),
    onSuccess: async ({ product_category }) => {
      const now = detailsOf(product_category);
      setSaved(now);
      setForm(now);
      setAsking(false);
      await readAgain(qc, CATEGORIES_KEY);
      void qc.invalidateQueries({ queryKey: ["filter-pages"] });
    },
    onError: () => setAsking(false),
  });
  const refused =
    mutation.error instanceof ApiError && mutation.error.status === 400 && patch.handle;
  const change = (next: Partial<Details>) => {
    setForm((f) => ({ ...f, ...next }));
    setErrors({});
    // "Not accepted" was said about the address before this one.
    if (mutation.isSuccess || (refused && next.handle !== undefined)) mutation.reset();
  };
  const hides = saved.shown && !form.shown;
  const from = addressOf(tree, id);
  const to = patch.handle ? addressAfter(tree, id, { handle: patch.handle }) : from;
  const parent = tree.find((c) => c.id === id)?.parent_category_id;
  function onSave() {
    const found = detailsErrors(saved, form);
    setErrors(found);
    if (found.name || found.handle) return;
    if (patch.handle || hides) setAsking(true);
    else mutation.mutate();
  }
  return (
    <Card
      title={D.title}
      save={{ dirty, pending: mutation.isPending, saved: mutation.isSuccess, onSave }}
    >
      <fieldset disabled={!canEdit || mutation.isPending} className="contents">
        <TextField
          label={D.name}
          helper={D.nameHelp}
          value={form.name}
          onValueChange={(name) => change({ name })}
          error={errors.name ? D.nameRequired : null}
        />
        <TextField
          label={D.handle}
          helper={to === from ? D.handleNow(from) : D.handleNew(to)}
          value={form.handle}
          onValueChange={(handle) => change({ handle })}
          error={
            errors.handle === "required"
              ? D.handleRequired
              : errors.handle
                ? D.handleCharacters
                : refused
                  ? D.handleRefused
                  : null
          }
        />
        <div className="flex flex-col gap-1">
          <Toggle
            label={D.shown}
            checked={form.shown}
            disabled={!canEdit}
            onChange={(e) => change({ shown: e.target.checked })}
          />
          <p className="text-caption text-fg-muted">
            {form.shown && parent && !isShown(tree, parent) ? D.parentHidden : D.shownHelp}
          </p>
        </div>
      </fieldset>
      {refused ? null : <CategorySaveError error={mutation.error} />}
      {asking ? (
        <Modal
          open
          onClose={() => setAsking(false)}
          title={patch.handle ? T.ask.addressTitle(saved.name) : T.ask.hideTitle(saved.name)}
          closeLabel={T.ask.close}
          size="lg"
          footer={
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="secondary" onClick={() => setAsking(false)}>
                {T.ask.cancel}
              </Button>
              <Button disabled={mutation.isPending} onClick={() => mutation.mutate()}>
                {patch.handle ? T.ask.saveAddress : T.ask.saveHide}
              </Button>
            </div>
          }
        >
          <div className="flex flex-col gap-4">
            {patch.handle ? (
              <AddressChange from={from} to={to} below={countBelow(tree, id)} />
            ) : null}
            {hides ? <p className="text-body text-fg-primary">{T.ask.hide}</p> : null}
          </div>
        </Modal>
      ) : null}
    </Card>
  );
}
