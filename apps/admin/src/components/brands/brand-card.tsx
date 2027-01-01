"use client";

import { Alert } from "@technova/ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ApiError, type ApiState } from "../../lib/api-state.ts";
import { BRANDS, PRODUCT, SCREEN_STATES } from "../../lib/messages.ts";
import { useLeaveWarning } from "../product/use-leave-warning.ts";
import { Card, pillClass } from "../ui/index.ts";

/** "Load again": null once the new brand is on the screen, else why it could not be read. */
export type Reload = () => Promise<ApiState | null>;

/** What a card needs to know of its save (a TanStack mutation has all of it). */
type Saving = { isPending: boolean; isSuccess: boolean; error: Error | null };

/**
 * One card of the brand screen on the shared Card: its own Save while it has changes, why a save
 * failed beside the fields, and the question before leaving with changes. `tried` counts refused
 * saves: each one brings the keyboard to the first field marked wrong. Without `onSave` (the
 * role may not change it) there is no form and no Save.
 */
export function BrandCard({
  title,
  help,
  dirty,
  saving,
  tried = 0,
  fixFirst = false,
  hideError = false,
  saveLabel,
  onSave,
  onReload,
  children,
}: {
  title: string;
  help?: ReactNode;
  dirty: boolean;
  saving: Saving;
  tried?: number;
  fixFirst?: boolean;
  /** The refusal is already said at a field. */
  hideError?: boolean;
  saveLabel?: string;
  onSave?: (() => void) | undefined;
  /** "Load again" after someone else's change. */
  onReload?: Reload;
  children: ReactNode;
}) {
  useLeaveWarning(Boolean(onSave) && dirty);
  const fields = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (tried > 0) fields.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [tried]);
  return (
    <Card
      title={title}
      save={
        onSave && {
          dirty,
          pending: saving.isPending,
          saved: saving.isSuccess,
          onSave,
          ...(saveLabel ? { label: saveLabel } : {}),
        }
      }
    >
      {help ? <p className="text-body-sm text-fg-muted">{help}</p> : null}
      <div ref={fields} className="flex flex-col gap-4">
        {children}
      </div>
      {fixFirst ? (
        <Alert variant="error" live>
          {BRANDS.fixFirst}
        </Alert>
      ) : null}
      {hideError ? null : <SaveProblem error={saving.error} onReload={onReload} />}
    </Card>
  );
}

function SaveProblem({ error, onReload }: { error: Error | null; onReload?: Reload | undefined }) {
  const [notRead, setNotRead] = useState<ApiState | null>(null);
  const state = error instanceof ApiError ? error.state : error ? "error" : null;
  // The page is already leaving for the sign-in page.
  if (!state || state === "session") return null;
  const changed = error instanceof ApiError && error.code === "brand_changed";
  if (changed && onReload) {
    return (
      <>
        <Alert
          variant="warning"
          live
          title={BRANDS.changed.title}
          action={
            <button
              type="button"
              onClick={() => {
                setNotRead(null);
                void onReload().then(setNotRead);
              }}
              className={pillClass("secondary")}
            >
              {BRANDS.changed.action}
            </button>
          }
        >
          {BRANDS.changed.body}
        </Alert>
        {notRead && notRead !== "session" ? (
          <Alert variant="error" live title={SCREEN_STATES[notRead].title}>
            {SCREEN_STATES[notRead].body}
          </Alert>
        ) : null}
      </>
    );
  }
  // A refused or failed save is not a failed read: "could not be loaded" would mislead.
  // Any other 409 comes without a code of ours: the save before this one holds the brand's lock.
  const text =
    state === "conflict"
      ? BRANDS.busy
      : state === "error"
        ? PRODUCT.saveError
        : SCREEN_STATES[state];
  return (
    <Alert variant="error" live title={text.title}>
      {text.body}
    </Alert>
  );
}
