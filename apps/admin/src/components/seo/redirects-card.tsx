"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Input, Modal, formatNumber } from "@technova/ui";
import { useState } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError } from "../../lib/api-state.ts";
import { SEO_CENTER } from "../../lib/messages.ts";
import {
  LIST_PAGE,
  REDIRECT_PATH_MAX,
  redirectBody,
  redirectProblem,
  type Redirect,
  type RedirectForm,
} from "../../lib/seo-center.ts";
import { useSettled } from "../../lib/use-settled.ts";
import { RadioPills } from "../promotions/radio-pills.tsx";
import { QueryView } from "../screen-state.tsx";
import { Card, ResponsiveTable, TextField, useToast, type Column } from "../ui/index.ts";
import { Pager, Pill, saveErrorText } from "./parts.tsx";

const T = SEO_CENTER.redirects;
const EMPTY: RedirectForm = { from: "", to: "", type: "301" };
type Answer = { redirects: Redirect[]; count: number };

/**
 * Redirects (issue 261 in the old admin): the list by old path, a new rule, and removing one.
 * Every rule is live on the shop at once, so adding and removing need content.publish on the API.
 * CSV import and the "not found" list stay in the old admin.
 */
export function RedirectsCard({ canEdit }: { canEdit: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [text, setText] = useState("");
  const q = useSettled(text.trim(), 300);
  const [offset, setOffset] = useState(0);
  const [searched, setSearched] = useState(q);
  if (searched !== q) {
    setSearched(q);
    setOffset(0);
  }
  const path = `/admin/redirects?${new URLSearchParams({
    ...(q ? { q } : {}),
    limit: String(LIST_PAGE),
    offset: String(offset),
  }).toString()}` as const;
  const list = useQuery({
    queryKey: ["redirects", q, offset],
    queryFn: () => adminFetch<Answer>(path),
    placeholderData: keepPreviousData,
  });
  const [removing, setRemoving] = useState<Redirect | null>(null);
  const remove = useMutation({
    mutationFn: (r: Redirect) => adminFetch(`/admin/redirects/${r.id}`, { method: "DELETE" }),
    onSuccess: () => toast({ variant: "success", tone: "dark", message: T.removed }),
    onError: () => toast({ variant: "error", message: SEO_CENTER.saveErrors.failed }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["redirects"] }),
  });

  const columns: Column<Redirect>[] = [
    {
      key: "from",
      header: T.from,
      cell: (r) => <span className="break-all">{r.from_path}</span>,
      phone: "title",
    },
    {
      key: "to",
      header: T.to,
      cell: (r) =>
        r.type === "410" ? (
          <span className="text-fg-muted">{T.goneTo}</span>
        ) : (
          <span className="break-all">{r.to_path}</span>
        ),
    },
    {
      key: "type",
      header: T.type,
      cell: (r) => (
        <Pill
          className={
            r.type === "410"
              ? "bg-status-warning-soft text-status-warning-text"
              : "bg-surface-tile text-fg-secondary"
          }
        >
          {r.type === "410" ? T.gone : T.moved}
        </Pill>
      ),
      phone: "tag",
    },
    ...(canEdit
      ? [
          {
            key: "remove",
            header: <span className="sr-only">{T.remove}</span>,
            align: "end" as const,
            cell: (r: Redirect) => (
              <button
                type="button"
                className="rounded-md px-2 py-1 text-body-sm font-semibold text-status-danger-text hover:bg-status-danger-soft focus-visible:outline-2 focus-visible:outline-focus-ring"
                aria-label={T.removeNamed(r.from_path)}
                onClick={() => setRemoving(r)}
              >
                {T.remove}
              </button>
            ),
            phone: "aside" as const,
          },
        ]
      : []),
  ];

  return (
    <div className="flex flex-col gap-4">
      {canEdit ? <AddRedirect /> : null}
      <Card
        title={T.title}
        actions={
          list.data ? (
            <span className="text-body-sm text-fg-muted">
              {T.count(formatNumber(list.data.count))}
            </span>
          ) : null
        }
      >
        <p className="text-body-sm text-fg-secondary">{T.help}</p>
        <Input
          className="w-full md:w-72"
          type="search"
          label={T.search}
          value={text}
          maxLength={100}
          autoComplete="off"
          onChange={(e) => setText(e.target.value)}
        />
        <QueryView
          query={list}
          isEmpty={(d) => d.redirects.length === 0}
          empty={{ title: q ? T.noMatch : T.none }}
        >
          {(data) => (
            <>
              <ResponsiveTable
                caption={T.caption}
                columns={columns}
                rows={data.redirects}
                rowKey={(r) => r.id}
              />
              <Pager
                offset={offset}
                shown={data.redirects.length}
                count={data.count}
                size={LIST_PAGE}
                onOffset={setOffset}
              />
            </>
          )}
        </QueryView>
      </Card>
      <Modal
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title={T.confirmTitle}
        closeLabel={T.close}
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={() => setRemoving(null)}>
              {T.cancel}
            </Button>
            <Button
              onClick={() => {
                const r = removing!;
                setRemoving(null);
                remove.mutate(r);
              }}
            >
              {T.remove}
            </Button>
          </div>
        }
      >
        <p className="text-body text-fg-primary">{removing ? T.confirm(removing.from_path) : ""}</p>
      </Modal>
    </div>
  );
}

