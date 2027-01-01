"use client";

import { Alert, Button, Checkbox, cx, Input, Modal } from "@technova/ui";
import { IconCamera, IconChevronLeft, IconChevronRight, IconTrash } from "@technova/ui/icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  useContext,
  useDeferredValue,
  useEffect,
  useId,
  useRef,
  useState,
  type DragEvent,
  type ReactNode,
} from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError } from "../../lib/api-state.ts";
import { PHOTOS, PRODUCT, SCREEN_STATES } from "../../lib/messages.ts";
import {
  appendBody,
  move,
  needsPhoto,
  orderBody,
  photoRefusal,
  photoProblem,
  photosOf,
  PHOTO_FIELDS,
  PHOTO_MAX_BYTES,
  PHOTO_TYPES,
  sameOrder,
  uploadFailure,
  type Photo,
  type PhotoProduct,
  type UploadFailure,
} from "../../lib/photos.ts";
import { productPath, SECTION } from "../../lib/product.ts";
import { uploadPhoto } from "../../lib/upload.ts";
import { QueryView } from "../screen-state.tsx";
import { pillClass } from "../ui/index.ts";
import { SaveProblem } from "./card.tsx";
import { CardScope, useProduct } from "./context.ts";
import { useLeaveWarning } from "./use-leave-warning.ts";

const T = PHOTOS;
type Answer = { product: PhotoProduct };
type Me = { permissions: string[] };

type Upload = {
  key: number;
  file: File;
  /** A blob: URL of the chosen file; none for a file refused here (it may not be an image). */
  preview: string | null;
  state: "waiting" | "uploading" | "adding" | "failed";
  progress: number;
  /** Set once the file is stored, so a retry only adds it to the product. */
  url?: string;
  failure?: UploadFailure;
  /** The size the API allows, when it refused the file for its size and said so. */
  maxBytes?: number | null;
};

/** B06's photo strip (149:2618): 4:3 tiles on the soft tile colour. */
const TILE =
  "relative flex h-24 w-32 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-line-default bg-surface-tile";

/**
 * The photo strip of B06's Basics card (149:2617): in order, the first the main photo. Staff
 * upload (or drop) files, pick from the Media library, reorder by drag or by the arrows, remove,
 * and save the new order once. Without a product photo right the row is read-only.
 */
