"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Radio } from "@technova/ui";
import { IconPlus, IconTrash } from "@technova/ui/icons";
import { useId, useState } from "react";
import type { BuilderSettings } from "@technova/clients/builder";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { SETTINGS } from "../../lib/messages.ts";
import {
  aboveLast,
  addBand,
  bandRange,
  builderOf,
  canAddBand,
  installationErrors,
  installationFormOf,
  installationOf,
  type InstallationForm,
  type Pricing,
} from "../../lib/settings.ts";
import { isDirty } from "../../lib/ui.ts";
import { useLeaveWarning } from "../product/use-leave-warning.ts";
import { QueryView } from "../screen-state.tsx";
import { Card, TextField } from "../ui/index.ts";
import { SaveProblem } from "./save-problem.tsx";

type Answer = { key: string; value: BuilderSettings | null };
type Status = { installation_pricing: Pricing };
const KEY = ["settings", "builder"] as const;
const PATH = "/admin/settings/builder";
const T = SETTINGS.installation;

/**
 * Installation prices (issue 478, B15 244:16934): the `installation` part of the Builder rules,
 * saved with the rest as the server has them. The server refuses the save (409) when the rules
 * changed since they were loaded (`base`). Saving needs `builder.edit`.
 */
export function InstallationPrices({ canEdit }: { canEdit: boolean }) {
  const stored = useQuery({
    queryKey: KEY,
    queryFn: () => adminFetch<Answer>(PATH),
    refetchOnWindowFocus: false,
  });
  // A value saved before "pricing method" (or none saved) has none: the shop's preset applies.
  const status = useQuery({
    queryKey: ["builder-status"],
    queryFn: () => adminFetch<Status>("/admin/builder/status"),
    enabled: stored.isSuccess && !stored.data.value?.installation?.pricing,
    refetchOnWindowFocus: false,
  });
  return (
    <QueryView query={stored}>
      {({ value }) =>
        value?.installation?.pricing ? (
          <InstallationCard saved={value} preset="bands" canEdit={canEdit} />
        ) : (
          <QueryView query={status}>
            {(st) => (
              <InstallationCard saved={value} preset={st.installation_pricing} canEdit={canEdit} />
            )}
          </QueryView>
        )
      }
    </QueryView>
  );
}