/** A new rule. "Add redirect" shows once something is typed, as a card's Save. */
function AddRedirect() {
  const qc = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState<RedirectForm>(EMPTY);
  const [tried, setTried] = useState(false);
  const add = useMutation({
    mutationFn: (f: RedirectForm) =>
      adminFetch("/admin/redirects", { method: "POST", body: redirectBody(f) }),
    onSuccess: () => {
      toast({ variant: "success", tone: "dark", message: T.added });
      setForm(EMPTY);
      setTried(false);
      void qc.invalidateQueries({ queryKey: ["redirects"] });
    },
  });
  const problem = redirectProblem(form);
  const shown = tried ? problem : {};
  const change = (next: Partial<RedirectForm>) => {
    setForm({ ...form, ...next });
    add.reset();
  };
  const toError = (p: "path" | "need" | "same" | undefined) =>
    p === "path" ? T.pathError : p === "need" ? T.needTo : p === "same" ? T.same : null;

  return (
    <Card
      title={T.add}
      save={{
        dirty: form.from.trim() !== "" || form.to.trim() !== "",
        pending: add.isPending,
        label: T.add,
        onSave: () => {
          setTried(true);
          if (!problem.from && !problem.to) add.mutate(form);
        },
      }}
    >
      <RadioPills
        label={T.type}
        value={form.type}
        options={[
          { value: "301", label: T.moved },
          { value: "410", label: T.gone },
        ]}
        onChange={(type) => change({ type, to: type === "410" ? "" : form.to })}
      />
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <TextField
          label={T.from}
          value={form.from}
          onValueChange={(from) => change({ from })}
          placeholder="/old-page"
          helper={T.fromHelp}
          maxLength={REDIRECT_PATH_MAX}
          error={toError(shown.from)}
          autoComplete="off"
        />
        {form.type === "301" ? (
          <TextField
            label={T.to}
            value={form.to}
            onValueChange={(to) => change({ to })}
            placeholder="/new-page"
            helper={T.toHelp}
            maxLength={REDIRECT_PATH_MAX}
            error={toError(shown.to)}
            autoComplete="off"
          />
        ) : null}
      </div>
      {add.isError ? (
        <p role="alert" className="text-body-sm text-status-danger-text">
          {add.error instanceof ApiError && add.error.status === 400
            ? T.addFailed
            : saveErrorText(add.error)}
        </p>
      ) : null}
    </Card>
  );
}