export function PhotoStrip() {
  const { product, rights, save, refresh } = useProduct();
  const scope = useContext(CardScope) ?? "";
  const qc = useQueryClient();
  const key = ["product", product.id, "photos"];
  const query = useQuery({
    queryKey: key,
    queryFn: () => adminFetch<Answer>(productPath(product.id, PHOTO_FIELDS)),
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const me = useQuery({
    queryKey: ["me"],
    queryFn: () => adminFetch<Me>("/admin/me/permissions"),
    enabled: rights.text,
  });
  const has = new Set(me.data?.permissions ?? []);
  const canPick = rights.text && has.has("media.view") && has.has("media.edit");

  const [draft, setDraft] = useState<Photo[] | null>(null);
  // The photos as they were when the draft was begun: the list itself can be read again meanwhile.
  const madeFrom = useRef<Photo[]>([]);
  const [removing, setRemoving] = useState<number | null>(null);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [picking, setPicking] = useState(false);
  const [notice, setNotice] = useState("");
  // The product had no photo and got one here: remind about "No real photo yet".
  const [firstAdded, setFirstAdded] = useState(false);
  const latest = useRef(product);
  latest.current = product;
  const queue = useRef<Promise<void>>(Promise.resolve());
  const nextKey = useRef(0);
  const dragFrom = useRef<number | null>(null);
  // After a confirmed remove: the photo now at that place, else the list.
  const list = useRef<HTMLOListElement>(null);
  const [focusAt, setFocusAt] = useState<number | null>(null);
  useEffect(() => {
    if (focusAt === null) return;
    const removes =
      list.current?.querySelectorAll<HTMLElement>("[data-remove]:not(:disabled)") ?? [];
    (removes[Math.min(focusAt, removes.length - 1)] ?? list.current)?.focus();
    setFocusAt(null);
  }, [focusAt]);

  // The blob: previews go with the card.
  const previews = useRef(new Set<string>());
  useEffect(() => {
    const all = previews.current;
    return () => all.forEach((url) => URL.revokeObjectURL(url));
  }, []);

  const saved = query.data ? photosOf(query.data.product) : [];
  const shown = draft ?? saved;
  const dirty = draft !== null && !sameOrder(draft, saved);
  const busy = uploads.some((u) => u.state !== "failed");
  useLeaveWarning(dirty);

  /** The photos there are now, inside a save: only the version that save goes out with. */
  async function photosNow(now: string): Promise<PhotoProduct> {
    const { product: current } = await adminFetch<Answer>(productPath(product.id, PHOTO_FIELDS));
    if (current.updated_at !== now) throw new ApiError(409);
    return current;
  }

  const order = useMutation({
    mutationFn: async () => {
      await save(async (now) => {
        // The list replaces every photo: one the order was made without would be removed.
        if (!sameOrder(photosOf(await photosNow(now)), madeFrom.current)) throw new ApiError(409);
        return orderBody(shown, saved);
      });
      await qc.refetchQueries({ queryKey: key, exact: true });
      setDraft(null);
    },
  });

  /** "Load again" here: the product and its photos, without closing or emptying this card. */
  async function loadAgain() {
    const photos = await adminFetch<Answer>(productPath(product.id, PHOTO_FIELDS));
    await refresh(scope);
    qc.setQueryData(key, photos);
  }

  /** A write that is not the core product save: the same "changed meanwhile" check first. */
  async function guarded(write: () => Promise<void>) {
    const now = await adminFetch<Answer>(productPath(product.id, "id,updated_at"));
    if (now.product.updated_at !== latest.current.updated_at) throw new ApiError(409);
    await write();
    // The screen's own read too, so the next save of any card starts from this version.
    await qc.refetchQueries({ queryKey: ["product", product.id] });
  }

  function change(next: Photo[]) {
    // Back to the saved order (Undo) is no draft: a kept copy would go stale after an upload,
    // and "Save photos" would then send it and remove the new photo.
    if (!dirty) madeFrom.current = saved;
    setDraft(sameOrder(next, saved) ? null : next);
    setNotice("");
    if (order.isSuccess || order.isError) order.reset();
  }

  function update(k: number, patch: Partial<Upload>) {
    setUploads((list) => list.map((u) => (u.key === k ? { ...u, ...patch } : u)));
  }

  function drop(k: number) {
    setUploads((list) => {
      const gone = list.find((u) => u.key === k);
      if (gone?.preview) {
        URL.revokeObjectURL(gone.preview);
        previews.current.delete(gone.preview);
      }
      return list.filter((u) => u.key !== k);
    });
  }

  async function run(item: Upload, fresh = false) {
    let url = item.url;
    let uploading = false;
    try {
      // A retry after "changed meanwhile" starts from the product as it is now.
      if (fresh) await loadAgain();
      if (!url) {
        uploading = true;
        update(item.key, { state: "uploading", progress: 0, failure: undefined });
        url = await uploadPhoto(item.file, (f) => update(item.key, { progress: f }));
        uploading = false;
        update(item.key, { url });
      }
      update(item.key, { state: "adding", failure: undefined });
      // After the photos there are when the save's turn has come.
      const stored = url;
      let first = false;
      await save(async (now) => {
        const current = await photosNow(now);
        first = photosOf(current).length === 0;
        return appendBody(current, stored);
      }, true);
      await qc.refetchQueries({ queryKey: key, exact: true });
      if (first) setFirstAdded(true);
      setNotice(T.added);
      drop(item.key);
    } catch (e) {
      update(item.key, {
        state: "failed",
        failure: uploadFailure(
          e instanceof ApiError ? e.status : 0,
          uploading,
          e instanceof ApiError ? e.code : null,
        ),
        maxBytes: e instanceof ApiError ? e.maxBytes : null,
      });
    }
  }

  function enqueue(item: Upload, fresh = false) {
    queue.current = queue.current.then(() => run(item, fresh));
  }

  function addFiles(files: FileList | File[]) {
    setNotice("");
    for (const file of Array.from(files)) {
      const problem = photoProblem(file);
      const preview = problem ? null : URL.createObjectURL(file);
      if (preview) previews.current.add(preview);
      const item: Upload = {
        key: nextKey.current++,
        file,
        preview,
        state: problem ? "failed" : "waiting",
        progress: 0,
        ...(problem ? { failure: problem } : {}),
      };
      setUploads((list) => [...list, item]);
      if (!problem) enqueue(item);
    }
  }

  function retry(item: Upload) {
    const again = { ...item, state: "waiting" as const, failure: undefined };
    update(item.key, { state: "waiting", failure: undefined });
    enqueue(again, item.failure === "conflict");
  }

  const switchOff = useMutation({
    mutationFn: () =>
      guarded(async () => {
        await adminFetch(`/admin/products/${product.id}/details`, {
          method: "POST",
          body: { needs_photo: false },
        });
      }),
  });

  const headingId = useId();
  const canEdit = rights.text;
  const addLocked = dirty || order.isPending;
  const orderLocked = busy || order.isPending;

  function onTileDrop(e: DragEvent, to: number) {
    e.preventDefault();
    const from = dragFrom.current;
    dragFrom.current = null;
    if (from !== null && from !== to) change(move(shown, from, to));
  }

  return (
    <section
      id={SECTION.photos}
      aria-labelledby={headingId}
      className="flex flex-col gap-2.5 md:scroll-mt-(--product-head)"
    >
      <div className="flex min-h-8 flex-wrap items-center gap-2">
        <h3 id={headingId} className="text-body-sm font-semibold text-fg-secondary">
          {T.title}
        </h3>
        {shown.length ? (
          <span className="text-caption text-fg-muted">{T.library.count(shown.length)}</span>
        ) : null}
        {canEdit ? (
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {dirty ? (
              <button type="button" className={pillClass("ghost")} onClick={() => change(saved)}>
                {T.undo}
              </button>
            ) : null}
            {dirty || order.isPending || order.isError ? (
              <button
                type="button"
                aria-busy={order.isPending || undefined}
                disabled={order.isPending}
                className={pillClass("primary")}
                onClick={() => dirty && order.mutate()}
              >
                {order.isPending ? PRODUCT.saving : T.saveOrder}
              </button>
            ) : canPick ? (
              <button
                type="button"
                className={pillClass("secondary")}
                // An upload in progress saves the photos as they were: no library add meanwhile.
                disabled={addLocked || busy}
                onClick={() => setPicking(true)}
              >
                {T.pick}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      <QueryView query={query}>
        {(data) => (
          <>
            {shown.length === 0 && !canEdit ? <NoPhotos /> : null}
            <ol
              ref={list}
              tabIndex={-1}
              className="flex flex-wrap gap-3 rounded-xl focus-visible:outline-2 focus-visible:outline-focus-ring"
              aria-label={T.title}
            >
              {shown.map((photo, i) => (
                <li
                  key={photo.id ?? photo.url}
                  className={cx(
                    "group flex flex-col gap-1.5",
                    canEdit && !orderLocked && "cursor-grab active:cursor-grabbing",
                  )}
                  draggable={canEdit && !orderLocked}
                  onDragStart={() => (dragFrom.current = i)}
                  onDragOver={(e) => dragFrom.current !== null && e.preventDefault()}
                  onDrop={(e) => onTileDrop(e, i)}
                >
                  <div className={TILE}>
                    <img
                      src={photo.url}
                      alt={T.photoAlt(i + 1, shown.length)}
                      className="size-full object-contain"
                      draggable={false}
                    />
                    {i === 0 ? (
                      <span className="absolute top-1.5 left-1.5 rounded-full bg-brand-primary px-2 py-0.5 text-micro text-brand-on-primary">
                        {T.main}
                      </span>
                    ) : null}
                  </div>
                  {canEdit ? (
                    <div className="flex items-center justify-between">
                      <TileButton
                        label={T.moveLeft(i + 1)}
                        disabled={i === 0 || orderLocked}
                        onClick={() => change(move(shown, i, i - 1))}
                      >
                        <IconChevronLeft size={16} />
                      </TileButton>
                      <TileButton
                        label={T.remove(i + 1)}
                        danger
                        disabled={orderLocked}
                        onClick={() => setRemoving(i)}
                      >
                        <IconTrash size={16} />
                      </TileButton>
                      <TileButton
                        label={T.moveRight(i + 1)}
                        disabled={i === shown.length - 1 || orderLocked}
                        onClick={() => change(move(shown, i, i + 1))}
                      >
                        <IconChevronRight size={16} />
                      </TileButton>
                    </div>
                  ) : null}
                </li>
              ))}
              {canEdit ? (
                <li>
                  <DropTile disabled={addLocked} onFiles={addFiles} />
                </li>
              ) : null}
            </ol>
            {canEdit ? (
              <p className="text-caption text-fg-muted">
                {addLocked
                  ? T.finishOrder
                  : shown.length === 0
                    ? `${T.none}. ${T.dropHelp}`
                    : `${T.help} ${T.dropHelp}`}
              </p>
            ) : null}
            <SaveProblem error={order.error} />
            {uploads.length ? (
              <ul className="flex flex-col gap-2" aria-label={T.title}>
                {uploads.map((u) => (
                  <UploadRow
                    key={u.key}
                    item={u}
                    // A new order not saved yet would remove the photo it adds.
                    retryLocked={addLocked}
                    onRetry={() => retry(u)}
                    onDismiss={() => drop(u.key)}
                  />
                ))}
              </ul>
            ) : null}
            <p role="status" className="text-body-sm text-status-success-text empty:hidden">
              {order.isSuccess && !dirty ? PRODUCT.saved : notice}
            </p>
            {firstAdded && needsPhoto(data.product) ? (
              <Alert
                variant="warning"
                live
                title={T.needsPhoto.title}
                action={
                  canEdit ? (
                    <Button
                      variant="secondary"
                      loading={switchOff.isPending}
                      onClick={() =>
                        switchOff.mutate(undefined, {
                          onSuccess: () => setNotice(T.needsPhoto.done),
                        })
                      }
                    >
                      {T.needsPhoto.action}
                    </Button>
                  ) : undefined
                }
              >
                {T.needsPhoto.body} {canEdit ? "" : T.needsPhoto.noRight}
                {switchOff.error ? (
                  <span className="mt-1 block text-status-danger-text">
                    {stateText(switchOff.error)}
                  </span>
                ) : null}
              </Alert>
            ) : null}
          </>
        )}
      </QueryView>
      <Modal
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title={T.confirmRemove.title}
        closeLabel={T.library.cancel}
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={() => setRemoving(null)}>
              {T.confirmRemove.cancel}
            </Button>
            <Button
              onClick={() => {
                if (removing !== null) {
                  change(shown.filter((_, i) => i !== removing));
                  setFocusAt(removing);
                }
                setRemoving(null);
              }}
            >
              {T.confirmRemove.confirm}
            </Button>
          </div>
        }
      >
        <p className="text-body text-fg-primary">{T.confirmRemove.body}</p>
      </Modal>
      {canPick && picking && query.data ? (
        <LibraryPicker
          onProduct={new Set(shown.map((p) => p.url))}
          onClose={() => setPicking(false)}
          onReload={loadAgain}
          onAdd={async (ids) => {
            const before = photosOf(query.data.product).length;
            let added: string[] = [];
            await guarded(async () => {
              const answer = await adminFetch<{ added: string[] }>("/admin/media/attach", {
                method: "POST",
                body: { product_id: product.id, media_ids: ids },
              }).catch((e: unknown) => {
                // The product was read just now, so a photo is what the library does not have.
                throw e instanceof ApiError && e.status === 404
                  ? new ApiError(409, null, "photo_deleted")
                  : e;
              });
              added = answer.added;
            });
            setPicking(false);
            setNotice(T.library.added(added.length));
            if (before === 0 && added.length) setFirstAdded(true);
          }}
        />
      ) : null}
    </section>
  );
}

/** A small round button under a photo: move it, or remove it. */
function TileButton({
  label,
  danger,
  disabled,
  onClick,
  children,
}: {
  label: string;
  danger?: boolean;
  disabled: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      // The remove button takes focus after a confirmed remove (focusAt).
      data-remove={danger ? "" : undefined}
      onClick={onClick}
      className={cx(
        "inline-flex size-8 items-center justify-center rounded-full text-fg-muted transition-colors",
        "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus-ring disabled:opacity-40",
        danger
          ? "hover:bg-status-danger-soft hover:text-status-danger-text"
          : "hover:bg-surface-tile hover:text-fg-primary",
      )}
    >
      {children}
    </button>
  );
}

function stateText(error: Error): string {
  const state = error instanceof ApiError ? error.state : "error";
  return SCREEN_STATES[state].title;
}

/** No photo: the shop's placeholder (camera, `bg-surface-page`) and "No photos yet". */
function NoPhotos() {
  return (
    <div className="flex items-center gap-3">
      <span aria-hidden="true" className={`${TILE} text-fg-muted`}>
        <IconCamera size={24} />
      </span>
      <p className="text-body text-fg-muted">{T.none}</p>
    </div>
  );
}

/** "+ Drop": drop files on it, or press it to choose them. */
function DropTile({
  disabled,
  onFiles,
}: {
  disabled: boolean;
  onFiles: (files: FileList) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer.types).includes("Files");
  return (
    <>
      <button
        type="button"
        disabled={disabled}
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          if (disabled || !hasFiles(e)) return;
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          setOver(false);
          if (disabled || !hasFiles(e)) return;
          e.preventDefault();
          onFiles(e.dataTransfer.files);
        }}
        className={cx(
          "flex h-24 w-32 flex-col items-center justify-center gap-1 rounded-xl border border-dashed text-caption font-semibold text-brand-primary-text transition-colors",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:cursor-not-allowed disabled:opacity-50",
          over
            ? "border-brand-primary bg-brand-primary-soft"
            : "border-line-default bg-surface-tile hover:border-brand-primary hover:bg-brand-primary-soft",
        )}
      >
        <IconCamera size={18} aria-hidden />
        <span>
          {/* Nothing is dropped on a phone: it says what it does there. */}
          <span className="md:hidden">{T.dropPhone}</span>
          <span className="max-md:hidden">
            {T.drop}
            <span className="sr-only">{T.dropHint}</span>
          </span>
        </span>
      </button>
      <input
        ref={input}
        type="file"
        multiple
        accept={PHOTO_TYPES.join(",")}
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          if (e.target.files?.length) onFiles(e.target.files);
          e.target.value = "";
        }}
      />
    </>
  );
}

function UploadRow({
  item,
  retryLocked,
  onRetry,
  onDismiss,
}: {
  item: Upload;
  retryLocked: boolean;
  onRetry: () => void;
  onDismiss: () => void;
}) {
  const percent = Math.round(item.progress * 100);
  // A file refused before upload can never pass, nor one deleted since; anything else may on a second try.
  const final =
    item.failure === "deleted" ||
    (!item.url && (item.failure === "type" || item.failure === "size"));
  return (
    <li className="flex items-center gap-3 rounded-lg border border-line-default p-2">
      {item.preview ? (
        <img
          src={item.preview}
          alt=""
          className="size-12 shrink-0 rounded-md bg-surface-page object-contain"
        />
      ) : (
        <span
          aria-hidden="true"
          className="flex size-12 shrink-0 items-center justify-center rounded-md bg-surface-page text-fg-muted"
        >
          <IconCamera size={20} />
        </span>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="truncate text-body-sm text-fg-primary">{item.file.name}</p>
        {item.state === "failed" ? (
          <p role="alert" className="text-caption text-status-danger-text">
            {item.failure === "size"
              ? T.upload.failed.size(item.maxBytes ?? PHOTO_MAX_BYTES)
              : T.upload.failed[item.failure ?? "error"]}
          </p>
        ) : item.state === "uploading" ? (
          <>
            <div
              role="progressbar"
              aria-label={T.upload.progress(item.file.name)}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
              className="h-1.5 w-full overflow-hidden rounded-full bg-surface-page"
            >
              <div className="h-full bg-brand-primary" style={{ width: `${percent}%` }} />
            </div>
            <p className="text-caption text-fg-muted">{T.upload.uploading(percent)}</p>
          </>
        ) : (
          <p className="text-caption text-fg-muted">
            {item.state === "adding" ? T.upload.adding : T.upload.waiting}
          </p>
        )}
      </div>
      {item.state === "failed" ? (
        <div className="flex gap-2">
          {final ? null : (
            <Button variant="secondary" disabled={retryLocked} onClick={onRetry}>
              {T.upload.retry}
            </Button>
          )}
          <Button variant="ghost" onClick={onDismiss}>
            {T.upload.dismiss}
          </Button>
        </div>
      ) : null}
    </li>
  );
}

const PAGE = 24;
type MediaItem = { id: string; url: string; filename: string };

/** The Media library's images: search, tick, "Add to this product" (`POST /admin/media/attach`). */
function LibraryPicker({
  onProduct,
  onClose,
  onReload,
  onAdd,
}: {
  onProduct: Set<string>;
  onClose: () => void;
  /** Reads the product and its photos again; this window and what is ticked stay. */
  onReload: () => Promise<void>;
  onAdd: (ids: string[]) => Promise<void>;
}) {
  const [search, setSearch] = useState("");
  const q = useDeferredValue(search.trim());
  const [offset, setOffset] = useState(0);
  const [picked, setPicked] = useState<string[]>([]);
  const list = useQuery({
    queryKey: ["media", "picker", q, offset],
    queryFn: () =>
      adminFetch<{ items: MediaItem[]; count: number }>(
        `/admin/media?kind=image&limit=${PAGE}&offset=${offset}${q ? `&q=${encodeURIComponent(q)}` : ""}`,
      ),
  });
  const qc = useQueryClient();
  const add = useMutation({
    mutationFn: onAdd,
    onError: async (e, ids) => {
      if (!(e instanceof ApiError) || photoRefusal(e.code) !== "deleted") return;
      // Only the deleted ones are no longer chosen: with them the next try would fail as well.
      const gone = await Promise.all(
        ids.map((id) =>
          adminFetch(`/admin/media/${id}`).then(
            () => false,
            (err: unknown) => err instanceof ApiError && err.status === 404,
          ),
        ),
      );
      setPicked((now) => now.filter((id) => !gone[ids.indexOf(id)]));
      await qc.invalidateQueries({ queryKey: ["media", "picker"] });
    },
  });
  const refused = add.error instanceof ApiError ? photoRefusal(add.error.code) : null;
  const conflict = !refused && add.error instanceof ApiError && add.error.state === "conflict";
  const buttons = useRef<HTMLDivElement>(null);
  const addButton = () => buttons.current?.querySelector<HTMLElement>("button:last-of-type");
  const reload = useMutation({
    mutationFn: onReload,
    onSuccess: () => {
      add.reset();
      // "Load again" goes away with the message: on to the next step.
      addButton()?.focus();
    },
  });
  const countId = useId();
  const L = T.library;

  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      title={L.title}
      closeLabel={L.cancel}
      footer={
        <div className="flex flex-col gap-3">
          {refused ? (
            <Alert
              variant="warning"
              live
              title={L.notAdded}
              action={
                refused === "busy" ? (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      // This button goes away with the message.
                      addButton()?.focus();
                      add.mutate(picked);
                    }}
                  >
                    {T.upload.retry}
                  </Button>
                ) : undefined
              }
            >
              {L[refused](add.variables?.length ?? 1)}
            </Alert>
          ) : add.error ? (
            <Alert
              variant={conflict && !reload.error ? "warning" : "error"}
              live
              title={stateText(reload.error ?? add.error)}
              action={
                conflict ? (
                  <Button
                    variant="secondary"
                    loading={reload.isPending}
                    onClick={() => reload.mutate()}
                  >
                    {SCREEN_STATES.conflict.action}
                  </Button>
                ) : undefined
              }
            >
              {conflict && !reload.error ? L.conflict : SCREEN_STATES.unavailable.body}
            </Alert>
          ) : null}
          <p role="status" className="text-body-sm text-fg-secondary empty:hidden">
            {reload.isSuccess && !add.error && !add.isPending ? L.reloaded : null}
          </p>
          <div ref={buttons} className="flex flex-wrap items-center justify-end gap-2">
            <p id={countId} className="mr-auto text-body-sm text-fg-secondary">
              {L.chosen(picked.length)}
            </p>
            <Button variant="secondary" onClick={onClose}>
              {L.cancel}
            </Button>
            <Button
              disabled={!picked.length}
              loading={add.isPending}
              aria-describedby={countId}
              onClick={() => add.mutate(picked)}
            >
              {L.add}
            </Button>
          </div>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <Input
          type="search"
          label={L.search}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setOffset(0);
          }}
        />
        <QueryView query={list} isEmpty={(d) => d.items.length === 0} empty={{ title: L.noMatch }}>
          {(data) => (
            <>
              <ul className="grid grid-cols-2 gap-3 md:grid-cols-4">
                {data.items.map((item) => {
                  const already = onProduct.has(item.url);
                  return (
                    <li
                      key={item.id}
                      className="flex flex-col gap-2 rounded-lg border border-line-default p-2"
                    >
                      <img
                        src={item.url}
                        alt=""
                        loading="lazy"
                        className="aspect-square w-full rounded-md bg-surface-page object-contain"
                      />
                      <Checkbox
                        checked={already || picked.includes(item.id)}
                        disabled={already}
                        onChange={(e) =>
                          setPicked((p) =>
                            e.target.checked ? [...p, item.id] : p.filter((x) => x !== item.id),
                          )
                        }
                        label={item.filename}
                        className="min-w-0 break-all"
                      />
                      {already ? <p className="text-caption text-fg-muted">{L.onProduct}</p> : null}
                    </li>
                  );
                })}
              </ul>
              <div className="flex items-center justify-between gap-2">
                <p className="text-body-sm text-fg-secondary">{L.count(data.count)}</p>
                <div className="flex gap-2">
                  <Button
                    variant="secondary"
                    disabled={offset === 0}
                    onClick={() => setOffset(Math.max(0, offset - PAGE))}
                  >
                    {L.previous}
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={offset + PAGE >= data.count}
                    onClick={() => setOffset(offset + PAGE)}
                  >
                    {L.next}
                  </Button>
                </div>
              </div>
            </>
          )}
        </QueryView>
      </div>
    </Modal>
  );
}
