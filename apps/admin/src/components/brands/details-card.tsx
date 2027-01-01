"use client";

import { useMutation } from "@tanstack/react-query";
import { Toggle } from "@technova/ui";
import { useRef, useState } from "react";
import { ApiError } from "../../lib/api-state.ts";
import {
  detailsChanges,
  detailsErrors,
  detailsOf,
  handleFrom,
  isTaken,
  newBrandBody,
  type Brand,
  type DetailsForm,
} from "../../lib/brands.ts";
import { BRANDS } from "../../lib/messages.ts";
import { PHOTO_TYPES, photoProblem, uploadFailure, type UploadFailure } from "../../lib/photos.ts";
import { uploadPhoto } from "../../lib/upload.ts";
import { TextField, pillClass } from "../ui/index.ts";
import { BrandCard, type Reload } from "./brand-card.tsx";
import { BrandLogo } from "./brand-logo.tsx";

const T = BRANDS.details;

/**
 * The brand itself: name, address, logo, website, order and whether the shop shows it. With
 * `brand` it sends only what changed; without one (Add brand) everything, and the address follows
 * the name until someone writes it.
 */
export function DetailsCard({
  brand,
  onSave,
  onReload,
}: {
  brand: Brand | null;
  /** Left out: the role may not change the brand. */
  onSave?: ((body: Partial<ReturnType<typeof newBrandBody>>) => Promise<unknown>) | undefined;
  onReload?: Reload;
}) {
  const saved = detailsOf(brand);
  const [form, setForm] = useState<DetailsForm>(saved);
  const [tried, setTried] = useState(0);
  const [ownHandle, setOwnHandle] = useState(brand !== null);
  const changes = detailsChanges(saved, form);
  const mutation = useMutation({
    mutationFn: async () => onSave?.(brand ? changes : newBrandBody(form)),
    onSuccess: () => setTried(0),
  });

  const taken = mutation.error instanceof ApiError && isTaken(mutation.error.detail);
  // The server does not say which of the two: with the name as it was, it is the address.
  const addressTaken = taken && brand !== null && changes.name === undefined;
  const errors = tried > 0 ? detailsErrors(form) : {};
  const wrong = Object.keys(errors).length > 0;
  const off = !onSave;

  function change(next: Partial<DetailsForm>) {
    setForm((f) => ({ ...f, ...next }));
    if (mutation.isSuccess || mutation.isError) mutation.reset();
  }
  function save() {
    setTried((n) => n + 1);
    if (Object.keys(detailsErrors(form)).length === 0) mutation.mutate();
  }

  const handle = form.handle.trim();
  const moves = brand !== null && handle !== brand.handle && !detailsErrors(form).handle;
  return (
    <BrandCard
      title={brand ? T.title : T.newTitle}
      help={brand ? undefined : T.newMeta}
      dirty={Object.keys(changes).length > 0}
      saving={mutation}
      // The server's refusal marks a field too, after the answer.
      tried={tried + (taken ? 1 : 0)}
      fixFirst={wrong}
      hideError={taken}
      {...(brand ? {} : { saveLabel: T.create })}
      onSave={onSave && save}
      {...(onReload ? { onReload } : {})}
    >
      <div className="grid gap-4 md:grid-cols-2">
        <TextField
          label={T.name}
          value={form.name}
          required
          disabled={off}
          autoComplete="off"
          error={errors.name ?? (taken && !addressTaken ? T.errors.taken : null)}
          onValueChange={(name) =>
            change(ownHandle ? { name } : { name, handle: handleFrom(name) })
          }
        />
        <TextField
          label={T.handle}
          value={form.handle}
          required
          disabled={off}
          autoComplete="off"
          spellCheck={false}
          helper={
            moves ? (
              <span role="status" className="text-status-warning-text">
                {T.handleChanged(brand.handle, handle)}
              </span>
            ) : (
              T.handleHelp(handle)
            )
          }
          error={errors.handle ?? (addressTaken ? T.errors.addressTaken : null)}
          onValueChange={(next) => {
            setOwnHandle(true);
            change({ handle: next });
          }}
        />
      </div>
      <Logo src={form.logo_url} disabled={off} onChange={(logo_url) => change({ logo_url })} />
      <div className="grid gap-4 md:grid-cols-2">
        <TextField
          label={T.website}
          type="url"
          value={form.website}
          disabled={off}
          autoComplete="off"
          error={errors.website}
          onValueChange={(website) => change({ website })}
        />
        <TextField
          label={T.rank}
          inputMode="numeric"
          value={form.rank}
          disabled={off}
          autoComplete="off"
          helper={T.rankHelp}
          error={errors.rank}
          onValueChange={(rank) => change({ rank })}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Toggle
          label={T.active}
          aria-describedby="brand-active-help"
          checked={form.is_active}
          disabled={off}
          onChange={(e) => change({ is_active: e.target.checked })}
        />
        <p id="brand-active-help" className="text-caption text-fg-muted">
          {T.activeHelp}
        </p>
      </div>
    </BrandCard>
  );
}

/** The logo: a new file goes to the shop's storage at once, and is used after Save. */
function Logo({
  src,
  disabled,
  onChange,
}: {
  src: string;
  disabled: boolean;
  onChange: (url: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [percent, setPercent] = useState<number | null>(null);
  const [failure, setFailure] = useState<UploadFailure | null>(null);
  const [uploaded, setUploaded] = useState("");

  async function pick(file: File) {
    setUploaded("");
    setFailure(photoProblem(file));
    if (photoProblem(file)) return;
    setPercent(0);
    try {
      const url = await uploadPhoto(file, (f) => setPercent(Math.round(f * 100)));
      onChange(url);
      setUploaded(url);
    } catch (e) {
      setFailure(uploadFailure(e instanceof ApiError ? e.status : 0, true));
    } finally {
      setPercent(null);
    }
  }

  return (
    <div role="group" aria-label={T.logo} className="flex flex-col gap-1.5">
      <p aria-hidden className="text-body-sm font-semibold text-fg-secondary">
        {T.logo}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <BrandLogo src={src || null} alt={T.logoAlt} className="h-16 w-32" />
        {disabled ? null : (
          <>
            <input
              ref={input}
              type="file"
              hidden
              accept={PHOTO_TYPES.join(",")}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void pick(file);
              }}
            />
            <button
              type="button"
              disabled={percent !== null}
              onClick={() => input.current?.click()}
              className={pillClass("secondary")}
            >
              {percent !== null ? T.uploading(percent) : src ? T.replace : T.upload}
            </button>
            {src && percent === null ? (
              <button
                type="button"
                aria-label={`${T.removeLogo}: ${T.logo}`}
                onClick={() => {
                  onChange("");
                  // This button goes away: keep the keyboard here.
                  input.current?.parentElement?.querySelector("button")?.focus();
                }}
                className={pillClass("ghost")}
              >
                {T.removeLogo}
              </button>
            ) : null}
          </>
        )}
      </div>
      <p className="text-caption text-fg-muted">{T.logoHelp}</p>
      <p role="status" className="text-caption text-status-success-text empty:hidden">
        {uploaded && uploaded === src ? T.uploaded : ""}
      </p>
      {failure ? (
        <p role="alert" className="text-caption text-status-danger-text">
          {T.uploadFailed[failure]}
        </p>
      ) : null}
    </div>
  );
}