function InstallationCard({
  saved,
  preset,
  canEdit,
}: {
  saved: BuilderSettings | null;
  preset: Pricing;
  canEdit: boolean;
}) {
  const qc = useQueryClient();
  const loaded = installationFormOf(builderOf(saved, preset));
  // The rules as they were when the first change was made: the server compares them (409).
  const [draft, setDraft] = useState<{
    form: InstallationForm;
    base: BuilderSettings | null;
  } | null>(null);
  const [tried, setTried] = useState(false);
  const form = draft?.form ?? loaded;
  const dirty = draft !== null && isDirty(loaded, draft.form);
  const errors = installationErrors(form);
  const byPhone = form.pricing === "phone";
  const locked = !canEdit;
  const name = useId();
  useLeaveWarning(canEdit && dirty);

  const save = useMutation({
    mutationFn: ({ sent, base }: { sent: InstallationForm; base: BuilderSettings | null }) =>
      adminFetch<Answer>(PATH, {
        method: "POST",
        body: {
          value: { ...builderOf(base, preset), installation: installationOf(sent) },
          base,
        },
      }),
    onSuccess: (answer) => {
      qc.setQueryData(KEY, answer);
      setDraft(null);
      setTried(false);
    },
  });

  function change(next: InstallationForm) {
    setDraft({ form: next, base: draft?.base ?? saved });
    if (save.isSuccess || save.isError) save.reset();
  }
  const setBand = (i: number, key: "up_to" | "price", text: string) =>
    change({ ...form, bands: form.bands.map((b, j) => (j === i ? { ...b, [key]: text } : b)) });

  function onSave() {
    setTried(true);
    if (Object.keys(errors).length) {
      const first = Object.keys(errors)[0]!;
      document.querySelector<HTMLInputElement>(`[name="install.${first}"]`)?.focus();
      return;
    }
    save.mutate({ sent: form, base: draft?.base ?? saved });
  }

  const bandError = (i: number, key: "up_to" | "price") => {
    const at = `bands.${i}.${key}`;
    return tried || loaded.bands[i]?.[key] !== form.bands[i]?.[key] ? errors[at] : null;
  };

  return (
    <Card
      id="installation"
      title={T.title}
      save={
        canEdit
          ? {
              dirty: dirty || save.isPending || save.isError,
              pending: save.isPending,
              saved: save.isSuccess,
              onSave,
            }
          : undefined
      }
    >
      <p className="text-body-sm text-fg-secondary">{T.help}</p>
      {canEdit ? null : <p className="text-body-sm text-fg-secondary">{T.readOnly}</p>}
      <fieldset className="flex flex-col gap-1 rounded-2xl bg-surface-page p-3.5">
        <legend className="float-left mb-1 text-caption font-semibold text-fg-secondary">
          {T.method}
        </legend>
        {(
          [
            ["bands", T.bands, T.bandsHelp],
            ["phone", T.phone, T.phoneHelp],
          ] as const
        ).map(([mode, label, help]) => (
          <Radio
            key={mode}
            name={name}
            value={mode}
            label={label}
            meta={help}
            checked={form.pricing === mode}
            disabled={locked || save.isPending}
            onChange={() => change({ ...form, pricing: mode })}
          />
        ))}
      </fieldset>
      <div role="group" aria-label={T.tableLabel} className="flex flex-col gap-2">
        <div className="hidden grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_2.75rem] gap-3 px-1 text-caption font-semibold text-fg-secondary md:grid">
          <span>{T.value}</span>
          <span>{T.upToColumn}</span>
          <span>{T.price}</span>
          <span />
        </div>
        {form.bands.map((b, i) => (
          <div
            key={i}
            className="grid grid-cols-2 items-start gap-3 rounded-2xl border border-line-default p-3 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_2.75rem] md:border-0 md:p-1"
          >
            <p className="col-span-2 self-center text-body-sm text-fg-primary md:col-span-1">
              {bandRange(form, i) ?? "–"}
            </p>
            <TextField
              name={`install.bands.${i}.up_to`}
              label={T.upToLabel(i + 1)}
              hideLabel
              inputMode="numeric"
              value={b.up_to}
              disabled={locked || byPhone || save.isPending}
              error={bandError(i, "up_to")}
              onValueChange={(text) => setBand(i, "up_to", text)}
            />
            <TextField
              name={`install.bands.${i}.price`}
              label={T.priceLabel(i + 1)}
              hideLabel
              inputMode="numeric"
              value={b.price}
              disabled={locked || byPhone || save.isPending}
              error={bandError(i, "price")}
              onValueChange={(text) => setBand(i, "price", text)}
            />
            {canEdit && !byPhone && form.bands.length > 1 ? (
              <Button
                type="button"
                variant="ghost"
                aria-label={T.remove(i + 1)}
                disabled={save.isPending}
                onClick={() => change({ ...form, bands: form.bands.filter((_, j) => j !== i) })}
              >
                <IconTrash size={16} />
              </Button>
            ) : (
              <span />
            )}
          </div>
        ))}
        {aboveLast(form) ? (
          <p className="px-1 text-body-sm text-fg-secondary">{aboveLast(form)}</p>
        ) : null}
        {errors.bands && tried ? (
          <p className="text-body-sm text-status-danger-text">{errors.bands}</p>
        ) : null}
        {canEdit && !byPhone && canAddBand(form) ? (
          <div>
            <Button
              type="button"
              variant="secondary"
              disabled={save.isPending}
              onClick={() => change(addBand(form))}
            >
              <IconPlus size={16} />
              {T.add}
            </Button>
          </div>
        ) : null}
      </div>
      <h3 className="text-body-sm font-semibold text-fg-primary">{T.extra}</h3>
      <TextField
        name="install.above"
        label={T.above15}
        helper={T.above15Help}
        inputMode="numeric"
        value={form.above}
        disabled={locked || byPhone || save.isPending}
        error={tried || form.above !== loaded.above ? errors.above : null}
        onValueChange={(text) => change({ ...form, above: text })}
      />
      <p className="text-caption text-fg-muted">{T.savedNote}</p>
      <p className="text-caption text-fg-muted">{T.more}</p>
      <SaveProblem
        error={save.error}
        // What was typed goes once their version is here, so the next change starts from it.
        reload={async () => {
          await qc.refetchQueries({ queryKey: KEY });
          setDraft(null);
          save.reset();
        }}
      />
    </Card>
  );
}
